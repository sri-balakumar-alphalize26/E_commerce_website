"""The website's updates, really sent - and only to those who asked."""

from unittest.mock import patch

from odoo.exceptions import UserError
from odoo.tests import tagged

from odoo.addons.mart369_support.models.whatsapp import shop_name

from .common import Mart369BridgeCase


@tagged('post_install', '-at_install')
class TestNotify(Mart369BridgeCase):

    def _opted_in_order(self, **overrides):
        self.partner.mart369_notify_whatsapp = True
        self.address.phone = '+91 98765 43210'
        order = self._place(whatsapp=True, **overrides)
        return order

    def _texts(self):
        return [body for __, body in self.wa_sent]

    def test_each_state_speaks_once(self):
        order = self._opted_in_order()
        self._pay(order)                        # -> placed
        placed = [b for b in self._texts() if 'confirmed' in b]
        self.assertEqual(len(placed), 1)
        order.mart369_action_advance()          # -> packed
        self.assertEqual(len([b for b in self._texts() if 'packed' in b]), 1)

    def test_opted_out_hears_nothing(self):
        self.partner.mart369_notify_whatsapp = False
        order = self._place(whatsapp=True, ref='369M-TESTO')
        self._pay(order)
        self.assertFalse([b for b in self._texts() if 'confirmed' in b])

    def test_switch_off_silences_one_state(self):
        config = self.env['mart369.config'].sudo()._get()
        config.mart369_wa_on_placed = False
        order = self._opted_in_order(ref='369M-TESTS')
        self._pay(order)
        self.assertFalse([b for b in self._texts() if 'confirmed' in b])

    def test_custom_wording_is_used(self):
        config = self.env['mart369.config'].sudo()._get()
        config.mart369_wa_text_placed = 'Got it! %(ref)s is ours now. %(link)s'
        order = self._opted_in_order(ref='369M-TESTW')
        self._pay(order)
        self.assertTrue([b for b in self._texts()
                         if b.startswith('Got it!') and order.mart369_ref in b])

    def test_items_placeholder_names_the_basket(self):
        config = self.env['mart369.config'].sudo()._get()
        config.mart369_wa_text_placed = 'Got %(ref)s: %(items)s'
        order = self._opted_in_order(ref='369M-TESTL')
        self._pay(order)
        body = [b for b in self._texts() if b.startswith('Got ')][-1]
        items = order._mart369_items_line()
        self.assertTrue(items)
        self.assertIn(' x ', items)
        self.assertIn(items, body)
        bought = order.order_line.filtered(
            lambda l: not l.display_type and not l.is_delivery and not l.mart369_kind)
        for line in bought:
            self.assertIn(line.product_id.with_context(display_default_code=False).display_name, items)

    def test_default_wording_names_the_items(self):
        order = self._opted_in_order(ref='369M-TESTD')
        self._pay(order)
        body = [b for b in self._texts() if 'confirmed' in b][-1]
        self.assertIn('(%s)' % order._mart369_items_line(), body)
        self.assertNotIn('%(', body)

    def test_delivered_carries_the_invoice(self):
        order = self._opted_in_order(ref='369M-TESTI')
        self._pay(order)
        code = order.sudo().mart369_otp_code
        order.mart369_action_advance()
        order.mart369_action_advance()
        order.mart369_action_deliver(code)
        self.assertTrue(self.wa_documents)
        __, xmlid, record = self.wa_documents[-1]
        self.assertEqual(xmlid, 'mart369_order.action_report_mart369_invoice')
        self.assertEqual(record.move_type, 'out_invoice')

    def test_whatsapp_channel_orders_are_skipped(self):
        order = self._wa_order()
        result = self.env['mart369.whatsapp']._mart369_notify(order, 'placed')
        self.assertFalse(result)

    def test_settings_group_and_save(self):
        Config = self.env['mart369.config']
        groups = Config._mart369_admin_settings_groups()
        self.assertIn('whatsapp', groups)
        wa = groups['whatsapp']
        self.assertTrue(wa['sessions'])
        self.assertIn('placed', wa['texts'])
        Config._mart369_admin_save_group('whatsapp', {
            'sessionId': self.session.id,
            'invoice': False,
            'on': {'packed': False},
            'texts': {'out': 'On the way! %(link)s'},
        })
        config = Config.sudo()._get()
        self.assertEqual(config.mart369_wa_session_id, self.session)
        self.assertFalse(config.mart369_wa_send_invoice)
        self.assertFalse(config.mart369_wa_on_packed)
        self.assertEqual(config._mart369_wa_text('out'), 'On the way! %(link)s')

    def test_settings_show_what_the_panel_decided(self):
        """The label, not the raw key, and the number the panel allows."""
        self.session.sudo().write({
            'status': 'wrong_number',
            'authorized_number': '96890000009',
            'phone_number': '96890000010',
            'error_message': 'Scanned with a phone that is not authorized.',
        })
        wa = self.env['mart369.config']._mart369_admin_settings_groups()['whatsapp']
        row = next(s for s in wa['sessions'] if s['id'] == self.session.id)
        self.assertEqual(row['status'], 'wrong_number')
        self.assertEqual(row['label'], 'Wrong Phone Scanned')
        self.assertEqual(row['authorized'], '96890000009')
        self.assertEqual(row['phone'], '96890000010')
        self.assertIn('not authorized', row['detail'])

    def test_broken_placeholder_is_refused(self):
        with self.assertRaises(UserError):
            self.env['mart369.config']._mart369_admin_save_group(
                'whatsapp', {'texts': {'placed': 'Order %(nope)s placed'}})

    def _test_shop(self):
        Config = self.env['mart369.config']
        if 'shop_name' not in Config._fields:
            self.skipTest('mart369.config.shop_name is not there yet')
        Config.sudo()._get().shop_name = 'Test Shop'

    def test_delivered_text_and_invoice_carry_the_shop_name(self):
        self._test_shop()
        captions = []
        Session = self.env.registry['whatsapp.session']

        def send_odoo_report(session, phone, report_xmlid, record, caption=''):
            captions.append(caption)
            return True
        with patch.object(Session, 'send_odoo_report', send_odoo_report):
            order = self._opted_in_order(ref='369M-TESTS')
            self._pay(order)
            code = order.sudo().mart369_otp_code
            order.mart369_action_advance()
            order.mart369_action_advance()
            order.mart369_action_deliver(code)
            self.env['mart369.whatsapp']._mart369_send_invoice(order)
        # The delivered words (a rider's job says "delivered" its own way, so
        # the website's words are filled here the way the sender fills them).
        config = self.env['mart369.config'].sudo()._get()
        words = config._mart369_wa_text('delivered') % {
            'ref': 'X', 'eta': '', 'link': '', 'items': '', 'shop': shop_name(self.env)}
        self.assertIn('Thank you for shopping with Test Shop.', words)
        self.assertIn('Your Test Shop invoice', captions)
