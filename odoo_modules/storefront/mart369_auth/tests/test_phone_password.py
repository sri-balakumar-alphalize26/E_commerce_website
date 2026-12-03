"""A proven mobile number signs in with the account's password too."""

import json

from odoo.tests import tagged
from odoo.tests.common import HttpCase

HEADERS = {'Content-Type': 'application/json'}
NUM = '+919700990033'
WRONG = 'Wrong number or password.'


@tagged('post_install', '-at_install')
class TestPhonePassword(HttpCase):

    def _post(self, payload):
        return self.url_open('/369mart/auth/login', data=json.dumps(payload),
                             headers=HEADERS)

    def _account(self, verified=True, email='pw.phone@369mart.test'):
        user = self.env['res.users'].sudo().create({
            'name': 'Phone Password', 'login': email, 'email': email,
            'password': 'phone-pass-369',
            'group_ids': [(6, 0, [self.env.ref('base.group_portal').id])],
        })
        user.partner_id.sudo().with_context(mart369_phone_proven=True).write({
            'phone': NUM, 'mart369_phone_verified': verified})
        return user

    def test_right_password_signs_in(self):
        user = self._account()
        res = self._post({'phone': NUM, 'password': 'phone-pass-369'})
        self.assertEqual(res.status_code, 200, res.text)
        self.assertTrue(res.json().get('ok'))
        self.assertEqual(res.json().get('name'), user.name)

    def test_wrong_password_same_answer(self):
        self._account()
        res = self._post({'phone': NUM, 'password': 'nope-nope'})
        self.assertEqual(res.status_code, 401)
        self.assertEqual(res.json()['error'], WRONG)

    def test_unknown_number_same_answer(self):
        res = self._post({'phone': '+919700990044', 'password': 'whatever-1'})
        self.assertEqual(res.status_code, 401)
        self.assertEqual(res.json()['error'], WRONG)

    def test_unproven_number_refused(self):
        self._account(verified=False)
        res = self._post({'phone': NUM, 'password': 'phone-pass-369'})
        self.assertEqual(res.status_code, 401)
        self.assertEqual(res.json()['error'], WRONG)


@tagged('post_install', '-at_install')
class TestPasswordRules(HttpCase):
    """Rules for a password a customer sets; old passwords still sign in."""

    def _post(self, path, payload):
        return self.url_open(path, data=json.dumps(payload), headers=HEADERS)

    def test_rules_in_plain_words(self):
        from odoo.addons.mart369_auth.models.res_users import mart369_password_problem as check
        self.assertIn('8 characters', check('ab1'))
        self.assertIn('64 characters', check('x' * 30 + 'y' * 40))
        for easy in ('123456789', 'password1', 'qwerty123', 'aaaaaaaa', 'abcdefgh',
                     '12341234', 'My369Mart!', 'iloveyou'):
            self.assertIn('easy to guess', check(easy), easy)
        self.assertIn('e-mail, name', check('maria2024!x', 'maria2024@x.com'))
        self.assertIn('e-mail, name', check('alexander rules', 'a@x.com', 'Alexander King'))
        self.assertIn('e-mail, name', check('pw9700990033', 'a@x.com', '+919700990033'))
        # No forced mix: a long plain phrase is fine, spaces too.
        self.assertIsNone(check('green apple river', 'maria@x.com', 'Maria Lopez', '+919700990033'))
        self.assertIsNone(check('correcthorsebattery'))

    def test_signup_refuses_a_weak_password(self):
        for weak in ('short1', 'password123', '1234567890', 'lisa2024@example.com', 'lisa2024rocks'):
            res = self._post('/369mart/auth/signup', {
                'name': 'Lisa', 'email': 'lisa2024@example.com', 'password': weak})
            self.assertEqual(res.status_code, 400, weak)
            self.assertEqual(res.json()['field'], 'password', weak)

    def test_old_weak_password_still_signs_in(self):
        self.env['res.users'].sudo().create({
            'name': 'Old Weak', 'login': 'old.weak@369mart.test',
            'email': 'old.weak@369mart.test', 'password': 'oldpass',
            'group_ids': [(6, 0, [self.env.ref('base.group_portal').id])],
        })
        res = self._post('/369mart/auth/login', {
            'login': 'old.weak@369mart.test', 'password': 'oldpass'})
        self.assertEqual(res.status_code, 200, res.text)
        self.assertTrue(res.json().get('ok'))
