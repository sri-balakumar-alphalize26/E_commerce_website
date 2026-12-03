"""A customer account needs a proven mobile before it can place an order."""

import json

from odoo.tests import tagged

from .common import Mart369OrderHttpCase


@tagged('post_install', '-at_install')
class TestMart369PlaceNeedsPhone(Mart369OrderHttpCase):

    def _portal(self, login, verified):
        user = self.env['res.users'].sudo().create({
            'name': 'Portal Buyer', 'login': login, 'password': login,
            'email': login,
            'group_ids': [(6, 0, [self.env.ref('base.group_portal').id])],
        })
        if 'mart369_phone_verified' in user.partner_id._fields:
            user.partner_id.sudo().with_context(mart369_phone_proven=True).write({
                'phone': '+919700990055', 'mart369_phone_verified': verified})
        return user

    def _post_order(self):
        return self.url_open('/369mart/orders', data=json.dumps({'ref': '369M-NEEDPH'}),
                             headers={'Content-Type': 'application/json'})

    def test_customer_without_a_proven_mobile_is_asked_for_it(self):
        user = self._portal('no.phone@369mart.test', False)
        if 'mart369_phone_verified' not in user.partner_id._fields:
            self.skipTest('mart369_auth is not installed')
        self.authenticate(user.login, user.login)
        r = self._post_order()
        self.assertEqual(r.status_code, 403)
        self.assertTrue(r.json()['needPhone'])
        self.assertFalse(self.env['sale.order'].sudo().search(
            [('mart369_ref', '=', '369M-NEEDPH')]))

    def test_customer_with_a_proven_mobile_passes_the_gate(self):
        user = self._portal('has.phone@369mart.test', True)
        self.authenticate(user.login, user.login)
        r = self._post_order()
        self.assertNotEqual(r.status_code, 403)
        self.assertFalse(r.json().get('needPhone'))
