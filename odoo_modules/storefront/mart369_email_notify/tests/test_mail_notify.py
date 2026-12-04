"""Website orders e-mail the customer, step by step - and only when they should."""

from unittest.mock import patch

from odoo.exceptions import UserError
from odoo.tests import TransactionCase, tagged

from odoo.addons.mart369_order.tests.common import Mart369OrderFixtures


@tagged('post_install', '-at_install')
class TestMailNotify(Mart369OrderFixtures, TransactionCase):

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.sent = []    # (to, subject, text, attachments)

        cls.bodies = []

        def send(self, order, to, subject, text, body, attachments):
            cls.sent.append((to, subject, text, attachments))
            cls.bodies.append(body)
            return True

        patcher = patch.object(cls.env.registry['mart369.mail'], '_mart369_send', send)
        patcher.start()
        cls.addClassCleanup(patcher.stop)
        cls.config = cls.env['mart369.config'].sudo()._get()

    def setUp(self):
        super().setUp()
        self.sent.clear()
        self.bodies.clear()

    def _subjects(self):
        return [subject for __, subject, __, __ in self.sent]

    def test_placed_mails_the_account_address(self):
        order = self._place()
        self._pay(order)
        placed = [s for s in self.sent if 'confirmed' in s[1]]
        self.assertEqual(len(placed), 1)
        to, subject, text, __ = placed[0]
        self.assertEqual(to, self.partner.email)
        self.assertIn(order.mart369_ref, subject)
        self.assertIn(order.mart369_ref, self.bodies[-1])   # in the summary box, not the words

    def test_switch_off_silences_one_step(self):
        self.config.mart369_mail_on_placed = False
        self._pay(self._place())
        self.assertFalse([s for s in self._subjects() if 'confirmed' in s])

    def test_no_email_no_mail(self):
        self.partner.email = False
        self._pay(self._place())
        self.assertFalse(self.sent)

    def test_custom_wording_is_used(self):
        self.config.mart369_mail_subject_placed = 'We have %(ref)s'
        self.config.mart369_mail_text_placed = 'Got it! %(link)s'
        order = self._place()
        self._pay(order)
        self.assertIn('We have %s' % order.mart369_ref, self._subjects())

    def test_items_placeholder_names_the_basket(self):
        self.config.mart369_mail_text_placed = 'Got it! You ordered %(items)s.'
        order = self._place()
        self._pay(order)
        text = [s[2] for s in self.sent if s[2].startswith('Got it!')][-1]
        self.assertIn(order._mart369_items_line(), text)
        self.assertIn(' x ', text)
        name = order.order_line[:1].product_id.with_context(display_default_code=False).display_name
        self.assertIn(name, text)

    def test_default_wording_and_layout(self):
        """E-mail words of their own: no link pasted in, the items in their
        own list, the order number in the summary box, the logo on top."""
        order = self._place()
        self._pay(order)
        to, subject, text, __ = [s for s in self.sent if 'confirmed' in s[1]][-1]
        self.assertIn('Thanks for your order', text)
        self.assertNotIn('http', text)
        body = self.bodies[-1]
        self.assertIn('Items in this order', body)
        self.assertIn('Order number', body)
        # The logo comes from the public picture server, never the shop's own
        # (possibly unreachable) address; without one, the text badge.
        self.assertNotIn('/369mart/logo', body)
        self.assertNotIn('Arriving Arriv', body)
        name = order.order_line[:1].product_id.with_context(display_default_code=False).display_name
        self.assertIn(name, body)

    def test_order_without_website_reference_is_skipped(self):
        order = self._place()
        order.sudo().mart369_ref = False
        self.assertFalse(self.env['mart369.mail']._mart369_notify(order, 'placed'))

    def test_delivered_carries_the_invoice(self):
        order = self._place()
        self._pay(order)
        with patch.object(self.env.registry['mart369.mail'], '_mart369_invoice_pdf',
                          lambda self, order: {'filename': 'INV.pdf', 'content': b'%PDF',
                                               'mimetype': 'application/pdf'}):
            self.env['mart369.mail']._mart369_notify(order, 'delivered')
        __, subject, __, attachments = self.sent[-1]
        self.assertIn('delivered', subject.lower())
        self.assertEqual(attachments[0]['filename'], 'INV.pdf')

    def test_body_has_steps_items_and_button(self):
        order = self._place()
        Mail = self.env['mart369.mail']
        Mail._mart369_notify(order, 'placed')
        body = self.bodies[-1]
        self.assertIn(order.mart369_ref, body)
        self.assertIn('Packed', body)              # the step line
        self.assertIn('Order total', body)
        self.assertIn(order.order_line[:1].product_id.display_name, body)
        self.assertIn('Track your order', body)
        Mail._mart369_notify(order, 'cancelled')
        self.assertNotIn('Track your order', self.bodies[-1])
        self.assertNotIn('>Packed<', self.bodies[-1])

    def test_background_queue_sends(self):
        """A queued step is sent by the cron, once."""
        order = self._place()
        Job = self.env['mart369.notify.job'].sudo()
        job = Job.create({'order_id': order.id, 'state': 'packed'})
        Job._mart369_run()
        self.assertTrue(job.done)
        self.assertEqual(len([s for s in self._subjects() if 'packed' in s]), 1)
        Job._mart369_run()
        self.assertEqual(len([s for s in self._subjects() if 'packed' in s]), 1)

    def test_code_mail_look(self):
        from odoo.addons.mart369_email_notify.models.mail_layout import code_mail
        body = code_mail('482915')
        self.assertIn('482915', body)
        self.assertIn('Your sign-in code', body)
        # No logo address: the text badge, never a broken picture.
        self.assertNotIn('<img', body)
        body = code_mail('482915', logo_url='https://images.example.test/logo.png')
        self.assertIn('https://images.example.test/logo.png', body)

    def test_logo_comes_from_the_saved_public_address(self):
        import base64, hashlib
        Mail = self.env['mart369.mail']
        config = self.env['mart369.config'].sudo()._get()
        png = ('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==')
        config.shop_logo = png
        Param = self.env['ir.config_parameter'].sudo()
        Param.set_param('mart369_email_notify.logo_url', 'https://images.example.test/logo.png')
        Param.set_param('mart369_email_notify.logo_sum',
                        hashlib.sha1(base64.b64decode(config.shop_logo)).hexdigest())
        self.assertEqual(Mail._mart369_mail_logo_url(), 'https://images.example.test/logo.png')

    def test_settings_group_and_save(self):
        Config = self.env['mart369.config']
        mail = Config._mart369_admin_settings_groups()['email']
        self.assertIn('placed', mail['texts'])
        self.assertIn('placed', mail['subjects'])
        Config._mart369_admin_save_group('email', {
            'invoice': False,
            'on': {'packed': False},
            'subjects': {'out': 'On the way: %(ref)s'},
            'texts': {'out': 'Nearly there. %(link)s'},
        })
        self.assertFalse(self.config.mart369_mail_send_invoice)
        self.assertFalse(self.config.mart369_mail_on_packed)
        self.assertEqual(self.config._mart369_mail_subject('out'), 'On the way: %(ref)s')
        self.assertEqual(self.config._mart369_mail_text('out'), 'Nearly there. %(link)s')

    def test_broken_placeholder_is_refused(self):
        with self.assertRaises(UserError):
            self.env['mart369.config']._mart369_admin_save_group(
                'email', {'subjects': {'placed': 'Order %(nope)s'}})
