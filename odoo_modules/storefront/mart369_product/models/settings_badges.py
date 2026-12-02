"""Settings > Badges: the pills under the price, for every product at once.

The same four trust_* fields the Product page builder edits (data/fields_trust.xml):
the switch is the field's own "Show by default", the text its shop-wide
default. A category or a product that was given its own wording, or set to
Always show / Always hide, keeps it.
"""

from odoo import _, api, models
from odoo.exceptions import UserError

BADGES = (('returns', 'trust_returns'), ('warranty', 'trust_warranty'),
          ('cod', 'trust_cod'), ('secure', 'trust_secure'))


class Mart369ConfigBadges(models.Model):
    _inherit = 'mart369.config'

    @api.model
    def _mart369_badge_fields(self):
        Field = self.env['mart369.product.field'].sudo().with_context(active_test=False)
        found = {f.key: f for f in Field.search([('key', 'in', [k for _b, k in BADGES])])}
        return [(badge, found[key]) for badge, key in BADGES if key in found]

    @api.model
    def _mart369_admin_settings_groups(self):
        groups = super()._mart369_admin_settings_groups()
        groups['badges'] = {
            badge: {'on': bool(field.show and field.active), 'text': field.default_value or ''}
            for badge, field in self._mart369_badge_fields()}
        return groups

    @api.model
    def _mart369_admin_save_group(self, group, values):
        if group != 'badges':
            return super()._mart369_admin_save_group(group, values)
        for badge, field in self._mart369_badge_fields():
            row = values.get(badge)
            if not isinstance(row, dict):
                continue
            on = bool(row.get('on'))
            text = str(row.get('text') or '').strip()
            if on and not text:
                raise UserError(_('Type the words for a badge you switch on.'))
            vals = {'show': on, 'active': True}
            if text:
                vals['default_value'] = text
            field.write(vals)
        return True
