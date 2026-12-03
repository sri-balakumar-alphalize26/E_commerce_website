"""Ticked: 369 Mart sends from the company's main WhatsApp. Not ticked: as before."""

from unittest.mock import patch

from odoo.tests import TransactionCase, tagged


@tagged('post_install', '-at_install')
class TestWaEmailLink(TransactionCase):

    def setUp(self):
        super().setUp()
        Session = self.env['whatsapp.session'].sudo()
        self.main = Session.create({'name': 'Main shop phone', 'gateway_api_key': 'link-main'})
        self.other = Session.create({'name': 'Other phone', 'gateway_api_key': 'link-other'})
        website = self.env['website'].sudo().search([], limit=1)
        company = website.company_id or self.env.company
        self.config = self.env['whatsapp.config'].sudo().get_config(company.id)
        self.config.default_whatsapp_session_id = self.main
        self.env['mart369.config'].sudo()._get().mart369_wa_session_id = self.other

    def test_not_ticked_keeps_369_choice(self):
        self.config.mart369_use_main_wa = False
        self.assertEqual(self.env['mart369.whatsapp']._mart369_session(), self.other)

    def test_ticked_uses_main(self):
        self.config.mart369_use_main_wa = True
        self.assertEqual(self.env['mart369.whatsapp']._mart369_session(), self.main)
        groups = self.env['mart369.config']._mart369_admin_settings_groups()
        self.assertEqual(groups['whatsapp']['sessionId'], self.main.id)

    def test_email_code_from_main_email(self):
        Partner = self.env['res.partner']
        self.config.email_session_id = self.main
        self.config.mart369_use_main_email = False
        self.assertEqual(Partner._mart369_send_email_code('a@369mart.test', '123456'), 'none')
        self.config.mart369_use_main_email = True
        Session = type(self.env['whatsapp.session'])
        with patch.object(Session, 'send_email', return_value=True) as send:
            self.assertEqual(Partner._mart369_send_email_code('a@369mart.test', '123456'), 'sent')
        self.assertEqual(send.call_args.args[0], 'a@369mart.test')
        self.assertIn('123456', send.call_args.args[1])
        with patch.object(Session, 'send_email', return_value=False):
            self.assertEqual(Partner._mart369_send_email_code('a@369mart.test', '1'), 'offline')
