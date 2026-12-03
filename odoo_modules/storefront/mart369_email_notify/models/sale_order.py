"""Every real step of a website order also asks: should the customer get an e-mail?

Hangs off `_mart369_set_state`, the same once-per-transition hook the WhatsApp
updates use, so a replayed webhook cannot e-mail somebody twice.
"""

import logging

from odoo import models

_logger = logging.getLogger(__name__)


class SaleOrder(models.Model):
    _inherit = 'sale.order'

    def _mart369_set_state(self, state, note=None):
        moved = super()._mart369_set_state(state, note=note)
        if not moved:
            return moved
        try:
            self.env['mart369.mail']._mart369_notify(self, state)
        except Exception:  # noqa: BLE001 - an e-mail is never worth an order
            _logger.exception(
                'mart369: could not e-mail %s about %s', self.mart369_ref, state)
        return moved
