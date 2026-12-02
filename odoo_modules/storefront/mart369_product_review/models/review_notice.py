"""The bell.

One line per person. `personal` lines are about the reader's own question or
send-back ("Lisa answered your question"), so the screen can mark them. The
others go to every reviewer ("Maria sent Desk Lamp back: Photo is blurry").
"""

from odoo import api, fields, models


class Mart369ProductReviewNotice(models.Model):
    _name = 'mart369.product.review.notice'
    _description = 'Product review notification'
    _order = 'create_date desc, id desc'

    user_id = fields.Many2one('res.users', required=True, ondelete='cascade', index=True)
    icon = fields.Char(default='🔔')
    text = fields.Char(required=True)
    product_id = fields.Many2one('product.template', ondelete='cascade')
    personal = fields.Boolean()
    read = fields.Boolean(index=True)

    @api.model
    def _mart369_reviewers(self):
        group = self.env.ref('mart369_product_review.group_reviewer')
        return self.env['res.users'].sudo().search([('group_ids', 'in', group.ids), ('share', '=', False)])

    @api.model
    def _mart369_tell(self, users, icon, text, product=None, personal=False):
        self.sudo().create([{'user_id': u.id, 'icon': icon, 'text': text,
                             'product_id': product.id if product else False,
                             'personal': personal} for u in users])

    @api.model
    def _mart369_tell_reviewers(self, icon, text, product=None, skip=None):
        users = self._mart369_reviewers()
        if skip:
            users -= skip
        self._mart369_tell(users, icon, text, product)

    def _mart369_row(self):
        return {'id': self.id, 'icon': self.icon, 'text': self.text,
                'productId': self.product_id.id or None, 'personal': self.personal,
                'read': self.read, 'at': fields.Datetime.to_string(self.create_date)}
