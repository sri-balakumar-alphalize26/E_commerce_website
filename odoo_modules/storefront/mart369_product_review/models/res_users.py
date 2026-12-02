"""The Reviewer tick: on the user form and on the website Staff page.

A Manager or Owner reviews already (their group implies it), so the tick is
only needed for other staff.
"""

from odoo import _, api, fields, models
from odoo.exceptions import UserError

GROUP = 'mart369_product_review.group_reviewer'


class ResUsers(models.Model):
    _inherit = 'res.users'

    mart369_reviewer = fields.Boolean(
        string='Reviewer', compute='_compute_mart369_reviewer', inverse='_inverse_mart369_reviewer',
        help='Checks new products and puts them in the shop.')

    @api.depends('group_ids')
    def _compute_mart369_reviewer(self):
        for user in self:
            user.mart369_reviewer = user.has_group(GROUP)

    def _inverse_mart369_reviewer(self):
        group = self.env.ref(GROUP)
        for user in self:
            if user.share:
                continue
            user.sudo().write({'group_ids': [(4 if user.mart369_reviewer else 3, group.id)]})

    def _mart369_staff_row(self):
        row = super()._mart369_staff_row()
        row['reviewer'] = self.has_group(GROUP)
        return row

    @api.model
    def mart369_staff_set_reviewer(self, user_id, on):
        """The Staff page's Reviewer tick. Owners only, like every role change."""
        self._mart369_check_owner()
        user = self.browse(int(user_id)).exists()
        if not user or user.share:
            raise UserError(_('That person is not staff.'))
        user.sudo().mart369_reviewer = bool(on)
        return user._mart369_staff_row()
