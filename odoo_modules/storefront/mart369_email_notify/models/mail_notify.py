"""The website's order updates, by e-mail.

Same six steps and placeholders as the WhatsApp updates, to the e-mail on the
customer's account. Sent from the company's "Send email from" address (the
one the e-mail sign-in code uses), else through the database's own outgoing
mail, so nothing is lost when the gateway account is not set up.

Website orders only: a WhatsApp group order (channel 'whatsapp', or no
website reference) already hears everything in its own chat.
"""

import base64
import logging
from urllib.parse import urlsplit

from odoo import api, models
from odoo.tools import format_amount

from odoo.addons.mart369_support.models.whatsapp import LINK_PARAM, DEFAULT_LINK

from . import mail_layout as L

_logger = logging.getLogger(__name__)

INVOICE_REPORT = 'mart369_order.action_report_mart369_invoice'
SHOP = '369 Mart'   # the name customers know, not the branch's


class Mart369Mail(models.AbstractModel):
    _name = 'mart369.mail'
    _description = '369 Mart order e-mails'

    # ----------------------------------------------------------- who, from

    @api.model
    def _mart369_company(self):
        website = self.env['website'].sudo().search([], limit=1) \
            if 'website' in self.env else False
        return (website and website.company_id) or self.env.company

    @api.model
    def _mart369_sender(self):
        """The gateway session that mails for the shop's company, or empty."""
        Session = self.env['whatsapp.session'].sudo()
        company = self._mart369_company()
        config = self.env['whatsapp.config'].sudo().search(
            [('company_id', '=', company.id)], limit=1)
        session = config.email_session_id if config else Session
        if session and session.active and session.use_email and session.authorized_email:
            return session
        return Session.search([
            ('active', '=', True), ('use_email', '=', True),
            ('authorized_email', '!=', False),
            ('company_id', 'in', [company.id, False]),
        ], limit=1)

    @api.model
    def _mart369_email(self, order):
        customer = order.partner_id.commercial_partner_id
        return (customer.email or order.partner_id.email or '').strip()

    # --------------------------------------------------------------- send

    @api.model
    def _mart369_notify(self, order, state):
        """E-mail one update, if everything lines up. Never raises."""
        if 'mart369_channel' in order._fields and order.mart369_channel == 'whatsapp':
            return False
        if not order.mart369_ref:
            return False
        config = self.env['mart369.config'].sudo()._get()
        if not config._mart369_mail_on(state):
            return False
        to = self._mart369_email(order)
        if not to:
            return False
        link = (self.env['ir.config_parameter'].sudo().get_param(LINK_PARAM)
                or DEFAULT_LINK)
        values = {
            'ref': order.mart369_ref,
            'eta': order.mart369_eta or '',
            'link': link % order.mart369_ref if '%s' in link else link,
            'items': order._mart369_items_line(),
        }
        try:
            subject = config._mart369_mail_subject(state) % values
            text = (config._mart369_mail_text(state) % values).replace(' ()', '')
        except (KeyError, TypeError, ValueError):
            _logger.warning('mart369: bad e-mail wording for %s', state)
            return False
        attachments = []
        if state == 'delivered' and config.mart369_mail_send_invoice:
            pdf = self._mart369_invoice_pdf(order)
            if pdf:
                attachments.append(pdf)
        button = values['link'] if state not in ('delivered', 'cancelled') else ''
        body = self._mart369_body_html(order, text.strip(), button, state=state,
                                       invoice=bool(attachments))
        return self._mart369_send(order, to, subject, text.strip(), body, attachments)

    @api.model
    def _mart369_item_rows(self, order):
        """[(name, qty, price)] of the order's lines, and the total, as text."""
        currency = order.currency_id
        rows = []
        for line in order.order_line.filtered(lambda l: not l.display_type):
            qty = line.product_uom_qty
            extra = getattr(line, 'is_delivery', False) or line.price_total < 0
            name = (line.product_id.display_name or line.name or '') if not extra \
                else (line.name or '').split('\n')[0]
            rows.append((name, '' if extra else ('%g' % qty),
                         format_amount(self.env, line.price_total, currency)))
        return rows, format_amount(self.env, order.amount_total, currency)

    @api.model
    def _mart369_body_html(self, order, text, link, state=None, invoice=False):
        """Design 4 in shop green: title, the shop's wording, the step line,
        the items and total, and a button (mail_layout.py)."""
        ref = order.mart369_ref or ''
        track = (self.env['ir.config_parameter'].sudo().get_param(LINK_PARAM) or DEFAULT_LINK)
        parts = urlsplit(track)
        site = '%s://%s' % (parts.scheme, parts.netloc) if parts.netloc else ''
        # The delivery time is already a phrase ("Arrives by Mon, 7 Dec",
        # "Arriving in 10-20 mins"): shown as it is, never with a second "Arriving".
        eta = (order.mart369_eta or '').strip() if state not in ('delivered', 'cancelled') else ''
        if state in L.BANNERS:
            line = 'Your invoice is attached.' if state == 'delivered' and invoice else None
            top = L.bar('%s/369mart/logo' % site if site else '') + L.banner(state, line)
            inner = ''
        else:
            top = ''
            inner = L.title('Order #%s' % ref)
        name = (order.partner_id.name or '').split(' ')[0]
        inner += L.para('Hi %s,' % name if name else 'Hello,')
        inner += L.para(text)
        inner += L.steps(state)
        inner += L.summary(ref, eta, 'Delivery' if eta and not eta.lower().startswith('arriv') else 'Arriving')
        rows, total = self._mart369_item_rows(order)
        if rows:
            inner += L.heading('Items in this order')
            inner += L.items(rows, total)
        if link:
            inner += L.button('Track your order', link, L.SUN, L.INK)
        elif state == 'delivered':
            shop = site + '/' if site else ''
            if shop:
                inner += L.button('Shop again', shop, L.SUN, L.INK)
        return L.page(inner, top=top)

    @api.model
    def _mart369_invoice_pdf(self, order):
        invoice = order.sudo().invoice_ids.filtered(lambda m: m.state == 'posted')[:1]
        if not invoice:
            return None
        try:
            pdf, __ = self.env['ir.actions.report'].sudo()._render_qweb_pdf(
                INVOICE_REPORT, res_ids=invoice.ids)
        except Exception:  # noqa: BLE001
            _logger.exception('mart369: could not print the invoice for %s', order.mart369_ref)
            return None
        return {
            'filename': '%s.pdf' % (invoice.name or 'invoice').replace('/', '-'),
            'content': pdf,
            'mimetype': 'application/pdf',
        }

    @api.model
    def _mart369_send(self, order, to, subject, text, body, attachments):
        session = self._mart369_sender()
        try:
            if session:
                return bool(session.with_context(wa_from_name=SHOP).send_email(
                    to, subject, body_html=body, body_text=text,
                    attachments=attachments or None))
            # No gateway mail account: the database's own outgoing mail.
            company = self._mart369_company()
            mail = self.env['mail.mail'].sudo().create({
                'subject': subject,
                'body_html': body,
                'email_to': to,
                'email_from': company.email_formatted or company.email or False,
                'auto_delete': True,
                'attachment_ids': [(0, 0, {
                    'name': a['filename'],
                    'datas': base64.b64encode(a['content']),
                    'mimetype': a['mimetype'],
                }) for a in attachments],
            })
            # Queued: Odoo's mail cron sends it, so an order never waits on SMTP.
            return bool(mail)
        except Exception:  # noqa: BLE001 - an update is never worth an order
            _logger.exception('mart369: could not e-mail an update for %s', order.mart369_ref)
        return False
