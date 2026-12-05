"""What happened to an item, who did it and when.

One line per action. It feeds the item's History, each reviewer's day, the
team report and the published list. Lines are written by the module, never
edited from a screen.
"""

import pytz

from odoo import fields, models

ACTIONS = [
    ('sent', 'Sent for checking'),
    ('missing', 'Missing info'),
    ('ready', 'Ready to check'),
    ('photo_good', 'Photo good'),
    ('photo_bad', 'Photo bad'),
    ('photo_back', 'Photo used again'),
    ('photo_first', 'Photo shown first'),
    ('changed', 'Info changed'),
    ('asked', 'Asked a question'),
    ('sent_back', 'Sent back'),
    ('answered', 'Answered'),
    ('put_in_shop', 'Put in shop'),
    ('taken_back', 'Taken out of the shop'),
    ('new_photo', 'New photo added'),
]


class Mart369ProductReviewLog(models.Model):
    _name = 'mart369.product.review.log'
    _description = 'Product review history'
    _order = 'create_date desc, id desc'

    product_id = fields.Many2one('product.template', required=True, ondelete='cascade', index=True)
    user_id = fields.Many2one('res.users', required=True, default=lambda self: self.env.user,
                              ondelete='restrict', index=True)
    action = fields.Selection(ACTIONS, required=True, index=True)
    detail = fields.Char()
    undo_data = fields.Text(help='JSON of the old values, to put this change back.')
    put_back = fields.Boolean(help='This change was put back.')

    # Checks that count as "a product looked at".
    CHECKED = ('put_in_shop', 'asked', 'sent_back')

    def _mart369_checked(self):
        return self.filtered(lambda l: l.action in self.CHECKED)

    def _mart369_per_hour(self, user=None):
        """[[hour, count], ...] of checks, in the person's own time, from the
        first hour with a check to the last (gaps show breaks)."""
        user = user or self.env.user
        hours = {}
        for log in self._mart369_checked():
            h = fields.Datetime.context_timestamp(user, log.create_date).hour
            hours[h] = hours.get(h, 0) + 1
        if not hours:
            return []
        return [[h, hours.get(h, 0)] for h in range(min(hours), max(hours) + 1)]

    def _mart369_avg_seconds(self):
        """Average time between one check and the next by the same person.
        A gap over an hour is a break, not time on a product."""
        gaps = []
        for user in self.user_id:
            times = sorted(self._mart369_checked().filtered(
                lambda l, u=user: l.user_id == u).mapped('create_date'))
            gaps += [g for g in ((b - a).total_seconds() for a, b in zip(times, times[1:]))
                     if 0 < g <= 3600]
        return round(sum(gaps) / len(gaps)) if gaps else None

    def _mart369_row(self, me=None):
        me = me or self.env.user
        return {
            'id': self.id,
            'productId': self.product_id.id,
            'product': self.product_id.name,
            'who': 'You' if self.user_id == me else self.user_id.name,
            'userId': self.user_id.id,
            'action': self.action,
            'label': dict(ACTIONS).get(self.action, self.action),
            'detail': self.detail or '',
            'at': fields.Datetime.to_string(self.create_date),
            # for the downloaded report: a real name and the reader's own time, as text
            # Excel shows whole ("05 Dec 2026, 02:22 PM"), never ####
            'whoName': self.user_id.name or '',
            'atLocal': pytz.utc.localize(self.create_date).astimezone(
                pytz.timezone(me.tz or self.env.company.partner_id.tz or 'UTC')).strftime('%d %b %Y, %I:%M %p')
                if self.create_date else '',
            'canPutBack': bool(self.undo_data) and not self.put_back,
            'putBack': bool(self.put_back),
        }
