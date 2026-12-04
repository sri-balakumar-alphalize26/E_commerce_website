"""Coupons & rewards on or off for the whole shop (4 Dec 2026).

Like the 369 Wallet and loyalty points: one switch in Settings > Loyalty.
Off, no coupon is listed, typed codes do not apply, and delivered orders mint
no scratch cards (mart369_account). Coupons and cards already made are kept
and work again when it is switched back on.
"""

from odoo import api, fields, models


class Mart369Config(models.Model):
    _inherit = 'mart369.config'

    # Off in a new shop: nothing about coupons shows until it is switched on.
    coupons_enabled = fields.Boolean(string='Coupons & rewards', default=False)

    @api.model
    def _mart369_coupons_on(self):
        return bool(self.sudo()._get().coupons_enabled)

    @api.model
    def _mart369_admin_settings_groups(self):
        groups = super()._mart369_admin_settings_groups()
        groups['coupons'] = {'enabled': self._mart369_coupons_on()}
        return groups

    @api.model
    def _mart369_admin_save_group(self, group, values):
        if group != 'coupons':
            return super()._mart369_admin_save_group(group, values)
        if 'enabled' in values:
            self._get().write({'coupons_enabled': bool(values['enabled'])})
        return True
