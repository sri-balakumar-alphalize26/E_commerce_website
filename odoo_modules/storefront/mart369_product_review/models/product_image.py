"""Each extra photo is marked good or bad by a reviewer.

A bad photo is never deleted. It is archived (`active` = False), which takes it
out of `product_template_image_ids` and so out of the shop, and it can be used
again at any time. A photo added to an item that is already in the shop stays
hidden until a reviewer says it is good; the item itself stays in the shop.
"""

from odoo import api, fields, models


class ProductImage(models.Model):
    _inherit = 'product.image'

    active = fields.Boolean(default=True)
    review_status = fields.Selection(
        [('todo', 'Not checked'), ('good', 'Good'), ('bad', 'Bad')],
        default='todo', required=True, index=True)

    @api.model_create_multi
    def create(self, vals_list):
        photos = super().create(vals_list)
        if self.env.context.get('mart369_review_system'):
            return photos
        for photo in photos:
            product = photo.product_tmpl_id
            if product and product.review_state == 'live' and product._mart369_review_on():
                # In the shop already: the item stays, the new photo waits.
                photo.sudo().with_context(mart369_review_system=True).write({'active': False})
                product.sudo().with_context(mart369_review_system=True).write(
                    {'review_state': 'pending', 'review_new_photo': True})
                product._mart369_review_log('new_photo', photo.name or '')
                self.env['mart369.product.review.notice']._mart369_tell_reviewers(
                    '🖼', '%s: a new photo to check' % product.name, product)
        return photos

    def _mart369_row(self):
        product = self.product_tmpl_id
        return {'id': self.id, 'name': self.name or '', 'status': self.review_status,
                'active': self.active,
                # Already in the shop on a live item that only waits for a new photo.
                'locked': bool(product.review_new_photo and self.active),
                'url': '/web/image/product.image/%s/image_1024' % self.id}
