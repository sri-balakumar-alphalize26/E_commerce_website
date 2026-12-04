"""Name-or-email sign in, the small profile the storefront shows, and the
facts the 369 Mart -> Customers screen shows about each account.

``res.users.login`` must be unique, so it holds the email. The full name is
``name``. A customer may still type their name to sign in: if exactly one
customer account carries that name we use its login; if several do, the
caller tells them to use their email instead.
"""

import logging
import re
from datetime import timedelta

import phonenumbers
from markupsafe import Markup

from odoo import _, api, fields, models
from odoo.exceptions import AccessDenied, UserError, ValidationError

_logger = logging.getLogger(__name__)

# The group every /369mart/admin/* route checks: the console's staff.
STAFF_GROUP = 'website.group_website_designer'

AMBIGUOUS = object()

# Rules for a password a customer SETS (sign-up, reset), in the spirit of
# NIST SP 800-63B: length over forced mixes, no common passwords, nothing
# that is just the person's own e-mail, name or number. Signing in with an
# older password is never checked against these.
PASSWORD_MIN = 8
PASSWORD_MAX = 64
COMMON_PASSWORDS = {
    '123456789', '12345678', '1234567890', '123456789a', '123123123', '987654321',
    'password', 'password1', 'password12', 'password123', 'passw0rd', 'p@ssw0rd',
    'qwerty123', 'qwertyuiop', 'qwerty12', '1q2w3e4r', '1qaz2wsx', 'asdfghjkl',
    'iloveyou', 'iloveyou1', 'admin123', 'administrator', 'abc12345', 'abcd1234',
    'welcome1', 'welcome123', 'letmein1', 'sunshine', 'princess', 'football',
    'baseball', 'superman', 'trustno1', 'whatever', 'computer', 'changeme',
    'monkey123', 'dragon123', 'master123', 'login123', 'test1234',
    'india123', 'indian123', 'mart369', '369mart', '369mart123', 'mart369123',
    '369 mart', '369ai', '369ai123', 'shopping', 'shopping1',
}
_SHOP_WORDS = ('369mart', 'mart369', '369 mart')


def _mart369_easy(low):
    """A common password, the shop's name, or a repeat / plain sequence."""
    if low in COMMON_PASSWORDS or any(w in low for w in _SHOP_WORDS):
        return True
    if len(set(low)) <= 2:                      # aaaaaaaa, abababab
        return True
    steps = {ord(b) - ord(a) for a, b in zip(low, low[1:])}
    if steps in ({1}, {-1}):                    # abcdefgh, 87654321
        return True
    for size in range(1, len(low) // 2 + 1):    # 12341234, abcabcabc
        unit = low[:size]
        if len(low) % size == 0 and unit * (len(low) // size) == low:
            return True
    return False


def mart369_password_problems(password, *same_as):
    """Which rules a new password misses: a dict of rule -> plain message.

    same_as: the account's e-mail, login, name and mobile.
    Rules: 'length', 'common', 'personal'. Empty dict means fine.
    """
    password = password or ''
    low = password.strip().lower()
    out = {}
    if len(password) < PASSWORD_MIN:
        out['length'] = 'Use at least %s characters.' % PASSWORD_MIN
    elif len(password) > PASSWORD_MAX:
        out['length'] = 'Use at most %s characters.' % PASSWORD_MAX
    if low and _mart369_easy(low):
        out['common'] = 'That password is too easy to guess. Try a few words together.'
    squashed = re.sub(r'\s+', '', low)
    digits = re.sub(r'\D', '', password)
    for value in same_as:
        value = (value or '').strip().lower()
        if not value:
            continue
        parts = [value, value.split('@')[0]] + value.replace('@', ' ').replace('.', ' ').split()
        parts.append(re.sub(r'\s+', '', value))
        hit = any(len(p) >= 4 and (p in low or p in squashed) for p in parts)
        number = re.sub(r'\D', '', value)
        if len(number) >= 7 and not re.search(r'[a-z]', value.replace('+', '')):
            tail = number[-8:]
            hit = hit or (tail in digits) or (len(digits) >= 7 and digits in number)
        if hit:
            out['personal'] = "Don't use your e-mail, name or mobile number in the password."
            break
    return out


def mart369_password_problem(password, *same_as):
    """The first thing to fix, in plain words, or None when fine."""
    problems = mart369_password_problems(password, *same_as)
    for rule in ('length', 'common', 'personal'):
        if rule in problems:
            return problems[rule]
    return None


STATUSES = [
    ('new', 'New'),
    ('active', 'Active'),
    ('dormant', 'Dormant'),
    ('archived', 'Archived'),
]


class ResUsers(models.Model):
    _inherit = 'res.users'

    mart369_password_hash = fields.Char(
        string='Password (hash)',
        compute='_compute_mart369_password_hash',
        groups='base.group_system',
        help="369ai stores only a fingerprint of the password, never the password "
             "itself, and a fingerprint cannot be turned back into one. Shown for "
             "support checks only - use Change Password to set a new one.")

    # Stored so the list can filter on it and the board can group by it. It
    # depends on today's date, so a daily job and every sign-in refresh it.
    mart369_status = fields.Selection(
        STATUSES, string='Customer status', default='new', index=True, copy=False,
        group_expand='_mart369_expand_status',
        help="New: signed up recently. Dormant: no sign-in for a long while - "
             "both set in Settings > Customers. Archived: sign-in blocked. "
             "Everyone else is Active.")

    mart369_currency_id = fields.Many2one(
        'res.currency', compute='_compute_mart369_orders', string='Order currency')
    mart369_order_count = fields.Integer(compute='_compute_mart369_orders', string='Orders')
    mart369_total_spent = fields.Monetary(
        compute='_compute_mart369_orders', currency_field='mart369_currency_id', string='Total spent')
    mart369_avg_order = fields.Monetary(
        compute='_compute_mart369_orders', currency_field='mart369_currency_id', string='Average order')
    mart369_last_order_date = fields.Datetime(compute='_compute_mart369_orders', string='Last order')
    mart369_address_count = fields.Integer(compute='_compute_mart369_orders', string='Addresses')

    mart369_country_code = fields.Char(compute='_compute_mart369_contact', string='Country code')
    mart369_phone_ok = fields.Boolean(compute='_compute_mart369_contact', string='Mobile checked')
    mart369_phone_display = fields.Char(compute='_compute_mart369_contact', string='Mobile number')
    mart369_seen_label = fields.Char(compute='_compute_mart369_contact', string='Last seen')
    mart369_since_label = fields.Char(compute='_compute_mart369_contact', string='Customer for')
    mart369_timeline = fields.Html(
        compute='_compute_mart369_timeline', sanitize=False, string='Activity')

    # ------------------------------------------------------------ password

    def _compute_mart369_password_hash(self):
        """``password`` computes to an empty string by design, so the stored
        hash has to be read straight from the column."""
        for user in self:
            user.mart369_password_hash = False
        stored = self.filtered('id')
        if not stored:
            return
        self.env.cr.execute(
            'SELECT id, password FROM res_users WHERE id IN %s', (tuple(stored.ids),))
        found = dict(self.env.cr.fetchall())
        for user in stored:
            user.mart369_password_hash = found.get(user.id) or ''

    # -------------------------------------------------------------- status

    @api.model
    def _mart369_expand_status(self, values, domain):
        """Always show the three live columns on the board, even when empty."""
        keys = ['new', 'active', 'dormant']
        if 'archived' in (values or []):
            keys.append('archived')
        return keys

    @api.model
    def _mart369_status_days(self):
        """(new, dormant): how many days a customer is New for, and after how
        many days without a sign-in they are Dormant - Settings > Customers."""
        config = self.env['mart369.config'].sudo()._get()
        return config.customer_new_days or 30, config.customer_dormant_days or 90

    def _mart369_status_for(self, now, days=None):
        self.ensure_one()
        new_days, dormant_days = days or self._mart369_status_days()
        if not self.active:
            return 'archived'
        if self.create_date and self.create_date >= now - timedelta(days=new_days):
            return 'new'
        seen = self.login_date or self.create_date
        if seen and seen < now - timedelta(days=dormant_days):
            return 'dormant'
        return 'active'

    def _mart369_new_days_left(self, now=None, days=None):
        """Whole days until a New customer turns Active: 1 on the last day,
        None for anyone who is not New."""
        self.ensure_one()
        if self.mart369_status != 'new' or not self.create_date:
            return None
        new_days = (days or self._mart369_status_days())[0]
        ends = self.create_date + timedelta(days=new_days)
        seconds = (ends - (now or fields.Datetime.now())).total_seconds()
        return max(1, -(-int(seconds) // 86400))

    def _mart369_refresh_status(self):
        """Recompute the status, writing only the accounts that changed."""
        now = fields.Datetime.now()
        days = self._mart369_status_days()
        changed = {}
        for user in self.with_context(active_test=False).filtered('share'):
            status = user._mart369_status_for(now, days)
            if user.mart369_status != status:
                changed.setdefault(status, self.browse())
                changed[status] |= user
        for status, users in changed.items():
            users.sudo().with_context(mart369_status_refresh=True).write({'mart369_status': status})
        return True

    @api.model
    def _cron_mart369_refresh_status(self):
        users = self.sudo().with_context(active_test=False).search([('share', '=', True)])
        users._mart369_refresh_status()

    @api.model
    def _update_last_login(self):
        super()._update_last_login()
        user = self.env.user
        if user and user.share and not user._is_public():
            user.sudo()._mart369_refresh_status()

    def write(self, vals):
        if 'phone' in vals and vals['phone'] and not self.env.context.get('mart369_skip_phone'):
            for user in self.filtered('share'):
                ok, result = self.env['res.partner']._mart369_check_mobile(
                    vals['phone'], partner=user.partner_id, required=False)
                if not ok:
                    raise ValidationError(result)
                if len(self) == 1:
                    vals = dict(vals, phone=result)
        res = super().write(vals)
        if 'active' in vals and not self.env.context.get('mart369_status_refresh'):
            self._mart369_refresh_status()
        return res

    # ------------------------------------------------------------- figures

    @api.depends('partner_id')
    def _compute_mart369_orders(self):
        currency = self.env.company.currency_id
        stats = {}
        partners = self.partner_id.commercial_partner_id
        if partners and 'sale.order' in self.env:
            groups = self.env['sale.order'].sudo()._read_group(
                [('partner_id', 'child_of', partners.ids), ('state', '=', 'sale')],
                groupby=['partner_id'],
                aggregates=['__count', 'amount_total:sum', 'date_order:max'],
            )
            for partner, count, total, last in groups:
                key = partner.commercial_partner_id.id
                row = stats.setdefault(key, [0, 0.0, False])
                row[0] += count
                row[1] += total or 0.0
                if last and (not row[2] or last > row[2]):
                    row[2] = last
        for user in self:
            count, total, last = stats.get(user.partner_id.commercial_partner_id.id, (0, 0.0, False))
            user.mart369_currency_id = currency
            user.mart369_order_count = count
            user.mart369_total_spent = total
            user.mart369_avg_order = total / count if count else 0.0
            user.mart369_last_order_date = last
            partner = user.partner_id.sudo()
            user.mart369_address_count = len(partner.child_ids.filtered(
                lambda p: p.type in ('delivery', 'other'))) + (1 if partner.street else 0)

    @api.depends('phone', 'country_id', 'login_date', 'create_date')
    def _compute_mart369_contact(self):
        Partner = self.env['res.partner']
        now = fields.Datetime.now()
        for user in self:
            user.mart369_country_code = Partner._mart369_region(user.partner_id)
            user.mart369_phone_ok = bool(user.phone) and Partner._mart369_check_mobile(
                user.phone, partner=user.partner_id, required=False)[0]
            user.mart369_phone_display = user._mart369_pretty_phone()
            user.mart369_seen_label = user._mart369_ago(user.login_date, now) if user.login_date else _('Never signed in')
            user.mart369_since_label = user._mart369_ago(user.create_date, now) if user.create_date else ''

    @api.depends('create_date', 'login_date', 'phone')
    def _compute_mart369_timeline(self):
        for user in self:
            user.mart369_timeline = user._mart369_timeline_html() if user.id else False

    def _mart369_timeline_html(self):
        """Signup, sign-ins and orders, newest first, as a small list."""
        self.ensure_one()
        events = []
        if self.create_date:
            events.append((self.create_date, 'user-plus', 'blue', _('Created an account'),
                           _('Signed up on the storefront with %s', self.login)))
        logs = self.env['res.users.log'].sudo().search(
            [('create_uid', '=', self.id)], order='id desc', limit=5)
        for log in logs:
            events.append((log.create_date, 'sign-in', 'green', _('Signed in'), _('Storefront session')))
        if 'sale.order' in self.env:
            orders = self.env['sale.order'].sudo().search(
                [('partner_id', 'child_of', self.partner_id.commercial_partner_id.id)],
                order='date_order desc', limit=6)
            states = dict(orders._fields['state']._description_selection(self.env))
            for order in orders:
                amount = order.currency_id.format(order.amount_total) if order.currency_id else order.amount_total
                events.append((order.date_order, 'shopping-bag', 'orange',
                               _('Order %s', order.name), '%s · %s' % (amount, states.get(order.state, ''))))
        events.sort(key=lambda e: e[0], reverse=True)
        if not events:
            return Markup('<p class="text-muted">%s</p>') % _('Nothing yet.')
        rows = Markup('').join(
            Markup('<li class="o_mart369_tl_item">'
                   '<span class="o_mart369_tile o_mart369_tile_%s"><i class="fa fa-%s"></i></span>'
                   '<div><b>%s</b><small>%s</small></div>'
                   '<time>%s</time></li>') % (
                tone, icon, title, sub,
                fields.Datetime.context_timestamp(self, when).strftime('%d %b, %H:%M'))
            for when, icon, tone, title, sub in events[:12])
        return Markup('<ol class="o_mart369_timeline">%s</ol>') % rows

    # ------------------------------------------------------------ dashboard

    @api.model
    def mart369_customer_dashboard(self):
        """Numbers for the strip above the Customers list and board."""
        now = fields.Datetime.now()
        Users = self.sudo().with_context(active_test=False)
        public = self.env.ref('base.public_user', raise_if_not_found=False)
        base = [('share', '=', True)] + ([('id', '!=', public.id)] if public else [])
        live = Users.search(base + [('active', '=', True)])
        archived = Users.search_count(base + [('active', '=', False)])
        new_week = live.filtered(lambda u: u.mart369_status == 'new')
        with_mobile = live.filtered('phone')
        ordered = 0
        if live and 'sale.order' in self.env:
            partners = self.env['sale.order'].sudo()._read_group(
                [('partner_id', 'child_of', live.partner_id.commercial_partner_id.ids),
                 ('state', '=', 'sale'), ('date_order', '>=', now - timedelta(days=30))],
                groupby=['partner_id'], aggregates=['__count'])
            ordered = len({p.commercial_partner_id.id for p, __ in partners})
        # sign-ups per day over the last 14 days, oldest first
        today = fields.Date.context_today(self)
        start = today - timedelta(days=13)
        per_day = {start + timedelta(days=i): 0 for i in range(14)}
        for user in live:
            if user.create_date:
                day = fields.Datetime.context_timestamp(self, user.create_date).date()
                if day in per_day:
                    per_day[day] += 1
        total = len(live)
        return {
            'total': total,
            'archived': archived,
            'new_week': len(new_week),
            # Settings > Customers, so the strip can say what New and Dormant mean.
            'new_days': self._mart369_status_days()[0],
            'dormant_days': self._mart369_status_days()[1],
            'dormant': len(live.filtered(lambda u: u.mart369_status == 'dormant')),
            'ordered_30': ordered,
            'ordered_pct': round(ordered * 100 / total) if total else 0,
            'with_mobile': len(with_mobile),
            'mobile_pct': round(len(with_mobile) * 100 / total) if total else 0,
            'signups': [{'day': d.strftime('%d %b'), 'count': c} for d, c in per_day.items()],
        }

    # -------------------------------------------------------------- buttons

    def action_mart369_orders(self):
        self.ensure_one()
        action = self.env['ir.actions.act_window']._for_xml_id('sale.action_orders')
        action.update({
            'name': _('Orders of %s', self.name),
            'domain': [('partner_id', 'child_of', self.partner_id.commercial_partner_id.id)],
            'context': {'default_partner_id': self.partner_id.id, 'create': False},
        })
        return action

    def action_mart369_change_password(self):
        action = self.env['ir.actions.act_window']._for_xml_id('base.change_password_wizard_action')
        action['context'] = {'active_model': 'res.users', 'active_ids': self.ids, 'active_id': self.id}
        return action

    def _mart369_pretty_phone(self):
        """+919847021536 -> '+91 98470 21536', as people write it."""
        number = (self.phone or '').strip()
        if not number:
            return ''
        try:
            parsed = phonenumbers.parse(number, self.env['res.partner']._mart369_region(self.partner_id))
            return phonenumbers.format_number(parsed, phonenumbers.PhoneNumberFormat.INTERNATIONAL)
        except phonenumbers.NumberParseException:
            return number

    def _mart369_ago(self, when, now):
        days = (now.date() - when.date()).days
        if days <= 0:
            return self.env._('Today')
        if days == 1:
            return self.env._('Yesterday')
        if days < 30:
            return self.env._('%s days ago', days)
        if days < 365:
            months = days // 30
            return self.env._('1 month ago') if months == 1 else self.env._('%s months ago', months)
        years = days // 365
        return self.env._('1 year ago') if years == 1 else self.env._('%s years ago', years)

    # ------------------------------------------------------------- sign in

    @api.model
    def _mart369_customers(self):
        """Storefront accounts: portal users, minus Odoo's own public user."""
        users = self.sudo().search([('share', '=', True), ('active', '=', True)])
        public = self.env.ref('base.public_user', raise_if_not_found=False)
        return users - public if public else users

    @api.model
    def _mart369_resolve_login(self, identifier):
        """Turn what the customer typed into an Odoo login.

        Returns the login, ``None`` for an empty value, or ``AMBIGUOUS`` when
        the name matches more than one account.
        """
        ident = (identifier or '').strip()
        if not ident:
            return None
        if '@' in ident:
            # A phone-first account keeps its number as the login and its
            # email, added later, only on the account - find it by that too.
            if not self.sudo().search_count([('login', '=ilike', ident)]):
                by_email = self._mart369_customers().filtered(
                    lambda u: (u.email or '').strip().lower() == ident.lower())
                if len(by_email) == 1:
                    return by_email.login
            return ident
        matches = self._mart369_customers().filtered(
            lambda u: (u.name or '').strip().lower() == ident.lower())
        if len(matches) == 1:
            return matches.login
        if len(matches) > 1:
            return AMBIGUOUS
        # No such name: hand the raw value on so authenticate() fails normally.
        return ident

    @api.model
    def signup(self, values, token=None):
        """The "set / reset your password" page (a link with a token): the
        new password follows the customer password rules. Staff accounts
        keep the shop's own rules."""
        if token and values.get('password'):
            partner = self.env['res.partner'].sudo()._signup_retrieve_partner(
                token, check_validity=True, raise_exception=False)
            user = partner.user_ids[:1] if partner else self.browse()
            if not user or user.share:
                problem = mart369_password_problem(
                    values['password'], values.get('login'), values.get('email'), values.get('name'),
                    partner.name if partner else '',
                    partner.email if partner else '', partner.phone if partner else '',
                    user.login if user else '')
                if problem:
                    raise UserError(problem)
        return super().signup(values, token=token)

    def _mart369_profile(self):
        self.ensure_one()
        partner = self.partner_id
        staff = self.has_group('website.group_website_designer')
        email = self.email or ('@' in (self.login or '') and self.login) or ''
        return {
            'ok': True,
            'name': self.name,
            'email': email,
            'phone': partner.phone or '',
            'phoneVerified': bool(partner.mart369_phone_verified),
            'emailVerified': bool(email and partner.mart369_email_verified),
            # The mobile number is the customer's identity (it is what joins
            # their WhatsApp orders). Without a proven one the storefront
            # offers "Add your mobile number" (skippable); placing an order
            # asks for it (mart369_order).
            'needPhone': bool(self.share and not partner.mart369_phone_verified),
            'partner_id': partner.id,
            # Whether the app's admin console should open for this person. The
            # same group every /369mart/admin/* route checks, so the console's
            # gate and its data can never disagree about who is staff.
            'staff': staff,
            # Sign-in offers "Use password instead" only to an account that
            # has one (4 Dec 2026): a code is the way in for everyone else.
            'hasPassword': self._mart369_has_password(),
        }

    def _mart369_has_password(self):
        """Has this account a password set? (Never what it is.)"""
        self.ensure_one()
        # Computed from the stored column and not cached between writes: a
        # password set a moment ago must count.
        self.invalidate_recordset(['mart369_password_hash'])
        return bool(self.sudo().mart369_password_hash)

    # ------------------------------------------------------ the code sign-in

    def _check_credentials(self, credential, env):
        """A proven mobile number signs in like a password does.

        `/369mart/auth/phone/verify` checks the six-digit code and mints a
        one-minute, one-use token for this user; this is where Odoo's own
        `authenticate` spends it. Anything else falls through to the password.
        """
        if credential.get('type') == 'mart369_wa':
            if self.env['mart369.phone.code'].sudo()._mart369_spend_token(
                    self.env.user, credential.get('token')):
                return {
                    'uid': self.env.user.id,
                    'auth_method': 'mart369_wa',
                    'mfa': 'default',
                }
            raise AccessDenied()
        return super()._check_credentials(credential, env)


    # --------------------------------------------------- a staff sign-in

    def _mart369_is_staff(self):
        self.ensure_one()
        return not self.share and self.has_group(STAFF_GROUP)

    @staticmethod
    def _mart369_device(agent):
        """'Chrome on Windows' from a browser's user-agent, or ''."""
        agent = agent or ''
        browser = next((name for pattern, name in (
            (r'Edg/', 'Edge'), (r'OPR/|Opera', 'Opera'), (r'SamsungBrowser', 'Samsung Internet'),
            (r'Chrome/', 'Chrome'), (r'Firefox/', 'Firefox'), (r'Safari/', 'Safari'),
        ) if re.search(pattern, agent)), '')
        system = next((name for pattern, name in (
            (r'Android', 'Android'), (r'iPhone|iPad', 'iPhone'), (r'Windows', 'Windows'),
            (r'Mac OS X|Macintosh', 'Mac'), (r'Linux', 'Linux'),
        ) if re.search(pattern, agent)), '')
        return ' on '.join(p for p in (browser, system) if p)

    def _mart369_on_staff_sign_in(self, how='password', ip='', agent=''):
        """A staff member just signed in. Logged here; mart369_whatsapp_bridge
        tells every Owner on WhatsApp, so a stranger's sign-in is noticed."""
        self.ensure_one()
        _logger.info('mart369: staff %s signed in (%s) from %s, %s',
                     self.login, how, ip or '?', self._mart369_device(agent) or '?')
