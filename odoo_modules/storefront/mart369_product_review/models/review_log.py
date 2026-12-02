"""What happened to an item, who did it and when.

One line per action. It feeds the item's History, each reviewer's day, the
team report and the published list. Lines are written by the module, never
edited from a screen.
"""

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
        }
