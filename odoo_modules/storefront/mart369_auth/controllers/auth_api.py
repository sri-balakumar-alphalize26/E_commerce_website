"""Sign up, sign in, sign out for the 369 Mart storefront.

Like home_api.py these are type='http' routes answering bare JSON. They are
POSTed to by the storefront's own server (app/api/auth/*), never straight
from a browser, so there is no cors='*' here: Odoo's session cookie stays
between the two servers.

Passwords are never handled by this module beyond passing them to Odoo:
auth_signup creates the user, res.users checks the password, and Odoo's own
login cooldown slows a guesser down.
"""

import logging
import re

from odoo import http
from odoo.exceptions import AccessDenied
from odoo.http import request
from odoo.addons.auth_signup.models.res_partner import SignupError
from odoo.addons.mart369_auth.models.res_users import AMBIGUOUS, mart369_password_problem

_logger = logging.getLogger(__name__)

_EMAIL = re.compile(r'^[^\s@]+@[^\s@]+\.[^\s@]{2,}$')

_POST = {'type': 'http', 'auth': 'public', 'methods': ['POST'], 'csrf': False, 'sitemap': False}
_GET = {'type': 'http', 'auth': 'public', 'methods': ['GET'], 'csrf': False, 'sitemap': False}

WRONG = 'Email or password is incorrect.'
WRONG_PHONE = 'Wrong number or password.'
NO_PASSWORD = "This account has no password. We'll send you a code instead."



class Mart369AuthApi(http.Controller):

    # --------------------------------------------------------------- helpers

    def _json(self, payload, status=200):
        return request.make_json_response(payload, status=status)

    def _body(self):
        try:
            data = request.get_json_data()
        except Exception:
            data = None
        return data if isinstance(data, dict) else {}

    def _fail(self, error, field=None, status=400, **extra):
        payload = dict(extra, ok=False, error=error)
        if field:
            payload['field'] = field
        return self._json(payload, status=status)

    def _sign_in(self, login, password):
        """Open the Odoo session. Raises AccessDenied on a bad password."""
        request.session.authenticate(request.env, {
            'type': 'password', 'login': login, 'password': password,
        })
        return request.env.user

    # ---------------------------------------------------------------- routes

    @http.route('/369mart/auth/signup', **_POST)
    def signup(self, **kwargs):
        """Create a customer account, then sign it in.

        Body: {name, email, password, phone?, code?}
        Ok:   {ok: true, name, email}
        Fail: {ok: false, error, field}  field is name | email | password

        `code` is a referral code, from an invite link or typed in by hand. It
        is optional and never a reason to refuse an account - see below.
        """
        body = self._body()
        name = (body.get('name') or '').strip()
        email = (body.get('email') or '').strip().lower()
        password = body.get('password') or ''

        if len(name) < 2:
            return self._fail('Enter your name as it should appear on deliveries.', 'name')
        if not _EMAIL.match(email):
            return self._fail('Enter a valid email address.', 'email')
        problem = mart369_password_problem(password, email, name, body.get('phone'))
        if problem:
            return self._fail(problem, 'password')
        # A mobile is optional at signup, but a wrong one is never accepted.
        ok, phone = request.env['res.partner']._mart369_check_mobile(
            body.get('phone'), required=False)
        if not ok:
            return self._fail(phone, 'phone')

        Users = request.env['res.users'].sudo()
        if Users.with_context(active_test=False).search_count([('login', '=ilike', email)]):
            return self._fail('An account already uses this email. Sign in instead.', 'email', status=409)

        try:
            Users.signup({'name': name, 'login': email, 'email': email, 'password': password})
        except (SignupError, ValueError) as exc:
            return self._fail(str(exc) or 'Could not create the account.', 'email')

        user = self._sign_in(email, password)
        if phone:
            user.partner_id.sudo().phone = phone
        self._mart369_credit_referral(user, body.get('code'))
        return self._json(user._mart369_profile(), status=201)

    def _mart369_credit_referral(self, user, code):
        """Mark the inviter's row joined, if this signup carried a code.

        Never allowed to fail the signup. The account is already made and the
        customer is already signed in by the time this runs; refusing them an
        account because they mistyped a friend's code - or because the referral
        module is not installed - would be losing a customer to protect a
        reward. So it is guarded and logged, the same way `sale_order.py`
        guards the reward on a placed order.
        """
        code = (code or '').strip()
        if not code or 'mart369.referral' not in request.env:
            return False
        try:
            row = request.env['mart369.referral']._mart369_on_signup(
                user.partner_id, code)
        except Exception:  # noqa: BLE001
            _logger.exception(
                'mart369: crediting referral code %s on signup failed', code)
            return False
        if row:
            _logger.info('mart369: signup credited referral %s', row.id)
        return bool(row)

    @http.route('/369mart/auth/login', **_POST)
    def login(self, **kwargs):
        """Body: {login, password}. login is the email or the full name.

        Or {phone, country, password}: a proven mobile number in place of
        the login. Unknown number, unproven number, no password on the
        account or a wrong password all get the same answer.
        """
        body = self._body()
        password = body.get('password') or ''
        if body.get('phone'):
            return self._login_by_phone(body, password)
        login = request.env['res.users']._mart369_resolve_login(body.get('login'))
        if login is None or not password:
            return self._fail(WRONG, status=400)
        if login is AMBIGUOUS:
            return self._fail('Several accounts use this name. Sign in with your email.', 'email', status=409)
        owner = request.env['res.users'].sudo().search([('login', '=', login), ('share', '=', True)], limit=1)
        if owner and not owner._mart369_has_password():
            # No password on this account: the page sends a code instead.
            return self._fail(NO_PASSWORD, 'password', status=401, noPassword=True)
        try:
            user = self._sign_in(login, password)
        except AccessDenied:
            return self._fail(WRONG, status=401)
        if user._mart369_is_staff():
            self._staff_signed_in(user, 'email and password')
        return self._json(user._mart369_profile())

    def _login_by_phone(self, body, password):
        Partner = request.env['res.partner'].sudo()
        ok, phone = Partner._mart369_check_mobile(body.get('phone'), region=body.get('country'))
        if not ok:
            return self._fail(phone, 'phone', status=400)
        partner, user = Partner._mart369_phone_owner(phone)
        if not user or not partner.mart369_phone_verified or not password:
            return self._fail(WRONG_PHONE, status=401)
        if not user._mart369_has_password():
            # No password on this account: the page sends a code instead.
            return self._fail(NO_PASSWORD, 'password', status=401, noPassword=True)
        try:
            user = self._sign_in(user.login, password)
        except AccessDenied:
            return self._fail(WRONG_PHONE, status=401)
        if user._mart369_is_staff():
            self._staff_signed_in(user, 'mobile number and password')
        return self._json(user._mart369_profile())

    @staticmethod
    def _staff_signed_in(user, how):
        """Tell the shop a staff member signed in (the Owner hears it on
        WhatsApp through the bridge). Never stops the sign-in itself."""
        headers = request.httprequest.headers
        ip = (headers.get('X-Forwarded-For', '').split(',')[0].strip()
              or request.httprequest.remote_addr or '')
        try:
            user.sudo()._mart369_on_staff_sign_in(how, ip, headers.get('X-Mart-Device', ''))
        except Exception:  # noqa: BLE001
            _logger.exception('mart369: staff sign-in alert for %s failed', user.login)

    @http.route('/369mart/auth/logout', **_POST)
    def logout(self, **kwargs):
        request.session.logout(keep_db=True)
        return self._json({'ok': True})

    @http.route('/369mart/auth/me', **_GET)
    def me(self, **kwargs):
        user = request.env.user
        if not request.session.uid or user._is_public():
            return self._json({'ok': False}, status=401)
        return self._json(user._mart369_profile())

    @http.route('/369mart/auth/forgot', **_POST)
    def forgot(self, **kwargs):
        """Always answers ok, so the response never says whether an email
        has an account. Needs an outgoing mail server in Odoo to actually
        send anything."""
        email = (self._body().get('email') or '').strip()
        if email:
            try:
                request.env['res.users'].sudo().reset_password(email)
            except Exception:
                pass
        return self._json({'ok': True})
