"""Settings > Email: one switch, one subject and one wording per order step.

The twin of Settings > WhatsApp (mart369_whatsapp_bridge/models/config.py):
the fields live on `mart369.config`, the console reads and writes them through
`_mart369_admin_settings_groups` / `_mart369_admin_save_group`, and a broken
placeholder is refused at save rather than failing quietly at send time.
"""

from odoo import _, api, fields, models
from odoo.exceptions import UserError

from odoo.addons.mart369_support.models.whatsapp import MESSAGES

MAIL_STATES = ('placed', 'packed', 'shipped', 'out', 'delivered', 'cancelled')

SUBJECTS = {
    'placed': "Your %(shop)s order #%(ref)s is confirmed",
    'packed': "Your order #%(ref)s is packed",
    'shipped': "Your order #%(ref)s has shipped",
    'out': "Out for delivery: your order #%(ref)s",
    'delivered': "Delivered: your order #%(ref)s",
    'cancelled': "Your order #%(ref)s has been cancelled",
}

# E-mail words of their own (4 Dec 2026), written like the big shops'
# order mails: short and warm. The order number, delivery time, items and
# Track button sit in their own places below, so the words don't repeat
# them or paste a link. WhatsApp keeps its own short MESSAGES.
MAIL_TEXTS = {
    'placed': "Thanks for your order. We've received it and the store is getting it ready. "
              "We'll e-mail you again when it's packed.",
    'packed': "Good news: your order is packed and waiting for a rider. "
              "We'll let you know as soon as it's on the way.",
    'shipped': "Your order has left the store and is on its way to your area.",
    'out': "Your rider is on the way with your order. Please keep your delivery code ready.",
    'delivered': "Your order has been delivered. We hope you enjoy it.\n"
                 "If anything isn't right, just reply to this e-mail and we'll help.",
    'cancelled': "Your order has been cancelled. If you paid for it, the money is on its way back to you.",
}

SAMPLE = {'ref': 'X', 'eta': '', 'link': '', 'items': '', 'shop': ''}


def _shop_name(env):
    """The shop's name from Settings (mart369.config), '369 Mart' until set."""
    try:
        cfg = env.get('mart369.config')
        return ((cfg.sudo()._mart369_brand() or {}).get('name') or '369 Mart') if cfg is not None else '369 Mart'
    except Exception:
        return '369 Mart'


def _with_shop(env, text):
    """Fill %(shop)s now, so senders that only pass ref/eta/link/items still work."""
    if text and '%(shop)s' in text:
        text = text.replace('%(shop)s', _shop_name(env).replace('%', '%%'))
    return text


class Mart369Config(models.Model):
    _inherit = 'mart369.config'

    mart369_mail_send_invoice = fields.Boolean(
        string='E-mail the invoice when delivered', default=True)

    mart369_mail_on_placed = fields.Boolean(string='E-mail: placed', default=True)
    mart369_mail_on_packed = fields.Boolean(string='E-mail: packed', default=True)
    mart369_mail_on_shipped = fields.Boolean(string='E-mail: shipped', default=True)
    mart369_mail_on_out = fields.Boolean(string='E-mail: out for delivery', default=True)
    mart369_mail_on_delivered = fields.Boolean(string='E-mail: delivered', default=True)
    mart369_mail_on_cancelled = fields.Boolean(string='E-mail: cancelled', default=True)

    mart369_mail_subject_placed = fields.Char(string='Subject: placed')
    mart369_mail_subject_packed = fields.Char(string='Subject: packed')
    mart369_mail_subject_shipped = fields.Char(string='Subject: shipped')
    mart369_mail_subject_out = fields.Char(string='Subject: out for delivery')
    mart369_mail_subject_delivered = fields.Char(string='Subject: delivered')
    mart369_mail_subject_cancelled = fields.Char(string='Subject: cancelled')

    mart369_mail_text_placed = fields.Text(string='E-mail wording: placed')
    mart369_mail_text_packed = fields.Text(string='E-mail wording: packed')
    mart369_mail_text_shipped = fields.Text(string='E-mail wording: shipped')
    mart369_mail_text_out = fields.Text(string='E-mail wording: out for delivery')
    mart369_mail_text_delivered = fields.Text(string='E-mail wording: delivered')
    mart369_mail_text_cancelled = fields.Text(string='E-mail wording: cancelled')

    # ------------------------------------------------------------- reading

    def _mart369_mail_on(self, state):
        field = 'mart369_mail_on_%s' % state
        return bool(self[field]) if field in self._fields else False

    def _mart369_mail_subject(self, state, raw=False):
        field = 'mart369_mail_subject_%s' % state
        custom = self[field] if field in self._fields else ''
        text = (custom or '').strip() or SUBJECTS.get(state, '')
        return text if raw else _with_shop(self.env, text)

    def _mart369_mail_text(self, state, raw=False):
        field = 'mart369_mail_text_%s' % state
        custom = self[field] if field in self._fields else ''
        text = (custom or '').strip() or MAIL_TEXTS.get(state, '')
        return text if raw else _with_shop(self.env, text)

    @api.model
    def _mart369_admin_settings_groups(self):
        groups = super()._mart369_admin_settings_groups()
        config = self._get()
        sender = self.env['mart369.mail']._mart369_sender()
        groups['email'] = {
            # Where it comes from, so the screen can say so.
            'from': (sender.authorized_email or '') if sender else '',
            'invoice': bool(config.mart369_mail_send_invoice),
            'on': {s: config._mart369_mail_on(s) for s in MAIL_STATES},
            'subjects': {s: config._mart369_mail_subject(s, raw=True) for s in MAIL_STATES},
            'texts': {s: config._mart369_mail_text(s, raw=True) for s in MAIL_STATES},
            # The shop's own wording, for the screen's Default button.
            'defaults': {
                'subjects': {s: SUBJECTS.get(s, '') for s in MAIL_STATES},
                'texts': {s: MAIL_TEXTS.get(s, '') for s in MAIL_STATES},
            },
        }
        return groups

    @api.constrains(*['mart369_mail_%s_%s' % (kind, s)
                      for kind in ('subject', 'text') for s in MAIL_STATES])
    def _mart369_mail_check_words(self):
        """The back-office form writes the fields directly: same check as the console."""
        for config in self:
            for state in MAIL_STATES:
                for kind in ('subject', 'text'):
                    value = config['mart369_mail_%s_%s' % (kind, state)]
                    if value:
                        self._mart369_mail_checked(kind == 'subject' and _('subject') or _('wording'),
                                                   state, value)

    def mart369_action_order_mails(self):
        """Open the one settings record on its Order e-mails form."""
        return {
            'type': 'ir.actions.act_window',
            'name': _('Order e-mails'),
            'res_model': 'mart369.config',
            'res_id': self.sudo()._get().id,
            'view_mode': 'form',
            'views': [(self.env.ref('mart369_email_notify.view_mart369_order_mails_form').id, 'form')],
            'target': 'current',
        }

    # ------------------------------------------------------------- writing

    @api.model
    def _mart369_mail_checked(self, kind, state, text):
        try:
            text % SAMPLE
        except (KeyError, TypeError, ValueError):
            raise UserError(_(
                'The %(state)s %(kind)s has a broken placeholder. Use '
                '%%(ref)s, %%(eta)s, %%(link)s, %%(items)s and %%(shop)s.', state=state, kind=kind))
        return text

    @api.model
    def _mart369_admin_save_group(self, group, values):
        if group != 'email':
            return super()._mart369_admin_save_group(group, values)
        config = self._get()
        vals = {}
        if 'invoice' in values:
            vals['mart369_mail_send_invoice'] = bool(values['invoice'])
        on = values.get('on') or {}
        subjects = values.get('subjects') or {}
        texts = values.get('texts') or {}
        for state in MAIL_STATES:
            if state in on:
                vals['mart369_mail_on_%s' % state] = bool(on[state])
            if state in subjects:
                subject = ' '.join((subjects[state] or '').split())
                if subject:
                    self._mart369_mail_checked(_('subject'), state, subject)
                # Empty, or the default, stores as empty: the default keeps
                # working and keeps translating.
                vals['mart369_mail_subject_%s' % state] = (
                    subject if subject != SUBJECTS.get(state) else False)
            if state in texts:
                text = (texts[state] or '').strip()
                if text:
                    self._mart369_mail_checked(_('wording'), state, text)
                vals['mart369_mail_text_%s' % state] = (
                    text if text not in (MAIL_TEXTS.get(state, ''), MESSAGES.get(state, '')) else False)
        if vals:
            config.write(vals)
        return True
