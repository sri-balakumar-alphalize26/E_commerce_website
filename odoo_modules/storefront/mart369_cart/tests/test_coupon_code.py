"""A coupon code typed into the "Enter coupon code" box.

A code from a flyer is not always in the list the cart shows, so the cart
sends it as typed. The shop must then apply exactly the rules it applies to a
code picked from the list, and say in plain words why a code did not work.
"""

from datetime import timedelta

from odoo import fields
from odoo.tests import tagged
from odoo.tests.common import TransactionCase


@tagged('post_install', '-at_install')
class TestCouponCode(TransactionCase):

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.env['stock.warehouse'].search([]).write({'mart369_own_fees': False,
                                                     'mart369_quick': False})
        Template = cls.env['product.template']
        cls.apple = Template.create({
            'name': 'Zz Code Apple', 'list_price': 100.0, 'is_published': True})
        Coupon = cls.env['mart369.coupon'].sudo()
        today = fields.Date.context_today(Coupon)
        cls.flyer = Coupon.create({
            'code': 'ZzFlyer30', 'title': 'Flyer', 'kind': 'flat', 'value': 30})
        cls.old = Coupon.create({
            'code': 'ZZOLD10', 'title': 'Old', 'kind': 'flat', 'value': 10,
            'ends_on': today - timedelta(days=1)})
        cls.express_only = Coupon.create({
            'code': 'ZZEXPRESS', 'title': 'Express', 'kind': 'flat', 'value': 10,
            'group': 'all'})

    def _bill(self, code, qty=2):
        return self.env['mart369.cart'].sudo()._mart369_bill(
            {str(self.apple.id): qty}, coupon=code)

    def test_a_typed_valid_code_applies_like_one_from_the_list(self):
        typed = self._bill(' zzflyer30 ')     # spaces and small letters, as typed
        picked = self._bill('ZZFLYER30')
        self.assertEqual(typed['couponReason'], 'ok')
        self.assertTrue(typed['couponValid'])
        self.assertEqual(typed['couponOff'], 30.0)
        self.assertEqual(typed['couponCode'], 'ZZFLYER30')
        self.assertEqual(typed['total'], picked['total'])

    def test_a_wrong_code_is_not_valid(self):
        bill = self._bill('NOSUCHCODE')
        self.assertEqual(bill['couponReason'], 'unknown')
        self.assertFalse(bill['couponValid'])
        self.assertEqual(bill['couponOff'], 0.0)

    def test_an_expired_code_says_so(self):
        bill = self._bill('ZZOLD10')
        self.assertEqual(bill['couponReason'], 'expired')
        self.assertFalse(bill['couponValid'])

    def test_a_code_for_other_items_says_so(self):
        # The code is for the other storefront than the one the apple ships in.
        mode = self._bill('')['modes'][str(self.apple.id)]
        self.express_only.group = 'quick' if mode == 'all' else 'all'
        bill = self._bill('ZZEXPRESS')
        self.assertEqual(bill['couponReason'], 'items')
        self.assertFalse(bill['couponValid'])

    def test_no_code_sends_no_reason(self):
        self.assertEqual(self._bill('')['couponReason'], '')
