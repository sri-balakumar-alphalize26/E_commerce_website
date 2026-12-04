"""The Payments group of the console's Settings screen.

Whether the shop takes a method is what Odoo's payment providers already say -
the checkout asks `_get_compatible_providers`, which reads their state, their
limit and their countries. So this reads and writes those records. It does not
keep switches of its own: two places deciding whether UPI is on would drift,
and the checkout only listens to one of them.

What the console may do is deliberately narrower than what Odoo may do:

* **Switch any provider off.** Always safe.
* **Switch on only cash on delivery and the 369 Wallet** - the two that need no
  keys. A card or UPI gateway switched on without its keys takes a customer
  all the way to a payment page that fails, so those are set up in Odoo, where
  the keys are entered.
* **Set the cash-on-delivery limit**, which is the COD provider's own
  `maximum_amount` - the number the checkout already enforces.
"""

from odoo import _, api, models
from odoo.exceptions import UserError


class Mart369Config(models.Model):
    _inherit = 'mart369.config'

    @api.model
    def _mart369_admin_providers(self):
        """The providers worth showing: every one that is on or in test mode,
        plus cash on delivery and the wallet, which are always listed."""
        Provider = self.env['payment.provider']
        return Provider.search([
            ('company_id', '=', self.env.company.id),
            '|', '|',
            ('state', '!=', 'disabled'),
            ('mart369_is_cod', '=', True),
            ('mart369_is_wallet', '=', True),
        ], order='sequence, name')

    @api.model
    def _mart369_admin_settings_groups(self):
        groups = super()._mart369_admin_settings_groups()
        Provider = self.env['payment.provider']
        providers = self._mart369_admin_providers()
        cod = providers.filtered('mart369_is_cod')[:1]
        hidden = Provider.search_count([
            ('company_id', '=', self.env.company.id),
            ('id', 'not in', providers.ids)])
        groups['pay'] = {
            'providers': [{
                'id': p.id,
                'name': p.name,
                'state': p.state,
                'kind': 'cod' if p.mart369_is_cod else 'wallet' if p.mart369_is_wallet else 'gateway',
                'canEnable': bool(p.mart369_is_cod or p.mart369_is_wallet),
            } for p in providers],
            'codLimit': cod.maximum_amount if cod else 0.0,
            'hasCod': bool(cod),
            # The wallet's main switch and rules.
            'wallet': self.env['loyalty.card'].sudo()._mart369_settings(),
            # Switched off and not shown - set up in Odoo, not here.
            'more': hidden,
            'currency': self.env['mart369.serializable']._mart369_currency(
                self.env.company.currency_id),
        }
        return groups

    @api.model
    def _mart369_admin_save_group(self, group, values):
        if group != 'pay':
            return super()._mart369_admin_save_group(group, values)
        providers = self._mart369_admin_providers()
        wanted = values.get('providers') or {}
        if not isinstance(wanted, dict):
            raise UserError(_('Nothing to save.'))
        for key, on in wanted.items():
            provider = providers.filtered(lambda p: str(p.id) == str(key))
            if not provider:
                raise UserError(_('That payment method is not one this screen manages.'))
            is_on = provider.state != 'disabled'
            if bool(on) == is_on:
                continue
            if on and not (provider.mart369_is_cod or provider.mart369_is_wallet):
                raise UserError(_(
                    '%s needs its keys set up in 369ai before it can be switched on.',
                    provider.name))
            provider.write({'state': 'enabled' if on else 'disabled',
                            'is_published': bool(on)})
        if 'codLimit' in values:
            cod = providers.filtered('mart369_is_cod')[:1]
            try:
                limit = float(values['codLimit'] or 0)
            except (TypeError, ValueError):
                raise UserError(_('The cash-on-delivery limit must be a number.'))
            if limit < 0:
                raise UserError(_('The cash-on-delivery limit cannot be negative.'))
            if cod:
                cod.maximum_amount = limit
        if isinstance(values.get('wallet'), dict):
            self._mart369_save_wallet_rules(values['wallet'])
        return True

    # settings key -> (system value, label for errors)
    _WALLET_NUMBERS = {
        'limit': ('limit', 'The most a wallet can hold'),
        'topupMin': ('topup_min', 'The smallest top-up'),
        'topupMax': ('topup_max', 'The largest top-up'),
        'capPayment': ('cap_payment', 'The limit per payment'),
        'capDay': ('cap_day', 'The limit per day'),
        'capMonth': ('cap_month', 'The limit per month'),
    }

    @api.model
    def _mart369_save_wallet_rules(self, wallet):
        Param = self.env['ir.config_parameter'].sudo()
        numbers = {}
        for key, (param, label) in self._WALLET_NUMBERS.items():
            if key not in wallet:
                continue
            try:
                value = float(wallet[key] or 0)
            except (TypeError, ValueError):
                raise UserError(_('%s must be a number.', label))  # noqa: B904
            if value < 0:
                raise UserError(_('%s cannot be negative.', label))
            numbers[key] = value
        if 'limit' in numbers and numbers['limit'] <= 0:
            raise UserError(_('The most a wallet can hold must be more than 0.'))
        low = numbers.get('topupMin', self.env['loyalty.card']._mart369_topup_min())
        high = numbers.get('topupMax', self.env['loyalty.card']._mart369_topup_max())
        if high and high < low:
            raise UserError(_('The largest top-up cannot be less than the smallest.'))
        for key, value in numbers.items():
            Param.set_param('mart369.wallet.%s' % self._WALLET_NUMBERS[key][0], '%g' % value)
        if 'enabled' in wallet:
            on = bool(wallet['enabled'])
            was_on = self.env['loyalty.card']._mart369_wallet_on()
            Param.set_param('mart369.wallet.enabled', '1' if on else '0')
            if on and not was_on:
                self.env['loyalty.card'].sudo()._mart369_wallet_switched_on()
            if not on:
                # Off is off everywhere: the checkout must not offer it either.
                self.env['payment.provider'].sudo().search([
                    ('mart369_is_wallet', '=', True), ('state', '!=', 'disabled'),
                ]).write({'state': 'disabled'})
        if 'refundsTo' in wallet:
            if wallet['refundsTo'] not in ('wallet', 'original'):
                raise UserError(_('Choose where refunds go.'))
            Param.set_param('mart369.wallet.refunds_to', wallet['refundsTo'])

    @api.model
    def _mart369_hide_old_message_menus(self):
        """Store > Order WhatsApp messages / Order e-mails: now in Settings."""
        for xmlid in ('mart369_whatsapp_bridge.menu_mart369_order_wa',
                      'mart369_email_notify.menu_mart369_order_mails'):
            menu = self.env.ref(xmlid, raise_if_not_found=False)
            if menu and menu.active:
                menu.active = False
