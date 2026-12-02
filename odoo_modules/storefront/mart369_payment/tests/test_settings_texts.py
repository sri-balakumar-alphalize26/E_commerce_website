"""The Settings screen's warnings and its leave-the-tab question are there."""

from odoo.tests import TransactionCase, tagged
from odoo.tools import file_open


@tagged('post_install', '-at_install')
class TestSettingsTexts(TransactionCase):

    def _read(self, name):
        with file_open('mart369_payment/static/src/desk/' + name) as f:
            return f.read()

    def test_all_payments_off_warning(self):
        xml = self._read('settings_desk.xml')
        self.assertIn("Customers can't pay for any order while every payment method is off.", xml)
        self.assertIn('allPayOff', self._read('settings_desk.js'))

    def test_leaving_a_tab_asks_first(self):
        xml = self._read('settings_desk.xml')
        self.assertIn('mart369_payment.LeaveTabDialog', xml)
        for word in ('>Save<', '>Discard<', '>Stay<'):
            self.assertIn(word, xml)
        self.assertIn('LeaveTabDialog', self._read('settings_desk.js'))

    def test_providers_action_exists(self):
        self.assertTrue(self.env.ref('payment.action_payment_provider', raise_if_not_found=False))
