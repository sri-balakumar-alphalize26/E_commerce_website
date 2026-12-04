"""The review settings.

The three shop switches - a price, a photo, stock - already live on
`mart369.config` (mart369/models/settings_admin.py, VISIBILITY_FIELDS) and the
shop reads them in product_listing.py. This module does not copy them: the
'review' group shows the same three fields, so one switch does both jobs. A
failing item stays hidden from the shop, and it does not reach the reviewers.

Turning a switch on or off checks the waiting items again at once.
"""

from odoo import api, fields, models

REVIEW_SWITCHES = {
    'requirePrice': 'require_price',
    'requireImage': 'require_image',
    'requireStock': 'require_stock',
}


class Mart369Config(models.Model):
    _inherit = 'mart369.config'

    review_required = fields.Boolean(
        string='New products need a reviewer', default=True,
        help='On: a new product goes in the shop only after a reviewer taps Put in shop. '
             'Off: new products go in the shop at once, as before.')
    review_idle_minutes = fields.Integer(
        string='Show the welcome card again after (minutes)', default=5)
    review_item_max_photos = fields.Integer(string='Most photos per item', default=5)

    @api.model
    def _mart369_admin_settings_groups(self):
        groups = super()._mart369_admin_settings_groups()
        config = self._get()
        groups['review'] = {
            'required': bool(config.review_required),
            'idleMinutes': config.review_idle_minutes or 5,
            'maxPhotos': config.review_item_max_photos or 5,
            **{key: bool(config[field]) for key, field in REVIEW_SWITCHES.items()},
        }
        return groups

    @api.model
    def _mart369_admin_save_group(self, group, values):
        if group != 'review':
            return super()._mart369_admin_save_group(group, values)
        vals = {field: bool(values[key]) for key, field in REVIEW_SWITCHES.items() if key in values}
        if 'required' in values:
            vals['review_required'] = bool(values['required'])
        for key, field in (('idleMinutes', 'review_idle_minutes'), ('maxPhotos', 'review_item_max_photos')):
            if key in values:
                vals[field] = max(1, int(values[key] or 1))
        if vals:
            self._get().write(vals)
            if set(vals) & set(REVIEW_SWITCHES.values()):
                self.env['product.template']._mart369_review_regate_all()
        return True
