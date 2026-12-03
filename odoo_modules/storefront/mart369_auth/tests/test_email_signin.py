"""A customer's e-mail gets a sign-in code; an e-mail with no account is offered sign-up."""

import json
from datetime import timedelta
from unittest.mock import patch

from odoo import fields
from odoo.tests import tagged
from odoo.tests.common import HttpCase

HEADERS = {'Content-Type': 'application/json'}
EMAIL = 'email.signin@369mart.test'


@tagged('post_install', '-at_install')
class TestEmailSignin(HttpCase):

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.codes = []          # (email, code) of every code "sent"
        cls.outcome = ['sent']

        def send(self, email, code):
            cls.codes.append((email, code))
            return cls.outcome[0]

        patcher = patch.object(cls.env.registry['res.partner'],
                               '_mart369_send_email_code', send)
        patcher.start()
        cls.addClassCleanup(patcher.stop)
        cls.user = cls.env['res.users'].sudo().create({
            'name': 'Email Customer', 'login': EMAIL, 'email': EMAIL,
            'password': 'email-customer-369',
            'group_ids': [(6, 0, [cls.env.ref('base.group_portal').id])],
        })

    def setUp(self):
        super().setUp()
        self.codes.clear()
        self.outcome[0] = 'sent'

    def _post(self, path, payload):
        return self.url_open(path, data=json.dumps(payload), headers=HEADERS)

    def _start(self, email=EMAIL):
        return self._post('/369mart/auth/email/start', {'email': email})

    def _verify(self, code, email=EMAIL):
        return self._post('/369mart/auth/email/verify', {'email': email, 'code': code})

    def test_known_email_gets_code_and_signs_in(self):
        res = self._start(EMAIL.upper())
        self.assertEqual(res.status_code, 200)
        self.assertTrue(res.json()['ok'])
        self.assertEqual(self.codes[-1][0], EMAIL)
        res = self._verify(self.codes[-1][1])
        self.assertEqual(res.status_code, 200, res.text)
        self.assertEqual(res.json().get('id', self.user.id), self.user.id)

    def test_unknown_email_is_offered_signup(self):
        res = self._start('nobody.here@369mart.test')
        self.assertEqual(res.status_code, 404)
        self.assertTrue(res.json().get('signup'))
        self.assertIn('sign up', res.json()['error'])
        self.assertFalse(self.codes)
        res = self._verify('123456', 'nobody.here@369mart.test')
        self.assertEqual(res.status_code, 400)
        self.assertFalse(res.json()['ok'])

    def test_send_off_says_so(self):
        self.outcome[0] = 'none'
        res = self._start()
        self.assertEqual(res.status_code, 503)
        self.assertFalse(res.json()['ok'])
        self.assertFalse(self.env['mart369.phone.code'].sudo().search(
            [('phone', '=', EMAIL), ('purpose', '=', 'email')]))

    def test_wrong_and_expired_code(self):
        self._start()
        code = self.codes[-1][1]
        wrong = '000000' if code != '000000' else '111111'
        self.assertEqual(self._verify(wrong).status_code, 400)
        record = self.env['mart369.phone.code'].sudo().search(
            [('phone', '=', EMAIL), ('purpose', '=', 'email')], limit=1)
        record.expires_at = fields.Datetime.now() - timedelta(minutes=1)
        res = self._verify(code)
        self.assertEqual(res.status_code, 400)
        self.assertTrue(res.json().get('expired'))

    def test_new_code_stops_old_one(self):
        self._start()
        old = self.codes[-1][1]
        self._start()
        new = self.codes[-1][1]
        if old != new:
            self.assertEqual(self._verify(old).status_code, 400)
        self.assertEqual(self._verify(new).status_code, 200)

    def test_hourly_limit(self):
        from odoo.addons.mart369_auth.models.phone_code import SENDS_PER_HOUR
        for __ in range(SENDS_PER_HOUR):
            self.assertEqual(self._start().status_code, 200)
        res = self._start()
        self.assertEqual(res.status_code, 429)
        self.assertTrue(res.json().get('retryInMinutes'))
