"""One place for the shop's WhatsApp number.

The box sits on WhatsApp and Email's company screen. Ticked on the website's
company, 369 Mart sends sign-in codes and order updates from that company's
"Send WhatsApp from" number. Otherwise 369 Mart's own choice stands.
"""

import html
import logging

from odoo import api, fields, models

_logger = logging.getLogger(__name__)


class WhatsAppConfig(models.Model):
    _inherit = 'whatsapp.config'

    mart369_use_main_wa = fields.Boolean(
        string="Send 369 Mart sign-in codes and order updates from this company's main WhatsApp",
        help="Ticked on the website's company: customers get their sign-in code and order "
             "updates from the number in 'Send WhatsApp from'. Not ticked: 369 Mart uses the "
             "number picked in 369 Mart > Settings > WhatsApp.")
    mart369_use_main_email = fields.Boolean(
        string="Send 369 Mart sign-in codes by e-mail from this company's main e-mail",
        help="Ticked on the website's company: a customer who signs in with an e-mail gets "
             "the code from the address in 'Send email from'. Not ticked: no code by e-mail.")


class Mart369Config(models.Model):
    _inherit = 'mart369.config'

    @api.model
    def _mart369_main_wa_session(self):
        """The company's main WhatsApp when its 369 Mart box is ticked, else empty."""
        website = self.env['website'].sudo().search([], limit=1)
        company = website.company_id or self.env.company
        config = self.env['whatsapp.config'].sudo().search(
            [('company_id', '=', company.id)], limit=1)
        session = config.default_whatsapp_session_id if config.mart369_use_main_wa else False
        return session if session and session.active else self.env['whatsapp.session']

    @api.model
    def _mart369_admin_settings_groups(self):
        groups = super()._mart369_admin_settings_groups()
        main = self._mart369_main_wa_session()
        if main and groups.get('whatsapp'):
            # Shown as the picked number, so Settings says where it really comes from.
            groups['whatsapp']['sessionId'] = main.id
            groups['whatsapp']['fromWaEmail'] = True
        return groups


class Mart369Whatsapp(models.AbstractModel):
    _inherit = 'mart369.whatsapp'

    @api.model
    def _mart369_session(self):
        return self.env['mart369.config'].sudo()._mart369_main_wa_session() or super()._mart369_session()


class StockPicking(models.Model):
    _inherit = 'stock.picking'

    def _mart369_wa_session(self):
        return self.env['mart369.config'].sudo()._mart369_main_wa_session() or super()._mart369_wa_session()


class ResPartner(models.Model):
    _inherit = 'res.partner'

    @api.model
    def _mart369_main_email_session(self):
        """The company's main e-mail when its e-mail box is ticked, else empty."""
        website = self.env['website'].sudo().search([], limit=1)
        company = website.company_id or self.env.company
        config = self.env['whatsapp.config'].sudo().search(
            [('company_id', '=', company.id)], limit=1)
        session = config.email_session_id if config.mart369_use_main_email else False
        return (session if session and session.active else False), company

    def _mart369_send_email_code(self, email, code):
        session, company = self._mart369_main_email_session()
        if not session:
            return super()._mart369_send_email_code(email, code)
        shop = '369 Mart'       # the shop's name customers know, not the branch's
        subject = "%s is your %s verification code" % (code, shop)
        text = ("%s is your %s verification code. Valid for 10 minutes.\n\n"
                "Do not share this code with anyone. %s will never ask for it.\n"
                "If you did not ask for it, you can ignore this e-mail." % (code, shop, shop))
        try:
            # The shop's e-mail look (green, big code), shared with the order e-mails.
            from odoo.addons.mart369_email_notify.models.mail_layout import code_mail
            logo = (self.env['mart369.mail'].sudo()._mart369_mail_logo_url()
                    if 'mart369.mail' in self.env else '')
            body = code_mail(code, shop, logo)
        except ImportError:
            body = ("<p><b style=\"font-size:24px;letter-spacing:4px\">%s</b></p>"
                    "<p>is your %s verification code. Valid for 10 minutes.</p>"
                    "<p>Do not share this code with anyone. %s will never ask for it.<br>"
                    "If you did not ask for it, you can ignore this e-mail.</p>"
                    % (code, html.escape(shop), html.escape(shop)))
        sent = session.sudo().with_context(wa_from_name=shop).send_email(
            email, subject, body_html=body, body_text=text)
        return 'sent' if sent else 'offline'
