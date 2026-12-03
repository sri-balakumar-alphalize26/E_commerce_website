"""The e-mail is one more channel of each order step's update.

mart369_support sends a step's updates in the background (mart369.notify.job
and its cron), so the customer's page never waits for the mail server or the
invoice PDF. This adds the e-mail to that same list.
"""

import logging

from odoo import models

_logger = logging.getLogger(__name__)


class SaleOrder(models.Model):
    _inherit = 'sale.order'

    def _mart369_notify_all(self, state, push=False):
        super()._mart369_notify_all(state, push=push)
        for order in self:
            try:
                self.env['mart369.mail']._mart369_notify(order, state)
            except Exception:  # noqa: BLE001 - an e-mail is never worth an order
                _logger.exception(
                    'mart369: could not e-mail %s about %s', order.mart369_ref, state)
