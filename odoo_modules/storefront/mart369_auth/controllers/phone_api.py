"""Sign in and sign up with a mobile number and a six-digit code.

The mobile number is a 369 Mart customer's identity: it is the only thing a
WhatsApp order and a website account share. So:

* **Sign in** asks only for the number. A number nobody has is told to sign
  up. A number with an account - or a customer who only ever ordered on
  WhatsApp (mart369_whatsapp_bridge finds those) - gets a code, and the right
  code signs them in with everything already there.
* **Sign up** asks a name and the number. A number that already has an
  account is sent to sign in; a WhatsApp-only customer gets their login
  attached to the record that already holds their orders.
* **Add a number** is for a signed-in account that has none proven yet -
  e-mail accounts. It may be skipped; placing an order asks for it. A
  number already proven on another account folds a brand-new, empty
  account into that one - only after the code, and only when asked.

A typed number proves nothing, so nothing here trusts one. The single
exception to "the code is enough": an account whose number was only ever
typed, never proven. The person holding the phone may not be the person who
made that account, so the account's password is asked once.

Same shape as auth_api.py: bare JSON, {ok, error, field} on failure, posted
by the storefront's own server or the app.
"""

import logging
import re
import time

from odoo import SUPERUSER_ID, _, http
from odoo.exceptions import AccessDenied
from odoo.http import request
from odoo.service import security
from odoo.addons.auth_signup.models.res_partner import SignupError
from odoo.addons.mart369_auth.models.res_users import mart369_password_problem

_logger = logging.getLogger(__name__)

_EMAIL = re.compile(r'^[^\s@]+@[^\s@]+\.[^\s@]{2,}$')
_POST = {'type': 'http', 'auth': 'public', 'methods': ['POST'], 'csrf': False, 'sitemap': False}
_GET = {'type': 'http', 'auth': 'public', 'methods': ['GET'], 'csrf': False, 'sitemap': False}
_USER_POST = dict(_POST, auth='user')

# What each send outcome tells the customer. Never a blank failure.
SENT = {
    'sent': "We sent a 6-digit code to your WhatsApp.",
    'queued': "Code sent. It may take a minute to arrive.",
}
NOT_SENT = {
    'offline': "Codes are delayed. Try again in a few minutes.",
    'none': "We can't send codes right now. Sign in with email, or try again later.",
}
CODE_WRONG = {
    'none': "Send a code first.",
    'expired': "That code has expired. Send a new one.",
    'tries': "Too many tries. Send a new code.",
    'wrong': "That code is not right.",
}
NO_ACCOUNT = "You don't have an account with this number. Please sign up."
NO_ACCOUNT_EMAIL = "You don't have an account with this e-mail. Please sign up."
HAS_ACCOUNT = "You already have an account with this number. Sign in instead."
TAKEN = "This number is already on another account. Sign in with it instead."
TAKEN_EMAIL = ("This number is already on another account. "
               "Sign in with it to add this e-mail there.")
MERGE_OFFER = ("This number already has a {shop} account with your orders and "
               "addresses. Add %s to it?")
EMAIL_TAKEN = "This e-mail already has an account. Sign in instead."
EMAIL_ON_OTHER = "This e-mail is already on another account. Sign in with it instead."
EMAIL_MERGE_OFFER = ("This e-mail already has a {shop} account with your orders "
                     "and addresses. Add your number to it?")
# How long after joining two accounts the closed account's password can
# still be carried over (/369mart/auth/password/carry).
CARRY_SECONDS = 10 * 60


def _shop_name(env):
    """The shop's name from Settings (mart369.config), '369 Mart' until set."""
    try:
        cfg = env.get('mart369.config')
        return ((cfg.sudo()._mart369_brand() or {}).get('name') or '369 Mart') if cfg is not None else '369 Mart'
    except Exception:
        return '369 Mart'


EMAIL_NOT_SENT = "We couldn't send the code. Try again in a few minutes."


class Mart369PhoneApi(http.Controller):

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

    def _ip(self):
        """The caller: the storefront server forwards the browser's address."""
        forwarded = request.httprequest.headers.get('X-Forwarded-For', '')
        return (forwarded.split(',')[0].strip()
                or request.httprequest.remote_addr or '')

    def _phone(self, body):
        """(e164, None) or (None, failure response)."""
        ok, phone = request.env['res.partner'].sudo()._mart369_check_mobile(
            body.get('phone'), region=body.get('country'))
        if not ok:
            return None, self._fail(phone, 'phone')
        return phone, None

    def _send(self, phone, purpose, user=None):
        """Issue and deliver a code. A response either way."""
        Code = request.env['mart369.phone.code'].sudo()
        ip = self._ip()
        wait = Code._mart369_wait_minutes(phone, ip)
        if wait:
            return self._fail(_("Too many codes. Try again in %s minutes.", wait),
                              'phone', status=429, retryInMinutes=wait)
        record, code = Code._mart369_issue(phone, purpose, user=user, ip=ip)
        if Code._mart369_test_code(phone):
            outcome = 'sent'    # a test number: its fixed code, nothing delivered
        else:
            try:
                outcome = request.env['res.partner'].sudo()._mart369_send_login_code(phone, code)
            except Exception:  # noqa: BLE001 - say so, never a blank 500
                _logger.exception('mart369: sending a sign-in code to %s failed', phone)
                outcome = 'offline'
        if outcome not in SENT:
            record.unlink()     # a code nobody received does not count
            return self._fail(NOT_SENT.get(outcome, NOT_SENT['none']), 'phone',
                              status=503, delivery=outcome)
        return self._json({'ok': True, 'phone': phone, 'delivery': outcome,
                           'message': SENT[outcome], 'resendIn': 60})

    def _code_failure(self, why):
        return self._fail(CODE_WRONG.get(why, CODE_WRONG['wrong']), 'code',
                          expired=why in ('expired', 'tries', 'none'))

    def _sign_in_with(self, record, user):
        token = record._mart369_token_for(user)
        request.session.authenticate(request.env, {
            'type': 'mart369_wa', 'login': user.login, 'token': token,
        })
        return request.env.user

    # ---------------------------------------------------------------- routes

    @http.route('/369mart/auth/phone-form', **_GET)
    def phone_form(self, **kwargs):
        """The country picker's data, before anyone is signed in."""
        return self._json(request.env['res.partner'].sudo()._mart369_phone_form(
            kwargs.get('country')))

    @http.route('/369mart/auth/phone/start', **_POST)
    def start(self, **kwargs):
        """Body: {phone, country, purpose: 'signin' | 'signup', name?}."""
        body = self._body()
        purpose = body.get('purpose') if body.get('purpose') in ('signin', 'signup') else 'signin'
        phone, failure = self._phone(body)
        if failure:
            return failure
        partner, user = request.env['res.partner'].sudo()._mart369_phone_owner(phone)
        if purpose == 'signin' and not partner:
            return self._fail(NO_ACCOUNT, 'phone', status=404, signup=True)
        if purpose == 'signup':
            if user:
                return self._fail(HAS_ACCOUNT, 'phone', status=409, signin=True)
            if not partner and len((body.get('name') or '').strip()) < 2:
                return self._fail(_('Enter your name as it should appear on deliveries.'), 'name')
        return self._send(phone, purpose)

    @http.route('/369mart/auth/phone/verify', **_POST)
    def verify(self, **kwargs):
        """Body: {phone, country, code, purpose, name?, email?, referral?, password?}.

        Ok: the profile, plus {created, joined: {orders, addresses}}.
        """
        body = self._body()
        purpose = body.get('purpose') if body.get('purpose') in ('signin', 'signup') else 'signin'
        phone, failure = self._phone(body)
        if failure:
            return failure
        env = request.env
        Code = env['mart369.phone.code'].sudo()
        partner, user = env['res.partner'].sudo()._mart369_phone_owner(phone)

        # An account whose number was only ever typed: the code proves the
        # phone, the password proves the account.
        needs_password = bool(user and not partner.mart369_phone_verified)
        record, why = Code._mart369_check(phone, purpose, body.get('code'),
                                          spend=not needs_password)
        if why:
            return self._code_failure(why)
        if needs_password:
            password = body.get('password') or ''
            if not password:
                return self._fail(
                    _('Enter your password once to confirm this is your account.'),
                    'password', needPassword=True)
            try:
                user.with_user(user).sudo()._check_credentials(
                    {'type': 'password', 'login': user.login, 'password': password},
                    {'interactive': True})
            except AccessDenied:
                record.attempts += 1
                return self._fail(_('That password is not right.'), 'password',
                                  needPassword=True)

        created = False
        if not user:
            if not partner and purpose == 'signin':
                return self._fail(NO_ACCOUNT, 'phone', status=404, signup=True)
            user, failure = self._create_login(phone, partner, body)
            if failure:
                return failure
            created = True

        joined = user.partner_id.sudo()._mart369_prove_phone(phone)
        user = self._sign_in_with(record, user)
        if created:
            self._credit_referral(user, body.get('referral') or body.get('code_ref'))
        profile = user._mart369_profile()
        profile.update(created=created, joined=joined)
        return self._json(profile, status=201 if created else 200)

    def _create_login(self, phone, partner, body):
        """A storefront login whose login is the mobile number - on the
        WhatsApp customer's own record when there is one, so every order and
        address is already theirs. (user, None) or (None, response)."""
        Users = request.env['res.users'].sudo()
        name = (body.get('name') or '').strip()
        if not partner and len(name) < 2:
            return None, self._fail(
                _('Enter your name as it should appear on deliveries.'), 'name')
        email = (body.get('email') or '').strip().lower()
        if email:
            if not _EMAIL.match(email):
                return None, self._fail(_('Enter a valid email address.'), 'email')
            if Users.with_context(active_test=False).search_count(
                    ['|', ('login', '=ilike', email), ('email', '=ilike', email)]):
                return None, self._fail(
                    _('An account already uses this email.'), 'email', status=409)
        if Users.with_context(active_test=False).search_count([('login', '=', phone)]):
            return None, self._fail(HAS_ACCOUNT, 'phone', status=409, signin=True)
        values = {'login': phone}
        if partner:
            values['partner_id'] = partner.id
            # The chat's name stays unless it is the stack's placeholder.
            if name and (not partner.name or partner.name.startswith('WhatsApp Customer')):
                partner.name = name
            values['name'] = partner.name
        else:
            values['name'] = name
        try:
            user = Users._create_user_from_template(values)
        except (SignupError, ValueError) as exc:
            return None, self._fail(str(exc) or _('Could not create the account.'), 'phone')
        if email:
            user.partner_id.email = email
        return user, None

    def _credit_referral(self, user, code):
        """The inviter's reward - never a reason to refuse an account."""
        code = (code or '').strip()
        if not code or 'mart369.referral' not in request.env:
            return False
        try:
            return bool(request.env['mart369.referral']._mart369_on_signup(
                user.partner_id, code))
        except Exception:  # noqa: BLE001
            _logger.exception('mart369: crediting referral code %s failed', code)
            return False

    # ------------------------------------------- a signed-in account's number

    def _is_empty_account(self, user):
        """A brand-new account with nothing in it yet: a customer, no order
        of any kind. Only such an account may be folded into another one."""
        if not user or not user.share:
            return False
        if 'sale.order' in request.env and request.env['sale.order'].sudo().search_count(
                [('partner_id', 'child_of', user.partner_id.commercial_partner_id.id)]):
            return False
        return True

    def _move_addresses(self, new, old):
        """The delivery addresses saved on `new` go to `old` before `new` is
        archived - an address added on the e-mail account is not lost. One
        `old` already has (same street, area, city, PIN) is left behind.
        Returns how many moved."""
        src = new.partner_id.sudo()
        dst = old.partner_id.sudo().commercial_partner_id
        key = lambda p: tuple((p[f] or '').strip().lower()
                              for f in ('street', 'street2', 'city', 'zip'))
        have = {key(p) for p in dst.child_ids if p.type in ('delivery', 'other')}
        moved = 0
        for addr in src.child_ids.filtered(lambda p: p.active and p.type in ('delivery', 'other')):
            if key(addr) in have:
                continue
            vals = {'parent_id': dst.id}
            if 'mart369_default' in addr._fields and addr.mart369_default:
                # The kept account's own default stays the default.
                vals['mart369_default'] = False
            addr.write(vals)
            have.add(key(addr))
            moved += 1
        return moved

    def _switch_to(self, record, old, new, number_kept=True):
        """Sign the browser in to `old` and archive the empty `new`.

        Passwords (4 Dec 2026): one account keeps at most one. Only `old`
        has one, or neither: nothing to ask. Otherwise the answer carries
        `password` and the customer is asked once - which password to keep
        when both have one (the number's is chosen already), or to type the
        closed account's password once to keep using it. `number_kept`
        says whether `old` is the mobile number's account."""
        self._mart369_moved = self._move_addresses(new, old)
        old_has, new_has = old._mart369_has_password(), new._mart369_has_password()
        self._mart369_pw_ask = None
        if new_has:
            closed = 'email' if number_kept else 'phone'
            self._mart369_pw_ask = {'ask': 'keep' if old_has else 'carry', 'closed': closed}
        user = self._sign_in_with(record, old)
        if self._mart369_pw_ask:
            # Which archived account's password may be carried over, for
            # /369mart/auth/password/carry on this (new) session only.
            request.session['mart369_pw_from'] = {'id': new.id, 'at': time.time()}
        # As the superuser: Odoo refuses to archive "the user you are signed
        # in as", and this request started as `new`. Its login and e-mail are
        # freed so they only ever find the old account again.
        gone = new.with_user(SUPERUSER_ID).sudo()
        gone.write({'login': '%s.merged-%s' % (gone.login, gone.id)})
        gone.partner_id.with_context(mart369_phone_proven=True).write({
            'email': False, 'phone': False, 'mart369_phone_verified': False,
            'mart369_email_verified': False})
        gone.write({'active': False})
        gone.partner_id.write({'active': False})
        return user

    @http.route('/369mart/auth/phone/add-start', **_USER_POST)
    def add_start(self, **kwargs):
        """Body: {phone, country}. For an account with no proven number.

        A number already proven on another account still gets a code when
        this account is brand-new and empty: add-verify then offers to fold
        it into that account."""
        body = self._body()
        phone, failure = self._phone(body)
        if failure:
            return failure
        me = request.env.user
        __, owner = request.env['res.partner'].sudo()._mart369_phone_owner(phone)
        if owner and owner != me and owner.partner_id.mart369_phone_verified \
                and not self._is_empty_account(me):
            return self._fail(TAKEN_EMAIL if me.email else TAKEN, 'phone',
                              status=409, signin=True)
        return self._send(phone, 'link', user=me)

    @http.route('/369mart/auth/phone/add-verify', **_USER_POST)
    def add_verify(self, **kwargs):
        """Body: {phone, country, code, merge?}. Ok: profile + {joined}.

        The number proven on another account, this one empty: without
        `merge` the code is checked but kept, and the answer is the offer
        ({mergeOffer, email, text}); with `merge` the right code moves this
        e-mail onto that account, archives this one and signs in there."""
        body = self._body()
        phone, failure = self._phone(body)
        if failure:
            return failure
        me = request.env.user
        __, owner = request.env['res.partner'].sudo()._mart369_phone_owner(phone)
        taken = bool(owner and owner != me and owner.partner_id.mart369_phone_verified)
        if taken and not self._is_empty_account(me):
            return self._fail(TAKEN_EMAIL if me.email else TAKEN, 'phone',
                              status=409, signin=True)
        merge = taken and body.get('merge') is True
        record, why = request.env['mart369.phone.code'].sudo()._mart369_check(
            phone, 'link', body.get('code'), user=me, spend=not taken or merge)
        if why:
            return self._code_failure(why)
        if taken and not merge:
            email = me.email or ''
            return self._json({'ok': False, 'mergeOffer': True, 'email': email,
                               'text': MERGE_OFFER.replace('{shop}', _shop_name(request.env))
                                       % (email or 'this account')})
        if merge:
            email = (me.email or '').strip().lower()
            if email:
                # The e-mail now signs in to the old account (login or e-mail).
                me.partner_id.sudo().write({'email': False})
                owner.partner_id.sudo().write({'email': email,
                                               'mart369_email_verified': True})
            user = self._switch_to(record, owner, me, number_kept=True)
            profile = user._mart369_profile()
            profile.update(merged=True, joined={
                'orders': 0, 'addresses': getattr(self, '_mart369_moved', 0)},
                password=self._mart369_pw_ask)
            return self._json(profile)
        joined = me.partner_id.sudo()._mart369_prove_phone(phone)
        profile = me._mart369_profile()
        profile['joined'] = joined
        return self._json(profile)

    # ------------------------------------------------------------ staff sign-in

    # The group every /369mart/admin/* route checks: the console's staff.
    STAFF_GROUP = 'website.group_website_designer'

    def _staff_by_phone(self, phone):
        """The active staff user whose own number this is, or nothing.

        Only internal users in the console's staff group: a customer's
        number never opens the console, and the customer sign-in above never
        looks at staff (`_mart369_phone_owner` reads `share=True` only).
        """
        users = request.env['res.users'].sudo().search([
            ('share', '=', False),
            '|', ('partner_id.phone', '=', phone),
            ('partner_id.phone_sanitized', '=', phone),
        ])
        return users.filtered(lambda u: u.has_group(self.STAFF_GROUP))[:1]

    @http.route('/369mart/auth/staff/phone/start', **_POST)
    def staff_start(self, **kwargs):
        """Body: {phone, country}. A code on WhatsApp for a staff number.

        A number that is no staff member's gets the same answer as one that
        is, and no code - so the page cannot be used to find out who works
        here. A real one goes through the customer side's own limits.
        """
        body = self._body()
        phone, failure = self._phone(body)
        if failure:
            return failure
        user = self._staff_by_phone(phone)
        if not user:
            return self._json({'ok': True, 'phone': phone, 'delivery': 'sent',
                               'message': SENT['sent'], 'resendIn': 60})
        return self._send(phone, 'staff', user=user)

    @http.route('/369mart/auth/staff/phone/verify', **_POST)
    def staff_verify(self, **kwargs):
        """Body: {phone, country, code, password}. Two checks: the code proves
        the phone, the password proves the person - a staff account can change
        the whole shop. Without a password the code is checked but not spent,
        and the answer asks for it (needPassword)."""
        body = self._body()
        phone, failure = self._phone(body)
        if failure:
            return failure
        user = self._staff_by_phone(phone)
        Code = request.env['mart369.phone.code'].sudo()
        record, why = Code._mart369_check(phone, 'staff', body.get('code'),
                                          user=user or None, spend=False)
        if why or not user:
            return self._code_failure(why or 'wrong')
        password = body.get('password') or ''
        if not password:
            return self._fail(_('Enter your password to finish signing in.'),
                              'password', needPassword=True)
        try:
            user.with_user(user).sudo()._check_credentials(
                {'type': 'password', 'login': user.login, 'password': password},
                {'interactive': True})
        except AccessDenied:
            record.attempts += 1
            return self._fail(_('That password is not right.'), 'password',
                              needPassword=True)
        user = self._sign_in_with(record, user)
        try:
            # The Owner hears of it on WhatsApp (mart369_whatsapp_bridge).
            user.sudo()._mart369_on_staff_sign_in(
                'mobile code and password', self._ip(),
                request.httprequest.headers.get('X-Mart-Device', ''))
        except Exception:  # noqa: BLE001 - never stops the sign-in itself
            _logger.exception('mart369: staff sign-in alert for %s failed', user.login)
        return self._json(user._mart369_profile())

    # ------------------------------------------------------- e-mail sign-in

    EMAIL_SENT = "If this e-mail has an account, we've sent a code."

    def _customer_by_email(self, email):
        """The active customer (portal) user with this login or e-mail, or
        nothing. Staff are never matched."""
        return request.env['res.users'].sudo().search([
            ('share', '=', True),
            '|', ('login', '=ilike', email), ('email', '=ilike', email),
        ], limit=1)

    def _email(self, body):
        """(lowercased e-mail, None) or (None, failure response)."""
        email = (body.get('email') or '').strip().lower()
        if not _EMAIL.match(email):
            return None, self._fail(_('Enter a valid email address.'), 'email')
        return email, None

    @http.route('/369mart/auth/email/start', **_POST)
    def email_start(self, **kwargs):
        """Body: {email, purpose?: 'signin' | 'signup', name?}.

        Sign-in: a code by e-mail, for customers only. Like the mobile
        sign-in, an e-mail with no account is told so and offered sign-up
        (404, signup), and a code that could not be sent says so (503) -
        not a quiet "we've sent a code" that never arrives. The hourly
        limit is checked before anything is looked up.

        Sign-up (like the mobile sign-up) may say an e-mail is taken.
        """
        body = self._body()
        email, failure = self._email(body)
        if failure:
            return failure
        if body.get('purpose') == 'signup':
            return self._email_signup_start(email, body)
        Code = request.env['mart369.phone.code'].sudo()
        ip = self._ip()
        wait = Code._mart369_wait_minutes(email, ip)
        if wait:
            return self._fail(_("Too many codes. Try again in %s minutes.", wait),
                              'email', status=429, retryInMinutes=wait)
        user = self._customer_by_email(email)
        if not user:
            return self._fail(NO_ACCOUNT_EMAIL, 'email', status=404, signup=True)
        record, code = Code._mart369_issue(email, 'email', user=user, ip=ip)
        try:
            outcome = request.env['res.partner'].sudo()._mart369_send_email_code(email, code)
        except Exception:  # noqa: BLE001 - logged, and told
            _logger.exception('mart369: sending an e-mail sign-in code to %s failed', email)
            outcome = 'offline'
        if outcome not in SENT:
            _logger.warning('mart369: e-mail sign-in code to %s not sent (%s)', email, outcome)
            record.unlink()     # a code nobody received does not count
            return self._fail(EMAIL_NOT_SENT, 'email', status=503, delivery=outcome)
        return self._json({'ok': True, 'email': email, 'resendIn': 60,
                           'message': _("We sent a 6-digit code to your e-mail.")})

    @http.route('/369mart/auth/email/verify', **_POST)
    def email_verify(self, **kwargs):
        """Body: {email, code, purpose?, name?, referral?}. Ok: the profile."""
        body = self._body()
        email, failure = self._email(body)
        if failure:
            return failure
        if body.get('purpose') == 'signup':
            return self._email_signup_verify(email, body)
        user = self._customer_by_email(email)
        if not user:
            return self._code_failure('wrong')   # the same as a wrong code
        record, why = request.env['mart369.phone.code'].sudo()._mart369_check(
            email, 'email', body.get('code'), user=user)
        if why:
            return self._code_failure(why)
        user = self._sign_in_with(record, user)
        user.partner_id.sudo().mart369_email_verified = True
        return self._json(user._mart369_profile())

    # ------------------------------------------------------- e-mail sign-up

    def _email_taken(self, email, but=None):
        """Any user - archived or staff too - with this login or e-mail."""
        users = request.env['res.users'].sudo().with_context(active_test=False).search(
            ['|', ('login', '=ilike', email), ('email', '=ilike', email)])
        return users - but if but else users

    def _send_email(self, email, purpose, user=None):
        """Issue and e-mail a code; says plainly when it could not go."""
        Code = request.env['mart369.phone.code'].sudo()
        ip = self._ip()
        wait = Code._mart369_wait_minutes(email, ip)
        if wait:
            return self._fail(_("Too many codes. Try again in %s minutes.", wait),
                              'email', status=429, retryInMinutes=wait)
        record, code = Code._mart369_issue(email, purpose, user=user, ip=ip)
        try:
            outcome = request.env['res.partner'].sudo()._mart369_send_email_code(email, code)
        except Exception:  # noqa: BLE001
            _logger.exception('mart369: sending an e-mail code to %s failed', email)
            outcome = 'offline'
        if outcome not in SENT:
            record.unlink()
            return self._fail(EMAIL_NOT_SENT, 'email', status=503, delivery=outcome)
        return self._json({'ok': True, 'email': email, 'resendIn': 60,
                           'message': _("We sent a 6-digit code to your e-mail.")})

    def _email_signup_start(self, email, body):
        if len((body.get('name') or '').strip()) < 2:
            return self._fail(_('Enter your name as it should appear on deliveries.'), 'name')
        if self._email_taken(email):
            return self._fail(EMAIL_TAKEN, 'email', status=409, signin=True)
        return self._send_email(email, 'email_signup')

    def _email_signup_verify(self, email, body):
        """The right code makes a portal account whose login is the e-mail,
        made the way the mobile sign-up makes one."""
        name = (body.get('name') or '').strip()
        if len(name) < 2:
            return self._fail(_('Enter your name as it should appear on deliveries.'), 'name')
        if self._email_taken(email):
            return self._fail(EMAIL_TAKEN, 'email', status=409, signin=True)
        record, why = request.env['mart369.phone.code'].sudo()._mart369_check(
            email, 'email_signup', body.get('code'))
        if why:
            return self._code_failure(why)
        try:
            user = request.env['res.users'].sudo()._create_user_from_template(
                {'login': email, 'email': email, 'name': name})
        except (SignupError, ValueError) as exc:
            return self._fail(str(exc) or _('Could not create the account.'), 'email')
        user.partner_id.sudo().write({'email': email, 'mart369_email_verified': True,
                                      'mart369_signup_by_email': True})
        user = self._sign_in_with(record, user)
        self._credit_referral(user, body.get('referral'))
        profile = user._mart369_profile()
        profile.update(created=True, joined={'orders': 0, 'addresses': 0})
        return self._json(profile, status=201)

    # ------------------------------------- a signed-in account's e-mail

    @http.route('/369mart/auth/email/add-start', **_USER_POST)
    def email_add_start(self, **kwargs):
        """Body: {email}. A code to an e-mail the signed-in customer adds."""
        body = self._body()
        email, failure = self._email(body)
        if failure:
            return failure
        me = request.env.user
        if self._email_taken(email, but=me) and not self._is_empty_account(me):
            return self._fail(EMAIL_ON_OTHER, 'email', status=409, signin=True)
        return self._send_email(email, 'email_link', user=me)

    @http.route('/369mart/auth/email/add-verify', **_USER_POST)
    def email_add_verify(self, **kwargs):
        """Body: {email, code, merge?}. Ok: the profile, the e-mail saved and
        proven, so it signs in too. The e-mail on another customer's account
        and this one empty: the offer first, then with `merge` this number
        moves onto that account and the browser signs in there."""
        body = self._body()
        email, failure = self._email(body)
        if failure:
            return failure
        me = request.env.user
        others = self._email_taken(email, but=me)
        if others and not self._is_empty_account(me):
            return self._fail(EMAIL_ON_OTHER, 'email', status=409, signin=True)
        owner = others.filtered(lambda u: u.active and u.share)[:1]
        if others and not owner:
            # Only an archived or staff user has it: never merged into.
            return self._fail(EMAIL_ON_OTHER, 'email', status=409, signin=True)
        merge = bool(owner) and body.get('merge') is True
        record, why = request.env['mart369.phone.code'].sudo()._mart369_check(
            email, 'email_link', body.get('code'), user=me,
            spend=not owner or merge)
        if why:
            return self._code_failure(why)
        if owner and not merge:
            return self._json({'ok': False, 'mergeOffer': True, 'email': email,
                               'text': EMAIL_MERGE_OFFER.replace('{shop}', _shop_name(request.env))})
        if merge:
            phone = me.partner_id.phone if me.partner_id.mart369_phone_verified else ''
            me.partner_id.sudo().with_context(mart369_phone_proven=True).write({
                'phone': False, 'mart369_phone_verified': False,
                'mart369_phone_verified_at': False})
            # The old account keeps its own proven number; this one's moves
            # over only when it has none.
            if phone and not owner.partner_id.mart369_phone_verified:
                owner.partner_id.sudo()._mart369_prove_phone(phone)
            owner.partner_id.sudo().mart369_email_verified = True
            user = self._switch_to(record, owner, me, number_kept=False)
            profile = user._mart369_profile()
            profile['merged'] = True
            profile['joined'] = {'orders': 0, 'addresses': getattr(self, '_mart369_moved', 0)}
            profile['password'] = self._mart369_pw_ask
            return self._json(profile)
        me.partner_id.sudo().write({'email': email, 'mart369_email_verified': True})
        return self._json(me._mart369_profile())

    # ---------------------------------------------- passwords (4 Dec 2026)
    # A code is always the way in; a password is optional. These say whether
    # an account has one, set one, and carry one over after two accounts are
    # joined. A password is never read back or copied - only checked the way
    # Odoo checks a sign-in, and set the way Odoo sets one.

    @http.route('/369mart/auth/has-password', **_POST)
    def has_password(self, **kwargs):
        """Body: {phone, country} or {email}. {ok, password: bool}.

        False for an unknown account too, so the sign-in page offers only
        the code there."""
        body = self._body()
        user = None
        if body.get('email'):
            email, failure = self._email(body)
            if failure:
                return failure
            user = self._customer_by_email(email)
        else:
            phone, failure = self._phone(body)
            if failure:
                return failure
            partner, user = request.env['res.partner'].sudo()._mart369_phone_owner(phone)
            if user and not partner.mart369_phone_verified:
                user = None
        return self._json({'ok': True, 'password': bool(user and user._mart369_has_password())})

    def _same_as(self, user):
        partner = user.partner_id
        return (user.email or partner.email, user.login, user.name, partner.phone)

    @http.route('/369mart/auth/password/set', **_USER_POST)
    def password_set(self, **kwargs):
        """Body: {password, current?}. Set a password on the signed-in account.

        No password yet: the sign-in (a code) already proved who this is.
        Changing one asks for the current password."""
        body = self._body()
        me = request.env.user
        if not me.share:
            return self._fail(_('Staff change their password in Odoo.'), status=403)
        password = body.get('password') or ''
        if me._mart369_has_password():
            try:
                me.with_user(me).sudo()._check_credentials(
                    {'type': 'password', 'login': me.login, 'password': body.get('current') or ''},
                    {'interactive': True})
            except AccessDenied:
                return self._fail(_('Your current password is not right.'), 'current')
        problem = mart369_password_problem(password, *self._same_as(me))
        if problem:
            return self._fail(problem, 'password')
        me.sudo().write({'password': password})
        # A new password ends every session's token; keep this one signed in.
        request.session.session_token = security.compute_session_token(request.session, request.env)
        # A password set here ends any carry-over still open from a join.
        request.session.pop('mart369_pw_from', None)
        return self._json(me._mart369_profile())

    @http.route('/369mart/auth/password/carry', **_USER_POST)
    def password_carry(self, **kwargs):
        """Body: {password}. Right after two accounts were joined: the closed
        account's password, typed once, becomes this account's password."""
        body = self._body()
        me = request.env.user
        held = request.session.get('mart369_pw_from') or {}
        # Only right after the join: open for a few minutes, then gone.
        fresh = isinstance(held, dict) and time.time() - (held.get('at') or 0) < CARRY_SECONDS
        if not fresh:
            request.session.pop('mart369_pw_from', None)
        from_id = held.get('id') if fresh else None
        gone = request.env['res.users'].sudo().with_context(active_test=False).browse(
            from_id).exists() if from_id else None
        if not gone or gone.active:
            return self._fail(_('There is no password to carry over. Set a new one in your account.'))
        password = body.get('password') or ''
        try:
            gone.with_user(gone).sudo()._check_credentials(
                {'type': 'password', 'login': gone.login, 'password': password},
                {'interactive': True})
        except AccessDenied:
            return self._fail(_('That password is not right.'), 'password')
        me.sudo().write({'password': password})
        # A new password ends every session's token; keep this one signed in.
        request.session.session_token = security.compute_session_token(request.session, request.env)
        request.session.pop('mart369_pw_from', None)
        return self._json(me._mart369_profile())
