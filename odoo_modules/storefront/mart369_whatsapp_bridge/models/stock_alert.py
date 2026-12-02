"""Notify me when back in stock.

A shopper on a sold-out product page leaves a mobile number (or, signed in,
the account's own). Every 15 minutes a cron looks at the open requests whose
product the shop would list again *and* has free stock, and sends one
WhatsApp message each. One open request per product and number: asking twice
is not two messages.
"""

import logging

from odoo import _, api, fields, models
from odoo.addons.whatsapp_gateway.models.whatsapp_session import WhatsAppQueued


_logger = logging.getLogger(__name__)

LINK_PARAM = 'mart369_support.track_url'
SHOP_SITE = 'https://shop.369ai.biz'


class Mart369StockAlert(models.Model):
    _name = 'mart369.stock.alert'
    _description = 'Back-in-stock request'
    _order = 'create_date desc, id desc'

    product_id = fields.Many2one('product.product', string='Product',
                                 required=True, ondelete='cascade', index=True)
    partner_id = fields.Many2one('res.partner', string='Customer', ondelete='set null')
    phone = fields.Char(string='Phone', required=True, index=True,
                        help='E.164, e.g. +919876543210')
    sent_on = fields.Datetime(string='Sent on', readonly=True, copy=False)
    create_date = fields.Datetime(string='Asked on', readonly=True)

    # Asking twice is one request, not two messages.
    _open_unique = models.UniqueIndex('(product_id, phone) WHERE sent_on IS NULL')

    # ----------------------------------------------------------- asking

    @api.model
    def _mart369_ask(self, product, phone, partner=None):
        """Open (or keep) the one request for this product and number.

        Returns ``(True, record)`` or ``(False, 'why not')``."""
        Partner = self.env['res.partner'].sudo()
        ok, e164 = Partner._mart369_check_mobile(phone, partner=partner or None)
        if not ok:
            return False, e164
        product = product.sudo()
        if not product.exists():
            return False, _('That product is not available.')
        existing = self.sudo().search([
            ('product_id', '=', product.id), ('phone', '=', e164),
            ('sent_on', '=', False)], limit=1)
        if existing:
            if partner and not existing.partner_id:
                existing.partner_id = partner.id
            return True, existing
        return True, self.sudo().create({
            'product_id': product.id, 'phone': e164,
            'partner_id': partner.id if partner else False,
        })

    # ---------------------------------------------------------- sending

    @api.model
    def _mart369_back_in_stock(self, products):
        """The variants here the shop would list and that have free stock -
        the shop's own listing rule plus its own stock count."""
        products = products.sudo()
        if not products:
            return products
        Template = self.env['product.template'].sudo()
        listed = Template.search(Template._mart369_listed_domain()
                                 + [('id', 'in', products.product_tmpl_id.ids)])
        products = products.filtered(lambda p: p.product_tmpl_id in listed and p.active)
        if 'free_qty' not in products._fields:
            return products.browse()
        mixin = self.env['mart369.serializable'].sudo()
        view = mixin._mart369_stock_view(products)
        return products.browse([p.id for p in view if (p.free_qty or 0) > 0])

    @api.model
    def _mart369_site(self):
        from urllib.parse import urlsplit
        link = self.env['ir.config_parameter'].sudo().get_param(LINK_PARAM) or ''
        parts = urlsplit(link)
        if parts.scheme and parts.netloc:
            return '%s://%s' % (parts.scheme, parts.netloc)
        return SHOP_SITE

    def _mart369_link(self):
        """The product page, as the site addresses it (components/home/nav.js):
        a template id, or 'v<id>' for a product with a choice of variants."""
        self.ensure_one()
        key = self.env['mart369.serializable'].sudo()._mart369_card_key(self.product_id)
        return '%s/product/%s' % (self._mart369_site(), key)

    @api.model
    def _mart369_shop_name(self):
        name = (self.env.company.name or '').strip()
        if not name or 'odoo' in name.lower():
            name = '369 Mart'
        return name

    def _mart369_body(self):
        self.ensure_one()
        return _('Good news: %(product)s is back in stock at %(shop)s. %(link)s',
                 product=self.product_id.display_name,
                 shop=self._mart369_shop_name(), link=self._mart369_link())

    def _mart369_send_one(self, session):
        """One message. True when sent or queued. Never raises."""
        self.ensure_one()
        digits = ''.join(ch for ch in self.phone or '' if ch.isdigit())
        if not digits:
            return False
        try:
            session.send_message(digits, self._mart369_body())
            return True
        except WhatsAppQueued:
            return True
        except Exception:  # noqa: BLE001 - a reminder is never worth a crash
            _logger.exception('mart369: could not send back-in-stock alert %s', self.id)
            return False

    @api.model
    def _cron_mart369_send_stock_alerts(self):
        """Every open request whose product is back: one message, then done."""
        try:
            open_alerts = self.sudo().search([('sent_on', '=', False)])
            if not open_alerts:
                return 0
            back = self._mart369_back_in_stock(open_alerts.product_id)
            due = open_alerts.filtered(lambda a: a.product_id in back)
            if not due:
                return 0
            session = self.env['mart369.whatsapp']._mart369_session()
            if not session:
                _logger.info('mart369: no WhatsApp session for back-in-stock alerts')
                return 0
            sent = 0
            for alert in due:
                if alert._mart369_send_one(session):
                    alert.sent_on = fields.Datetime.now()
                    sent += 1
            return sent
        except Exception:  # noqa: BLE001 - a cron must never raise
            _logger.exception('mart369: back-in-stock cron failed')
            return 0
