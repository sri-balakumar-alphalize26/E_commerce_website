"""Settings > WhatsApp: the wording, the not-connected note, the panel button."""

from odoo.tests import TransactionCase, tagged
from odoo.tools import file_open


@tagged('post_install', '-at_install')
class TestSettingsTexts(TransactionCase):

    def _read(self, name):
        with file_open('mart369_whatsapp_bridge/static/src/settings/' + name) as f:
            return f.read()

    def test_label_says_sign_in_codes_too(self):
        xml = self._read('settings_bridge.xml')
        self.assertIn('Sign-in codes and order updates are sent from', xml)
        self.assertNotIn('<span>Send order updates from</span>', xml)

    def test_not_connected_note(self):
        xml = self._read('settings_bridge.xml')
        self.assertIn("Customers can't sign in or get order updates until this number is connected.", xml)
        self.assertIn('waNotConnected', self._read('settings_bridge.js'))

    def test_items_chip_on_the_message_screen(self):
        with file_open('mart369_payment/static/src/desk/message_words.js') as f:
            js = f.read()
        self.assertIn('["items", _t("items"), _t("Items")]', js)
        self.assertIn('items: _t("2 x Milk 1L, 1 x Bread")', js)

    def test_open_panel_button_and_action(self):
        self.assertIn('Open WhatsApp panel', self._read('settings_bridge.xml'))
        js = self._read('settings_bridge.js')
        self.assertIn('whatsapp_gateway.action_whatsapp_session', js)
        if 'whatsapp.session' in self.env:
            action = self.env.ref('whatsapp_gateway.action_whatsapp_session', raise_if_not_found=False)
            self.assertTrue(action)
            self.assertEqual(action.res_model, 'whatsapp.session')
