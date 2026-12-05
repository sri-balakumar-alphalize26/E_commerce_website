"""The website's order updates, actually sent.

`mart369.whatsapp` (mart369_support) decided *whether* to speak - two
consents, a number to reach - and then had no gateway to speak through. Now
there is one. This override keeps every one of its decisions and replaces
only the mouth: the message goes out through a real `whatsapp.session`, the
wording and the per-state switches live on the console's Settings, and a
delivered order can carry its invoice as a PDF.

To the customer's **own** number - the account's, not the delivery address's,
which may be a neighbour taking the parcel in. The address phone hears only
the door code (stock_picking.py).

Three silences, on purpose:

* a **WhatsApp-channel order** gets nothing from here - the selling flow
  already talks to that customer in their own chat, step by step;
* an order with a **rider job** gets its shipped / out / delivered words from
  the job (stock_picking.py, in the same words a WhatsApp customer reads),
  so not from here as well - the invoice still follows delivery;
* a session that is offline **queues** rather than fails: the gateway stores
  the message as pending and its outbox cron sends it when the number comes
  back, so "queued" counts as told.
"""

import logging

from odoo import api, models

from odoo.addons.mart369_support.models.whatsapp import MESSAGES, LINK_PARAM, DEFAULT_LINK, shop_name
from odoo.addons.whatsapp_gateway.models.whatsapp_session import WhatsAppQueued

_logger = logging.getLogger(__name__)

# The website states a rider job announces itself.
JOB_STATES = ('shipped', 'out', 'delivered')


class Mart369Whatsapp(models.AbstractModel):
    _inherit = 'mart369.whatsapp'

    @api.model
    def _mart369_available(self):
        """There is a gateway module; whether a session is connected is the
        send's problem, because an offline session still queues."""
        return 'whatsapp.session' in self.env

    @api.model
    def _mart369_session(self):
        """Which number the shop speaks from: the one picked on Settings,
        else whichever session is connected, else any active one."""
        Session = self.env['whatsapp.session'].sudo()
        config = self.env['mart369.config'].sudo()._get()
        session = config.mart369_wa_session_id
        if session and session.active:
            return session
        return (Session.get_connected_session()
                or Session.search([('active', '=', True)], limit=1))

    @api.model
    def _mart369_customer_number(self, order):
        """The customer's own phone - the account's - else, for an account
        with no number yet, the delivery address's."""
        customer = order.partner_id.commercial_partner_id
        return customer.phone or super()._mart369_number(order)

    @api.model
    def _mart369_number(self, order):
        return self._mart369_customer_number(order)

    @api.model
    def _mart369_notify(self, order, state):
        """Send one update, if everything lines up. Never raises."""
        if order.mart369_channel == 'whatsapp':
            return False
        config = self.env['mart369.config'].sudo()._get()
        # 4 Dec 2026: the Store no longer texts website customers, so 369 Mart
        # tells every step itself, in its own layout - also with a rider job.
        if False and state in JOB_STATES and order._mart369_bridge_job():
            if (state == 'delivered' and config.mart369_wa_send_invoice
                    and config._mart369_wa_on(state)
                    and self._mart369_wants(order)
                    and self._mart369_available()):
                return self._mart369_send_invoice(order)
            return False
        if not config._mart369_wa_on(state):
            return False
        template = config._mart369_wa_text(state)
        if not template or not self._mart369_wants(order):
            return False
        if not self._mart369_available():
            _logger.info(
                'mart369: no WhatsApp gateway installed, not telling %s about %s',
                order.partner_id.display_name, order.mart369_ref)
            return False
        link = (self.env['ir.config_parameter'].sudo().get_param(LINK_PARAM)
                or DEFAULT_LINK)
        try:
            body = template % {
                'ref': order.mart369_ref or '',
                'eta': order.mart369_eta or '',
                'link': link % (order.mart369_ref or '') if '%s' in link else link,
                'items': order._mart369_items_line(),
                'shop': shop_name(self.env),
            }
            body = body.replace(' ()', '')   # no items: no empty brackets
        except (KeyError, TypeError, ValueError):
            _logger.warning('mart369: bad WhatsApp wording for %s', state)
            return False
        sent = self._mart369_send(order, body, state=state)
        if sent and state == 'delivered' and config.mart369_wa_send_invoice:
            self._mart369_send_invoice(order)
        return sent

    # The look of an order update (4 Dec 2026): WhatsApp's own text styling -
    # *bold*, _italic_ and emoji - in short blocks, plain text only (a normal
    # number sending normal messages). The track link goes last, so the
    # preview card WhatsApp draws for it sits with the message.
    ICONS = {'placed': '🛍️', 'packed': '📦', 'shipped': '🚚',
             'out': '🛵', 'delivered': '🎉', 'cancelled': '❌'}
    HEADS = {'placed': 'Order confirmed', 'packed': 'Order packed',
             'shipped': 'On its way to your area', 'out': 'On the way',
             'delivered': 'Delivered', 'cancelled': 'Order cancelled'}
    LINES = {'placed': "Thanks for your order! The store is getting it ready.",
             'packed': "Your order is packed and waiting for a rider.",
             'shipped': "Your order has left the store.",
             'out': "The rider has picked up your order and is on the way. "
                    "Your delivery code comes on WhatsApp when the rider reaches you.",
             'delivered': "Enjoy your order! Thank you for shopping with 369 Mart.",
             'cancelled': "Your order was cancelled. If you paid, the money is on its way back."}
    DONE = {'placed': 1, 'packed': 2, 'shipped': 3, 'out': 3, 'delivered': 4}
    SHOWN_ITEMS = 5

    @api.model
    def _mart369_styled(self, order, state, body):
        """The update laid out in short blocks - or the shop's words alone
        when "Dress up the messages" is off. Words the shop wrote itself on
        Settings > WhatsApp are kept, under the headline; the standard words
        are replaced by the blocks (they only repeated the same facts)."""
        config = self.env['mart369.config'].sudo()._get()
        if not state or state not in self.HEADS or not config.mart369_wa_card:
            return body
        ref = order.mart369_ref or ''
        custom = (config._mart369_wa_text(state) or '').strip()
        own_words = custom and custom != (MESSAGES.get(state) or '').strip()

        out = ['%s *%s*' % (self.ICONS[state], self.HEADS[state]),
               '_Order #%s_' % ref, '']
        out.append(body.strip() if own_words else self.LINES[state])

        done = self.DONE.get(state)
        if done:
            names = ('Placed', 'Packed', 'On the way', 'Delivered')
            out += ['', '  ›  '.join(
                ('✅ *%s*' % n) if i < done else ('▫️ %s' % n) for i, n in enumerate(names))]

        lines = order.order_line.filtered(
            lambda l: not l.display_type and not getattr(l, 'is_delivery', False)
            and l.price_total >= 0 and l.product_uom_qty > 0)
        if lines:
            out += ['', '🛒 *Your items*']
            for line in lines[:self.SHOWN_ITEMS]:
                name = line.product_id.with_context(display_default_code=False).display_name or line.name or ''
                out.append('• %s × %s' % ('%g' % line.product_uom_qty, name))
            if len(lines) > self.SHOWN_ITEMS:
                out.append('• _and %s more_' % (len(lines) - self.SHOWN_ITEMS))
        currency = order.currency_id
        total = '%s %s' % (currency.name, '{:,.{p}f}'.format(
            order.amount_total, p=currency.decimal_places))
        out += ['', '💰 Total: *%s*' % total]
        eta = (order.mart369_eta or '').strip()
        if eta and state not in ('delivered', 'cancelled'):
            out.append('🕒 %s' % eta)

        if state not in ('delivered', 'cancelled'):
            link = (self.env['ir.config_parameter'].sudo().get_param(LINK_PARAM)
                    or DEFAULT_LINK)
            link = link % ref if '%s' in link else link
            out += ['', '📍 *Track your order*', link]
        else:
            out += ['', '💚 _369 Mart_']
        return chr(10).join(out)

    def _mart369_send(self, order, body, state=None):
        """Through the session, and queued counts as sent."""
        number = self._mart369_number(order)
        session = self._mart369_session()
        if not session or not number:
            _logger.info('mart369: no WhatsApp session to tell %s about %s',
                         order.partner_id.display_name, order.mart369_ref)
            return False
        try:
            body = self._mart369_styled(order, state, body)
        except Exception:  # noqa: BLE001 - the plain words still go
            _logger.exception('mart369: could not style the update for %s', order.mart369_ref)
        try:
            session.send_message(number, body)
            return True
        except WhatsAppQueued:
            return True
        except Exception:  # noqa: BLE001 - an update is never worth an order
            _logger.exception('mart369: could not send a WhatsApp update for %s',
                              order.mart369_ref)
        return False

    @api.model
    def _mart369_send_invoice(self, order):
        invoice = order.sudo().invoice_ids.filtered(
            lambda m: m.state == 'posted')[:1]
        if not invoice:
            return False
        number = self._mart369_number(order)
        session = self._mart369_session()
        if not session or not number:
            return False
        try:
            session.send_odoo_report(
                number, 'mart369_order.action_report_mart369_invoice',
                invoice, caption=self.env._('Your %(shop)s invoice', shop=shop_name(self.env)))
            return True
        except WhatsAppQueued:
            return True
        except Exception:  # noqa: BLE001
            _logger.exception('mart369: could not send the invoice for %s',
                              order.mart369_ref)
        return False
