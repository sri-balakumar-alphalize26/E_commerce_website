"""Notify me when back in stock: saved once, sent once, only when back."""

from odoo.tests import tagged

from .common import Mart369BridgeCase

PHONE = '+919876512345'


@tagged('post_install', '-at_install')
class TestStockAlert(Mart369BridgeCase):

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        env = cls.env
        config = env['mart369.config'].sudo()._get()
        config.mart369_wa_session_id = cls.session.id
        # The picture switch is the shop's own setting, not this test's concern.
        config.require_image = False
        cls.tmpl = env['product.template'].sudo().create({
            'name': 'Alert Test Kettle', 'is_published': True, 'list_price': 25,
            'type': 'consu', 'is_storable': True,
        })
        cls.variant = cls.tmpl.product_variant_id
        cls.Alert = env['mart369.stock.alert'].sudo()

    def _restock(self, qty=5):
        wh = self.env['stock.warehouse'].search(
            [('company_id', '=', self.env.company.id)], limit=1)
        self.env['stock.quant'].sudo()._update_available_quantity(
            self.variant, wh.lot_stock_id, qty)

    def _alert_texts(self):
        return [b for __, b in self.wa_sent if 'back in stock' in b]

    def test_saved_once(self):
        ok, first = self.Alert._mart369_ask(self.variant, PHONE)
        ok2, second = self.Alert._mart369_ask(self.variant, '+91 98765 12345')
        self.assertTrue(ok and ok2)
        self.assertEqual(first, second)
        self.assertEqual(self.Alert.search_count([('product_id', '=', self.variant.id)]), 1)
        self.assertEqual(first.phone, PHONE)

    def test_bad_phone_refused(self):
        ok, why = self.Alert._mart369_ask(self.variant, '12')
        self.assertFalse(ok)
        self.assertTrue(why)
        self.assertFalse(self.Alert.search([('product_id', '=', self.variant.id)]))

    def test_not_sent_while_out_of_stock(self):
        __, alert = self.Alert._mart369_ask(self.variant, PHONE)
        self.Alert._cron_mart369_send_stock_alerts()
        self.assertFalse(alert.sent_on)
        self.assertFalse(self._alert_texts())

    def test_sent_when_back_and_only_once(self):
        __, alert = self.Alert._mart369_ask(self.variant, PHONE)
        self._restock()
        self.assertEqual(self.Alert._mart369_back_in_stock(self.variant), self.variant)
        self.Alert._cron_mart369_send_stock_alerts()
        self.assertTrue(alert.sent_on)
        texts = self._alert_texts()
        self.assertEqual(len(texts), 1)
        self.assertIn('Good news: Alert Test Kettle is back in stock at', texts[0])
        self.assertIn('/product/%d' % self.tmpl.id, texts[0])
        self.assertNotIn('odoo', texts[0].lower())
        self.assertEqual(self.wa_sent[-1][0], PHONE.lstrip('+'))
        self.Alert._cron_mart369_send_stock_alerts()
        self.assertEqual(len(self._alert_texts()), 1)
        # Asking again after it was sent opens a new request.
        __, again = self.Alert._mart369_ask(self.variant, PHONE)
        self.assertNotEqual(again, alert)
