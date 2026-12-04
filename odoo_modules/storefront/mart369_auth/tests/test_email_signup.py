"""Sign up with an e-mail, add a number or an e-mail later - and fold a
brand-new, empty account into the one that already owns that number or
e-mail, only after the code."""

import json
from unittest.mock import patch

from odoo.tests import tagged
from odoo.tests.common import HttpCase

HEADERS = {'Content-Type': 'application/json'}
MAIL = 'new.signup@369mart.test'
OLD_MAIL = 'old.owner@369mart.test'
PHONE = '+919700990033'
PHONE2 = '+919700990044'


@tagged('post_install', '-at_install')
class TestEmailSignup(HttpCase):

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.env['ir.config_parameter'].sudo().set_param(
            'auth_signup.invitation_scope', 'b2c')
        cls.mails = []      # (email, code)
        cls.texts = []      # (phone, code)
        Partner = cls.env.registry['res.partner']
        for name, box in (('_mart369_send_email_code', cls.mails),
                          ('_mart369_send_login_code', cls.texts)):
            def send(self, to, code, box=box):
                box.append((to, code))
                return 'sent'
            patcher = patch.object(Partner, name, send)
            patcher.start()
            cls.addClassCleanup(patcher.stop)

    def setUp(self):
        super().setUp()
        self.mails.clear()
        self.texts.clear()

    def _post(self, path, payload):
        return self.url_open(path, data=json.dumps(payload), headers=HEADERS)

    def _old(self, phone=PHONE, email=OLD_MAIL):
        user = self.env['res.users'].sudo().create({
            'name': 'Old Owner', 'login': phone, 'email': email,
            'group_ids': [(6, 0, [self.env.ref('base.group_portal').id])],
        })
        user.partner_id.sudo()._mart369_prove_phone(phone)
        return user

    def _signup(self, email=MAIL, name='New Person'):
        r = self._post('/369mart/auth/email/start',
                       {'email': email, 'purpose': 'signup', 'name': name})
        self.assertEqual(r.status_code, 200, r.text)
        r = self._post('/369mart/auth/email/verify', {
            'email': email, 'purpose': 'signup', 'name': name,
            'code': self.mails[-1][1]})
        self.assertEqual(r.status_code, 201, r.text)
        return r.json()

    def _user(self, login):
        return self.env['res.users'].sudo().with_context(active_test=False).search(
            [('login', '=', login)])

    # ---------------------------------------------------------- sign-up

    def test_signup_makes_a_portal_account_signed_in(self):
        body = self._signup()
        self.assertTrue(body['created'])
        self.assertTrue(body['needPhone'])
        self.assertTrue(body['emailVerified'])
        user = self._user(MAIL)
        self.assertTrue(user.share)
        self.assertEqual(user.partner_id.email, MAIL)
        self.assertTrue(user.partner_id.mart369_signup_by_email)
        me = self.url_open('/369mart/auth/me').json()
        self.assertEqual(me['email'], MAIL)

    def test_signup_refuses_a_taken_email(self):
        self._old()
        r = self._post('/369mart/auth/email/start',
                       {'email': OLD_MAIL.upper(), 'purpose': 'signup', 'name': 'Someone'})
        self.assertEqual(r.status_code, 409)
        self.assertEqual(r.json()['error'],
                         'This e-mail already has an account. Sign in instead.')
        self.assertFalse(self.mails)

    def test_signup_needs_the_right_code_and_a_name(self):
        r = self._post('/369mart/auth/email/start',
                       {'email': MAIL, 'purpose': 'signup', 'name': 'x'})
        self.assertEqual(r.json()['field'], 'name')
        self._post('/369mart/auth/email/start',
                   {'email': MAIL, 'purpose': 'signup', 'name': 'New Person'})
        r = self._post('/369mart/auth/email/verify', {
            'email': MAIL, 'purpose': 'signup', 'name': 'New Person', 'code': '000000'
            if self.mails[-1][1] != '000000' else '111111'})
        self.assertFalse(r.json()['ok'])
        self.assertFalse(self._user(MAIL))

    def test_signin_unknown_email_offers_signup(self):
        r = self._post('/369mart/auth/email/start', {'email': 'nobody@369mart.test'})
        self.assertEqual(r.status_code, 404)
        self.assertTrue(r.json().get('signup'))
        self.assertFalse(self.mails)

    def test_signed_up_account_adds_a_number(self):
        self._signup()
        self._post('/369mart/auth/phone/add-start', {'phone': PHONE2})
        r = self._post('/369mart/auth/phone/add-verify',
                       {'phone': PHONE2, 'code': self.texts[-1][1]})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertFalse(r.json()['needPhone'])
        self.assertEqual(self._user(MAIL).partner_id.phone, PHONE2)

    # -------------------------------------------- merge by the number

    def test_empty_new_account_merges_into_the_number_owner(self):
        old = self._old()
        self._signup()
        new = self._user(MAIL)
        r = self._post('/369mart/auth/phone/add-start', {'phone': PHONE})
        self.assertEqual(r.status_code, 200, r.text)
        code = self.texts[-1][1]
        r = self._post('/369mart/auth/phone/add-verify', {'phone': PHONE, 'code': code})
        body = r.json()
        self.assertFalse(body['ok'])
        self.assertTrue(body['mergeOffer'])
        self.assertIn(MAIL, body['text'])
        self.assertTrue(new.active, 'nothing merged without saying yes')
        r = self._post('/369mart/auth/phone/add-verify',
                       {'phone': PHONE, 'code': code, 'merge': True})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertTrue(r.json()['merged'])
        self.assertFalse(new.active)
        self.assertFalse(new.partner_id.active)
        self.assertEqual(old.partner_id.email, MAIL)
        me = self.url_open('/369mart/auth/me').json()
        self.assertEqual(me['partner_id'], old.partner_id.id)

    def test_merge_needs_the_right_code(self):
        self._old()
        self._signup()
        self._post('/369mart/auth/phone/add-start', {'phone': PHONE})
        wrong = '000000' if self.texts[-1][1] != '000000' else '111111'
        r = self._post('/369mart/auth/phone/add-verify',
                       {'phone': PHONE, 'code': wrong, 'merge': True})
        self.assertFalse(r.json()['ok'])
        self.assertTrue(self._user(MAIL).active)

    def test_no_merge_when_the_new_account_has_orders(self):
        self._old()
        self._signup()
        new = self._user(MAIL)
        self.env['sale.order'].sudo().create({'partner_id': new.partner_id.id})
        r = self._post('/369mart/auth/phone/add-start', {'phone': PHONE})
        self.assertEqual(r.status_code, 409)
        self.assertEqual(r.json()['error'], 'This number is already on another '
                         'account. Sign in with it to add this e-mail there.')
        r = self._post('/369mart/auth/phone/add-verify',
                       {'phone': PHONE, 'code': '123456', 'merge': True})
        self.assertEqual(r.status_code, 409)
        self.assertTrue(new.active)

    def test_email_signs_in_to_the_old_account_after_merge(self):
        old = self._old()
        self._signup()
        self._post('/369mart/auth/phone/add-start', {'phone': PHONE})
        code = self.texts[-1][1]
        self._post('/369mart/auth/phone/add-verify',
                   {'phone': PHONE, 'code': code, 'merge': True})
        self.url_open('/web/session/logout')
        self.mails.clear()
        r = self._post('/369mart/auth/email/start', {'email': MAIL})
        self.assertEqual(self.mails[-1][0], MAIL)
        r = self._post('/369mart/auth/email/verify',
                       {'email': MAIL, 'code': self.mails[-1][1]})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(r.json()['partner_id'], old.partner_id.id)

    # ------------------------------------- a mobile account adds an e-mail

    def _phone_signup(self, phone=PHONE2, name='Phone Person'):
        self._post('/369mart/auth/phone/start',
                   {'phone': phone, 'purpose': 'signup', 'name': name})
        r = self._post('/369mart/auth/phone/verify', {
            'phone': phone, 'purpose': 'signup', 'name': name,
            'code': self.texts[-1][1]})
        self.assertEqual(r.status_code, 201, r.text)
        return self._user(phone)

    def test_mobile_account_adds_an_email_that_then_signs_in(self):
        user = self._phone_signup()
        r = self._post('/369mart/auth/email/add-start', {'email': MAIL})
        self.assertEqual(r.status_code, 200, r.text)
        r = self._post('/369mart/auth/email/add-verify',
                       {'email': MAIL, 'code': self.mails[-1][1]})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertTrue(r.json()['emailVerified'])
        self.assertEqual(user.partner_id.email, MAIL)
        self.url_open('/web/session/logout')
        self._post('/369mart/auth/email/start', {'email': MAIL})
        r = self._post('/369mart/auth/email/verify',
                       {'email': MAIL, 'code': self.mails[-1][1]})
        self.assertEqual(r.json()['partner_id'], user.partner_id.id)

    def test_email_on_another_account_refused_when_not_empty(self):
        self._old(phone=PHONE, email=OLD_MAIL)
        user = self._phone_signup()
        self.env['sale.order'].sudo().create({'partner_id': user.partner_id.id})
        r = self._post('/369mart/auth/email/add-start', {'email': OLD_MAIL})
        self.assertEqual(r.status_code, 409)
        self.assertEqual(r.json()['error'],
                         'This e-mail is already on another account. Sign in with it instead.')

    def test_empty_mobile_account_merges_into_the_email_owner(self):
        old = self.env['res.users'].sudo().create({
            'name': 'Mail Owner', 'login': OLD_MAIL, 'email': OLD_MAIL,
            'group_ids': [(6, 0, [self.env.ref('base.group_portal').id])]})
        new = self._phone_signup()
        self._post('/369mart/auth/email/add-start', {'email': OLD_MAIL})
        code = self.mails[-1][1]
        r = self._post('/369mart/auth/email/add-verify', {'email': OLD_MAIL, 'code': code})
        self.assertTrue(r.json()['mergeOffer'])
        r = self._post('/369mart/auth/email/add-verify',
                       {'email': OLD_MAIL, 'code': code, 'merge': True})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertFalse(new.active)
        self.assertEqual(old.partner_id.phone, PHONE2)
        self.assertTrue(old.partner_id.mart369_phone_verified)

    # ------------------------------------- passwords (4 Dec 2026)

    def _merge_by_number(self, new_password=None, old_password=None):
        """The number's (old) account kept, a new e-mail account folded in."""
        old = self._old()
        if old_password:
            old.sudo().write({'password': old_password})
        self._signup()
        new = self._user(MAIL)
        if new_password:
            # Through the page's own route, which keeps this browser signed in.
            r = self._post('/369mart/auth/password/set', {'password': new_password})
            self.assertEqual(r.status_code, 200, r.text)
        self._post('/369mart/auth/phone/add-start', {'phone': PHONE})
        code = self.texts[-1][1]
        self._post('/369mart/auth/phone/add-verify', {'phone': PHONE, 'code': code})
        r = self._post('/369mart/auth/phone/add-verify',
                       {'phone': PHONE, 'code': code, 'merge': True})
        self.assertEqual(r.status_code, 200, r.text)
        return old, new, r.json()

    def test_has_password_says_only_yes_or_no(self):
        old = self._old()
        r = self._post('/369mart/auth/has-password', {'phone': PHONE})
        self.assertEqual(r.json(), {'ok': True, 'password': False})
        old.sudo().write({'password': 'green apple river'})
        r = self._post('/369mart/auth/has-password', {'phone': PHONE})
        self.assertTrue(r.json()['password'])
        r = self._post('/369mart/auth/has-password', {'email': OLD_MAIL})
        self.assertTrue(r.json()['password'])
        r = self._post('/369mart/auth/has-password', {'email': 'nobody@369mart.test'})
        self.assertFalse(r.json()['password'])

    def test_password_sign_in_without_a_password_says_use_a_code(self):
        self._old()
        r = self._post('/369mart/auth/login', {'phone': PHONE, 'password': 'whatever-1'})
        self.assertEqual(r.status_code, 401)
        self.assertTrue(r.json().get('noPassword'))

    def test_set_a_password_after_signup_then_change_it(self):
        body = self._signup()
        self.assertFalse(body['hasPassword'])
        r = self._post('/369mart/auth/password/set', {'password': 'short'})
        self.assertEqual(r.json()['field'], 'password')
        r = self._post('/369mart/auth/password/set', {'password': 'green apple river'})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertTrue(r.json()['hasPassword'])
        # Changing it asks for the current one.
        r = self._post('/369mart/auth/password/set', {'password': 'blue ocean morning'})
        self.assertEqual(r.json()['field'], 'current')
        r = self._post('/369mart/auth/password/set',
                       {'password': 'blue ocean morning', 'current': 'green apple river'})
        self.assertEqual(r.status_code, 200, r.text)
        self.url_open('/web/session/logout')
        r = self._post('/369mart/auth/login', {'login': MAIL, 'password': 'blue ocean morning'})
        self.assertEqual(r.status_code, 200, r.text)

    def test_join_with_no_passwords_asks_nothing(self):
        __, __, body = self._merge_by_number()
        self.assertFalse(body.get('password'))

    def test_join_keeps_the_kept_accounts_password_without_asking(self):
        __, __, body = self._merge_by_number(old_password='green apple river')
        self.assertFalse(body.get('password'))

    def test_join_carries_the_closed_accounts_password_once_typed(self):
        old, __, body = self._merge_by_number(new_password='blue ocean morning')
        self.assertEqual(body['password'], {'ask': 'carry', 'closed': 'email'})
        r = self._post('/369mart/auth/password/carry', {'password': 'wrong one'})
        self.assertEqual(r.json()['field'], 'password')
        r = self._post('/369mart/auth/password/carry', {'password': 'blue ocean morning'})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertTrue(old._mart369_has_password())
        self.url_open('/web/session/logout')
        r = self._post('/369mart/auth/login', {'phone': PHONE, 'password': 'blue ocean morning'})
        self.assertEqual(r.status_code, 200, r.text)

    def test_join_with_two_passwords_asks_which_to_keep(self):
        __, __, body = self._merge_by_number(old_password='green apple river',
                                             new_password='blue ocean morning')
        self.assertEqual(body['password'], {'ask': 'keep', 'closed': 'email'})
        # Continue on the number's (already kept): the number's password works.
        self.url_open('/web/session/logout')
        r = self._post('/369mart/auth/login', {'phone': PHONE, 'password': 'green apple river'})
        self.assertEqual(r.status_code, 200, r.text)

    def test_carry_over_closes_after_a_new_password_is_set(self):
        __, __, body = self._merge_by_number(new_password='blue ocean morning')
        self.assertEqual(body['password']['ask'], 'carry')
        r = self._post('/369mart/auth/password/set', {'password': 'quiet forest lamp'})
        self.assertEqual(r.status_code, 200, r.text)
        r = self._post('/369mart/auth/password/carry', {'password': 'blue ocean morning'})
        self.assertFalse(r.json()['ok'])
