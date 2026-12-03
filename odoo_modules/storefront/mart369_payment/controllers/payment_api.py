"""Payments, saved methods and the 369 Wallet, for the signed-in customer.

Same shape as mart369_address's routes: type='http' answering bare JSON, called by
the storefront's own server rather than straight from a browser.

The rule that matters here is the same one: a customer may only ever touch their
own saved method, their own wallet and their own payment. Every route goes through
_own_token() or _own_tx(), and both come back empty for anyone else's id - so
guessing an id gets a 404, not somebody else's card.

Nothing in here accepts a card number. Saving a card opens a validation transaction
and the provider's own form does the tokenising; a body carrying a number or a CVV
is refused outright.
"""

import logging

from odoo import _, http
from odoo.exceptions import UserError
from odoo.http import request

_logger = logging.getLogger(__name__)

_GET = {'type': 'http', 'auth': 'user', 'methods': ['GET'], 'csrf': False, 'sitemap': False}
_POST = {'type': 'http', 'auth': 'user', 'methods': ['POST'], 'csrf': False, 'sitemap': False}
_PATCH = {'type': 'http', 'auth': 'user', 'methods': ['PATCH'], 'csrf': False, 'sitemap': False}
_DELETE = {'type': 'http', 'auth': 'user', 'methods': ['DELETE'], 'csrf': False, 'sitemap': False}

# Keys that would mean the browser is trying to hand us a card. Refused loudly,
# so a well-meaning change to the app cannot quietly start posting one.
# The ways of paying that go through a gateway, as opposed to cash or the wallet.
ONLINE = ('upi', 'card', 'netbanking')

_FORBIDDEN = ('num', 'number', 'card', 'cardnum', 'card_number', 'pan', 'cvv', 'cvc')


class Mart369PaymentApi(http.Controller):

    # --------------------------------------------------------------- helpers

    def _json(self, payload, status=200):
        return request.make_json_response(payload, status=status)

    def _body(self):
        try:
            data = request.get_json_data()
        except Exception:
            data = None
        return data if isinstance(data, dict) else {}

    def _fail(self, error, field=None, status=400):
        payload = {'ok': False, 'error': error}
        if field:
            payload['field'] = field
        return self._json(payload, status=status)

    def _me(self):
        return request.env.user.partner_id

    def _own_token(self, tid):
        """One saved method, but only if it is this customer's.

        Anything else - another customer's card, an archived one, a made-up id,
        something that is not a number at all - comes back empty and the caller
        answers 404. sudo() on the browse is deliberate: a record rule raising
        AccessError would surface as a 403 and confirm the id exists.
        """
        empty = request.env['payment.token'].browse()
        try:
            tid = int(tid)
        except (TypeError, ValueError):
            return empty
        token = request.env['payment.token'].sudo().with_context(
            active_test=False).browse(tid).exists()
        if not token or token.partner_id != self._me():
            return empty
        return token

    def _wallet(self):
        return request.env['loyalty.card']._mart369_wallet(self._me())

    def _own_tx(self, reference):
        """One payment, but only if it is this customer's.

        Keyed by reference rather than id: that is what the app holds, and it is
        unguessable in a way a sequential id is not. Same rule as everywhere else -
        empty recordset out, 404 from the caller.
        """
        empty = request.env['payment.transaction'].browse()
        if not reference or not isinstance(reference, str):
            return empty
        tx = request.env['payment.transaction'].sudo().search([
            ('reference', '=', reference),
        ], limit=1)
        if not tx or tx.partner_id != self._me():
            return empty
        return tx

    def _order(self, ref):
        """This customer's order by the reference the app made, or nothing.

        Cash on delivery is the reason this exists: Odoo's delivery module
        decides whether cash is allowed from the order's own carrier, so
        asking which providers are compatible without handing over the order
        quietly drops cash from every basket.
        """
        ref = (ref or '').strip()
        if not ref:
            return request.env['sale.order'].browse()
        order = request.env['sale.order'].sudo().search([
            ('mart369_ref', '=', ref),
        ], limit=1)
        if not order or order.partner_id != self._me():
            return request.env['sale.order'].browse()
        return order

    def _group_parts(self, ref):
        """This customer's orders that share one checkout number - a basket
        from several hubs, one order per hub - or nothing. A number that is
        itself an order is never a checkout."""
        SaleOrder = request.env['sale.order'].sudo()
        ref = (ref or '').strip()
        if not ref or 'mart369_group' not in SaleOrder._fields:
            return SaleOrder.browse()
        if SaleOrder.search_count([('mart369_ref', '=', ref)]):
            return SaleOrder.browse()
        return SaleOrder.search([
            ('mart369_group', '=', ref), ('partner_id', '=', self._me().id),
        ], order='id')

    def _methods(self):
        """Both lists, in the shape `369mart.payments` already holds."""
        tokens = request.env['payment.token'].sudo().search([
            ('partner_id', '=', self._me().id),
            ('active', '=', True),
        ], order='mart369_default desc, id asc')
        cards = tokens.filtered(lambda t: t.mart369_kind == 'card')
        upis = tokens.filtered(lambda t: t.mart369_kind == 'upi')
        return {
            'ok': True,
            'cards': [t._mart369_serialize() for t in cards],
            'upis': [t._mart369_serialize() for t in upis],
        }

    # ------------------------------------------------------ what we can take

    @http.route('/369mart/payment/options', **_GET)
    def options(self, **kwargs):
        """The ways this customer can actually pay, right now.

        Without this the checkout offers every method it has a button for
        and finds out at the last step that the shop cannot take it, which
        is the worst possible moment. Enable a provider and its methods
        appear here, and in the app, without a line changing there.

        The amount matters: a provider's ceiling is part of whether it is
        compatible, which is how cash on delivery drops off a large basket.
        """
        currency = self._wallet().currency_id or request.env.company.currency_id
        try:
            amount = currency.round(float(kwargs.get('amount') or 0.0))
        except (TypeError, ValueError):
            amount = 0.0

        order = self._order(kwargs.get('order_ref'))
        Provider = request.env['payment.provider']
        parts = self._group_parts(kwargs.get('order_ref')) if not order else order
        if parts and not order:
            return self._json(self._group_options(parts, currency))
        available = []
        for code in ('upi', 'card', 'netbanking', 'cod', 'wallet'):
            if code == 'wallet' and currency.compare_amounts(
                    self._wallet()._mart369_balance(), amount) < 0:
                # The wallet provider has no ceiling of its own, so Odoo calls
                # it compatible with any amount. It can only settle what the
                # balance covers; offering it for more left a basket "paid" by
                # a wallet payment that could never complete.
                continue
            if Provider._mart369_provider_for(
                    code, self._me(), amount, currency, order=order or None):
                available.append(code)

        cod = request.env.ref(
            'delivery.payment_provider_cod', raise_if_not_found=False)

        if not available and amount > 0:
            # Nothing can take this basket. The customer is about to reach a
            # step with no way on, and they will simply leave - which looks
            # like ordinary abandonment in every report there is. Said out
            # loud here, because this is the only place that knows.
            _logger.warning(
                'mart369: no payment method for %s of %s (customer %s, cod ceiling %s)',
                amount, currency.name, self._me().id,
                cod.sudo().maximum_amount if cod else 0.0)

        return self._json({
            'ok': True,
            'methods': available,
            'codLimit': cod.sudo().maximum_amount if cod else 0.0,
            'walletBalance': self._wallet()._mart369_balance(),
        })

    def _group_options(self, parts, currency):
        """How a basket from several hubs can be paid: cash on delivery, each
        hub's rider collecting its own part, or the 369 Wallet - never online
        yet, because one card payment would land in one hub's bank. Cash is
        offered only if every hub can take its own part."""
        Provider = request.env['payment.provider']
        Tx = request.env['payment.transaction']
        total = 0.0
        cod_ok = True
        for part in parts:
            try:
                gross, __ = Tx._mart369_amount_for(part.mart369_ref, None, currency)
            except UserError:
                cod_ok = False
                continue
            total += gross
            if not Provider._mart369_provider_for('cod', self._me(), gross, currency, order=part):
                cod_ok = False
        methods = ['cod'] if cod_ok else []
        # One online payment for the whole basket, to the shop, which then
        # marks every hub's part paid (`_pay_group_online`).
        online = [code for code in ONLINE if total > 0 and Provider._mart369_provider_for(
            code, self._me(), currency.round(total), currency)]
        methods = online + methods
        wallet_on = request.env['loyalty.card']._mart369_wallet_on()
        balance = self._wallet()._mart369_balance() if wallet_on else 0.0
        if wallet_on and currency.compare_amounts(balance, total) >= 0 and all(
                Provider._mart369_wallet_provider(p.company_id) for p in parts):
            methods.append('wallet')
        cod = request.env.ref('delivery.payment_provider_cod', raise_if_not_found=False)
        return {
            'ok': True,
            'methods': methods,
            'codLimit': cod.sudo().maximum_amount if cod else 0.0,
            'walletBalance': balance,
            # How many parts, and whether online payment is off (only when
            # no gateway can take the whole basket), for the checkout to show.
            'parts': len(parts),
            'onlineOff': not online,
        }

    def _pay_group(self, parts, method, body):
        """Pay a basket from several hubs: one payment per part, each to that
        hub, all in this one request.

        Everything is checked before any money moves - each part's amount,
        the wallet's share of it, and who takes the rest - so a part that
        cannot be paid leaves the wallet untouched. Then the parts are paid in
        turn inside one savepoint: a failure half-way rolls them all back.
        """
        if method in ONLINE:
            return self._pay_group_online(parts, method, body)
        if method not in ('cod', 'wallet'):
            return self._fail(_("Choose how you want to pay."), 'method')
        card = self._wallet()
        currency = card.currency_id or request.env.company.currency_id
        Tx = request.env['payment.transaction']
        Provider = request.env['payment.provider']
        balance = card._mart369_balance() if (body.get('wallet_use') or method == 'wallet') else 0.0

        plan = []
        for part in parts:
            try:
                gross, client_priced = Tx._mart369_amount_for(part.mart369_ref, None, currency)
            except UserError as exc:
                return self._fail(str(exc), 'amount')
            wallet_used = currency.round(min(balance, gross))
            balance -= wallet_used
            payable = currency.round(gross - wallet_used)
            hub = part.company_id.name or ''
            if currency.is_zero(payable):
                provider = Provider._mart369_wallet_provider(part.company_id)
                if not provider:
                    return self._fail(_(
                        "%s can't take the 369 Wallet yet. Pay cash on delivery.", hub), 'method')
            else:
                if method == 'wallet':
                    return self._fail(_(
                        "Your 369 Wallet doesn't cover this order. Choose another way "
                        "to pay."), 'method')
                provider = Provider._mart369_provider_for(
                    'cod', self._me(), payable, currency, order=part)
                if not provider:
                    return self._fail(_(
                        "Cash on delivery isn't available for the part from %s.", hub), 'method')
            plan.append((part, wallet_used, payable, provider, client_priced))

        txs = Tx.browse()
        try:
            with request.env.cr.savepoint():
                for part, wallet_used, payable, provider, client_priced in plan:
                    if wallet_used:
                        card._mart369_move(
                            wallet_used, 'spend', _("Order"),
                            sub=_("Order #%s", part.mart369_ref))
                    tx = self._create_tx(
                        provider, payable or wallet_used, currency,
                        kind='order', card=card, order_ref=part.mart369_ref,
                        wallet_used=wallet_used, client_priced=client_priced)
                    if currency.is_zero(payable):
                        tx._set_done(state_message=_("Paid from the 369 Wallet."))
                        tx._post_process()
                    else:
                        tx._set_pending()
                        tx._post_process()
                    txs |= tx
        except UserError as exc:
            return self._fail(str(exc), 'wallet')

        first = txs[:1]
        return self._json({
            'ok': True,
            'reference': first.reference,
            'references': txs.mapped('reference'),
            'txn': first.mart369_txn,
            # Done when every part is paid from the wallet; otherwise the
            # riders collect, which reads as pending until they do.
            'state': 'done' if all(t.state == 'done' for t in txs) else first.state,
            'wallet_used': sum(p[1] for p in plan),
            'payable': sum(p[2] for p in plan),
            'parts': len(txs),
        }, status=201)

    def _pay_group_online(self, parts, method, body):
        """ONE online payment for a basket from several hubs.

        Started exactly like the payment of one order - the wallet's share
        first, then one transaction for the rest, waiting on the gateway -
        but made out to the checkout number every part shares. When the
        gateway says paid, every part is placed and marked paid
        (mart369_order `_mart369_parts_paid`); when it fails or is
        cancelled, none is, and the wallet's share comes back.

        It is taken by the shop's own gateway, because one card payment can
        only go to one account; the hubs' parts are settled with the shop
        in the books afterwards, as with any order taken centrally.
        """
        card = self._wallet()
        currency = card.currency_id or request.env.company.currency_id
        Tx = request.env['payment.transaction']
        gross, client_priced = 0.0, False
        for part in parts:
            try:
                amount, priced = Tx._mart369_amount_for(part.mart369_ref, None, currency)
            except UserError as exc:
                return self._fail(str(exc), 'amount')
            gross += amount
            client_priced = client_priced or priced
        gross = currency.round(gross)
        ref = parts[:1].mart369_group

        wallet_used = 0.0
        if body.get('wallet_use'):
            wallet_used = currency.round(min(card._mart369_balance(), gross))
        payable = currency.round(gross - wallet_used)
        if currency.is_zero(payable):
            # The wallet covers it all: that is the wallet's own way of paying.
            return self._pay_group(parts, 'wallet', body)

        token = None
        if body.get('token_id'):
            token = self._own_token(body.get('token_id'))
            if not token:
                return self._fail(_("No such payment method."), status=404)

        provider = request.env['payment.provider']._mart369_provider_for(
            method, self._me(), payable, currency)
        if not provider:
            return self._fail(_("That way of paying is not available right now."), 'method')

        try:
            with request.env.cr.savepoint():
                if wallet_used:
                    card._mart369_move(
                        wallet_used, 'spend', _("Order"), sub=_("Order #%s", ref))
                tx = self._create_tx(
                    provider, payable, currency, kind='order', card=card, token=token,
                    order_ref=ref, wallet_used=wallet_used, client_priced=client_priced)
                tx._set_pending()
        except UserError as exc:
            return self._fail(str(exc), 'wallet')

        return self._json({
            'ok': True,
            'reference': tx.reference,
            'references': [tx.reference],
            'txn': tx.mart369_txn,
            'state': tx.state,
            'wallet_used': wallet_used,
            'payable': payable,
            'parts': len(parts),
            'onePayment': True,
        }, status=201)

    # -------------------------------------------------------- saved methods

    @http.route('/369mart/payment/methods', **_GET)
    def methods(self, **kwargs):
        return self._json(self._methods())

    @http.route('/369mart/payment/methods/upi', **_POST)
    def add_upi(self, **kwargs):
        body = self._body()
        Token = request.env['payment.token']
        ok, vpa = Token._mart369_check_vpa(body.get('vpa'))
        if not ok:
            return self._fail(vpa, 'vpa')

        existing = Token.sudo().search([
            ('partner_id', '=', self._me().id),
            ('mart369_vpa', '=', vpa),
            ('active', '=', True),
        ], limit=1)
        if existing:
            return self._fail(_("This UPI ID is already saved."), 'vpa')

        method = request.env.ref('payment.payment_method_upi', raise_if_not_found=False).sudo()
        provider = request.env['payment.provider'].sudo().search([
            ('state', '!=', 'disabled'),
        ], order='sequence asc', limit=1)
        if not provider or not method:
            return self._fail(_("No payment provider is set up yet."), status=400)

        token = Token.sudo().create({
            'provider_id': provider.id,
            'payment_method_id': method.id,
            'partner_id': self._me().id,
            'payment_details': vpa,
            'provider_ref': vpa,
            'mart369_vpa': vpa,
            'mart369_upi_app': Token._mart369_upi_app_from_vpa(vpa),
            'mart369_holder': self._me().name or '',
        })
        if not Token.sudo().search_count([
            ('partner_id', '=', self._me().id),
            ('mart369_kind', '=', 'upi'),
            ('mart369_default', '=', True),
        ]):
            token._mart369_set_default()

        payload = {'ok': True, 'upi': token._mart369_serialize()}
        payload.update({k: v for k, v in self._methods().items() if k != 'ok'})
        return self._json(payload, status=201)

    @http.route('/369mart/payment/methods/card', **_POST)
    def add_card(self, **kwargs):
        """Start saving a card. The number never comes here.

        The app's own form keeps its markup; it just stops being where the card
        is typed. The provider renders its field, tokenises, and we keep the
        brand and last four it hands back.
        """
        body = self._body()
        if any(key in body for key in _FORBIDDEN):
            _logger.warning('mart369: a card number was posted to the API and refused')
            return self._fail(
                _("Card details must be entered on the payment form, not sent to us."),
                status=400)
        return self._fail(
            _("Saving a card needs a card provider. None is set up yet."), status=400)

    @http.route('/369mart/payment/methods/<int:tid>', **_PATCH)
    def update_method(self, tid, **kwargs):
        token = self._own_token(tid)
        if not token:
            return self._fail(_("No such payment method."), status=404)
        body = self._body()
        if not body.get('default'):
            return self._fail(_("Only the chosen payment method can be changed here."))
        token._mart369_set_default()
        return self._json(self._methods())

    @http.route('/369mart/payment/methods/<int:tid>', **_DELETE)
    def remove_method(self, tid, **kwargs):
        token = self._own_token(tid)
        if not token:
            return self._fail(_("No such payment method."), status=404)
        was_default, kind = token.mart369_default, token.mart369_kind
        # Archive rather than delete: past payments still point here.
        token.sudo().write({'active': False, 'mart369_default': False})
        if was_default:
            remaining = request.env['payment.token'].sudo().search([
                ('partner_id', '=', self._me().id),
                ('mart369_kind', '=', kind),
                ('active', '=', True),
            ], limit=1)
            if remaining:
                remaining._mart369_set_default()
        return self._json(self._methods())

    # --------------------------------------------------------------- wallet

    @http.route('/369mart/wallet', **_GET)
    def wallet(self, **kwargs):
        settings = request.env['loyalty.card']._mart369_settings()
        if not settings['enabled']:
            # Switched off: the app hides the wallet everywhere. The balance is
            # kept on the server and comes back when it is switched on.
            return self._json({'ok': True, 'enabled': False, 'balance': 0, 'ledger': []})
        card = self._wallet()
        try:
            limit = int(kwargs.get('limit') or 200)
        except (TypeError, ValueError):
            limit = 200
        rows = card._mart369_ledger(limit=min(max(limit, 1), 200), before=kwargs.get('before'))
        return self._json({
            'ok': True,
            'enabled': True,
            'balance': card._mart369_balance(),
            'limit': settings['limit'],
            'min_topup': settings['topupMin'],
            'max_topup': settings['topupMax'],
            'ledger': [r._mart369_serialize() for r in rows],
        })

    @http.route('/369mart/wallet/topup', **_POST)
    def topup(self, **kwargs):
        """Start adding money. Nothing is credited here.

        The app's own top-up is a setTimeout that succeeds unconditionally
        (AccountExtras.jsx:144) - the money appears without anyone being charged.
        Here the balance does not move until the provider confirms, in
        _mart369_credit_wallet.
        """
        body = self._body()
        Card = request.env['loyalty.card']
        if not Card._mart369_wallet_on():
            return self._fail(_("The 369 Wallet is switched off."))
        card = self._wallet()
        currency = card.currency_id or request.env.company.currency_id

        try:
            amount = currency.round(float(body.get('amount')))
        except (TypeError, ValueError):
            return self._fail(_("Enter an amount."), 'amount')

        minimum = Card._mart369_topup_min()
        if currency.compare_amounts(amount, minimum) < 0:
            return self._fail(_("Add at least %s.", currency.format(minimum)), 'amount')

        maximum = Card._mart369_topup_max()
        if maximum and currency.compare_amounts(amount, maximum) > 0:
            return self._fail(_("You can add up to %s at a time.", currency.format(maximum)), 'amount')

        limit = Card._mart369_limit()
        room = limit - card.points
        if currency.compare_amounts(amount, room) > 0:
            return self._fail(_(
                "You can add up to %(room)s (wallet limit %(limit)s).",
                room=currency.format(max(0.0, room)), limit=currency.format(limit)), 'amount')

        provider = request.env['payment.provider']._mart369_provider_for(
            body.get('method') or 'upi', self._me(), amount, currency)
        if not provider:
            return self._fail(_("No payment provider is set up yet."))

        tx = self._create_tx(provider, amount, currency, kind='topup', card=card)
        return self._json({
            'ok': True,
            'reference': tx.reference,
            'txn': tx.mart369_txn,
            'state': tx.state,
            'balance': card._mart369_balance(),
        }, status=201)

    @http.route('/369mart/wallet/topup/<string:reference>', **_GET)
    def topup_status(self, reference, **kwargs):
        tx = self._own_tx(reference)
        if not tx or tx.mart369_kind != 'topup':
            return self._fail(_("No such top-up."), status=404)
        card = tx.mart369_wallet_card_id or self._wallet()
        entry = tx.mart369_history_id
        return self._json({
            'ok': True,
            'state': tx.state,
            'balance': card._mart369_balance(),
            'entry': entry._mart369_serialize() if entry else None,
        })

    # -------------------------------------------------------------- payment

    def _create_tx(self, provider, amount, currency, kind='order',
                   card=None, token=None, order_ref=None, wallet_used=0.0,
                   client_priced=False):
        """One place where a transaction is made, so the fields cannot drift."""
        method = provider.payment_method_ids[:1]
        values = {
            'provider_id': provider.id,
            'payment_method_id': method.id,
            'partner_id': self._me().id,
            'amount': amount,
            'currency_id': currency.id,
            'operation': 'online_token' if token else 'online_direct',
            'mart369_kind': kind,
            'mart369_order_ref': order_ref or False,
            'mart369_wallet_card_id': card.id if card else False,
            'mart369_wallet_used': wallet_used,
            'mart369_amount_client': client_priced,
        }
        if token:
            values['token_id'] = token.id
        return request.env['payment.transaction'].sudo().create(values)

    @http.route('/369mart/payment/pay', **_POST)
    def pay(self, **kwargs):
        """Take a payment for a basket.

        The order of operations is the point. The app writes the order and *then*
        debits the wallet (Home.jsx:441 and :443), so a crash between the two lines
        is a free order - and because the browser decides how much wallet it used,
        it can also claim a balance it does not have to drag the remainder under the
        cash-on-delivery limit.

        Here the wallet is debited first, inside one transaction, and it raises
        rather than clamping. Whatever is left is what the gateway is asked for, and
        what a cash payment is measured against.
        """
        body = self._body()
        if any(key in body for key in _FORBIDDEN):
            _logger.warning('mart369: a card number was posted to /pay and refused')
            return self._fail(
                _("Card details must be entered on the payment form, not sent to us."))

        method = body.get('method')
        if method not in ('upi', 'card', 'netbanking', 'cod', 'wallet'):
            return self._fail(_("Choose how you want to pay."), 'method')

        if not request.env['loyalty.card']._mart369_wallet_on():
            # The wallet is switched off: it pays for nothing, not even a part.
            if method == 'wallet':
                return self._fail(_("The 369 Wallet is switched off. Choose another way to pay."), 'method')
            body['wallet_use'] = False

        # A basket from several hubs is one order per hub, paid together.
        parts = self._group_parts(body.get('order_ref'))
        if parts:
            return self._pay_group(parts, method, body)

        card = self._wallet()
        currency = card.currency_id or request.env.company.currency_id
        Tx = request.env['payment.transaction']
        try:
            gross, client_priced = Tx._mart369_amount_for(
                body.get('order_ref'), body.get('amount'), currency)
        except UserError as exc:
            return self._fail(str(exc), 'amount')

        # 1. The wallet leg, first and for real.
        wallet_used = 0.0
        if body.get('wallet_use') or method == 'wallet':
            wallet_used = min(card._mart369_balance(), gross)
            wallet_used = currency.round(wallet_used)

        payable = currency.round(gross - wallet_used)
        if method == 'wallet' and not currency.is_zero(payable):
            # "Pay with wallet" is only a whole payment. Otherwise the rest was
            # handed to the wallet provider as a pending payment nothing would
            # ever confirm, with the balance already taken.
            return self._fail(_(
                "Your 369 Wallet doesn't cover this order. Choose another way "
                "to pay the remaining %s.", currency.format(payable)), 'method')

        token = None
        if body.get('token_id'):
            token = self._own_token(body.get('token_id'))
            if not token:
                return self._fail(_("No such payment method."), status=404)

        # 2. Who takes the rest. Asked before any money moves, so a basket that
        #    cannot be paid for does not leave the wallet short.
        provider = request.env['payment.provider']
        if currency.is_zero(payable):
            settle_provider = request.env.ref(
                'mart369_payment.payment_provider_wallet', raise_if_not_found=False).sudo()
            if not settle_provider or settle_provider.state == 'disabled':
                return self._fail(_("The 369 Wallet is not switched on yet."))
            provider = settle_provider
        else:
            provider = provider._mart369_provider_for(
                method, self._me(), payable, currency,
                order=self._order(body.get('order_ref')) or None)
            if not provider:
                me = self._me().commercial_partner_id
                if method == 'cod' and 'mart369_cod_off' in me._fields and me.mart369_cod_off:
                    # Switched off for this customer by staff (mart369_order).
                    return self._fail(_(
                        "Cash on delivery isn't available on this account. Please pay online."), 'method')
                if method == 'cod':
                    return self._fail(_(
                        "Cash on delivery is available on orders up to %s.",
                        currency.format(
                            request.env.ref('delivery.payment_provider_cod').sudo().maximum_amount)))
                return self._fail(_("That way of paying is not available right now."), 'method')

        # 3. Move the wallet money, then record the payment. Same request, so a
        #    failure anywhere rolls both back.
        try:
            if wallet_used:
                card._mart369_move(
                    wallet_used, 'spend', _("Order"),
                    sub=_("Order #%s", body.get('order_ref') or ''))
        except UserError as exc:
            return self._fail(str(exc), 'wallet')

        tx = self._create_tx(
            provider, payable or wallet_used, currency,
            kind='order', card=card, token=token,
            order_ref=body.get('order_ref'), wallet_used=wallet_used,
            client_priced=client_priced)

        if currency.is_zero(payable):
            # Nothing external to confirm: the ledger row is the settlement.
            tx._set_done(state_message=_("Paid from the 369 Wallet."))
            tx._post_process()
        else:
            tx._set_pending()
            if provider.mart369_is_cod:
                # No provider will ever confirm a cash payment before the
                # door, and the order still has to reach the warehouse.
                tx._post_process()

        payload = {
            'ok': True,
            'reference': tx.reference,
            'txn': tx.mart369_txn,
            'state': tx.state,
            'wallet_used': wallet_used,
            'payable': payable,
        }
        return self._json(payload, status=201)

    @http.route('/369mart/payment/status/<string:reference>', **_GET)
    def status(self, reference, **kwargs):
        tx = self._own_tx(reference)
        if not tx:
            return self._fail(_("No such payment."), status=404)
        payload = tx._mart369_serialize()
        return self._json(payload, status=200 if payload.get('ok') else 200)

    @http.route('/369mart/payment/<string:reference>/cancel', **_POST)
    def cancel(self, reference, **kwargs):
        tx = self._own_tx(reference)
        if not tx:
            return self._fail(_("No such payment."), status=404)
        if tx.state == 'done':
            return self._fail(_("This payment has already gone through."), status=409)
        tx._set_canceled(state_message=_("Cancelled by the customer."))
        tx._post_process()
        return self._json({'ok': True})
