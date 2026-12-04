"""Telling the customer where their order is - in the background.

Hangs off `_mart369_set_state`, which mart369_order already calls once per real
transition and which is already idempotent - so a replayed webhook cannot send
somebody the same message twice.

The sending itself (WhatsApp, e-mail with its invoice PDF) talks to outside
servers and can take seconds. It used to happen inside the customer's own
request, so "Order placed" waited for it. Now the step is written to a small
queue (mart369.notify.job) and a cron sends it straight after - the customer's
page answers at once. Under tests it still sends at once, so tests see it.

Whether anything actually goes out is still each channel's decision:
`mart369.whatsapp` checks the two consents and whether a gateway is installed;
other modules add their channel in `_mart369_notify_all`.
"""

import logging

from odoo import _, api, fields, models
from odoo.modules import module as odoo_module
from odoo.tools import config

_logger = logging.getLogger(__name__)


def _testing():
    return bool(config['test_enable'] or odoo_module.current_test)


class SaleOrder(models.Model):
    _inherit = 'sale.order'

    def _mart369_set_state(self, state, note=None):
        now = _testing() or self.env.context.get('mart369_notify_now')
        # Queued: the pop-up (mart369_account) waits for the queue too.
        me = self if now else self.with_context(mart369_push_later=True)
        moved = super(SaleOrder, me)._mart369_set_state(state, note=note)
        if not moved:
            return moved
        if now:
            self._mart369_notify_all(state)
            return moved
        try:
            self.env['mart369.notify.job'].sudo().create(
                [{'order_id': order.id, 'state': state} for order in self])
            self.env.ref('mart369_support.cron_mart369_notify_jobs')._trigger()
        except Exception:  # noqa: BLE001 - never stops the order
            _logger.exception('mart369: could not queue the update for %s about %s',
                              self.mapped('mart369_ref'), state)
        return moved

    def _mart369_notify_all(self, state, push=False):
        """Every channel's update for this step. Never raises. `push`: also the
        pop-up, which mart369_account sends itself when not queued."""
        for order in self:
            if push:
                try:
                    self.env['mart369.push']._mart369_on_order_step(order, state)
                except Exception:  # noqa: BLE001
                    _logger.exception('mart369: pop-up for %s on %s failed',
                                      order.mart369_ref, state)
            try:
                self.env['mart369.whatsapp']._mart369_notify(order, state)
            except Exception:  # noqa: BLE001
                # An update failing is not a reason for the order to stop moving.
                _logger.exception(
                    'mart369: could not notify %s about %s', order.mart369_ref, state)

    def _mart369_items_line(self, limit=4):
        """What was ordered, in a few words for a message on a phone:
        "2 x Milk 1L, 1 x Bread", and "+3 more" past `limit` things.

        Delivery, the priority fee and a coupon are lines on the order but
        not things the customer bought, so they stay out - as in the app's
        basket (`_mart369_app_lines`) and the e-mail's item rows.
        """
        self.ensure_one()
        names = []
        for line in self.order_line:
            if line.display_type or getattr(line, 'is_delivery', False) \
                    or getattr(line, 'mart369_kind', False) or line.price_total < 0:
                continue
            qty = line.product_uom_qty
            if qty <= 0:
                continue
            product = line.product_id.with_context(display_default_code=False)
            name = (product.display_name or line.name or '').split('\n')[0].strip()
            if name:
                names.append('%g x %s' % (qty, name))
        if len(names) > limit:
            names = names[:limit] + [_('+%s more', len(names) - limit)]
        return ', '.join(names)


class Mart369NotifyJob(models.Model):
    _name = 'mart369.notify.job'
    _description = '369 Mart order update waiting to be sent'
    _order = 'id'

    order_id = fields.Many2one('sale.order', required=True, ondelete='cascade', index=True)
    state = fields.Char(required=True)
    done = fields.Boolean(index=True)

    @api.model
    def _mart369_run(self, limit=50):
        """The cron: send what is waiting, oldest first, one commit each."""
        jobs = self.search([('done', '=', False)], limit=limit)
        for job in jobs:
            try:
                job.order_id.sudo()._mart369_notify_all(job.state, push=True)
            finally:
                job.done = True
                if not _testing():
                    self.env.cr.commit()
        # Keep a day of history, no more.
        self.search([('done', '=', True),
                     ('create_date', '<', fields.Datetime.subtract(fields.Datetime.now(), days=1))]
                    ).unlink()
        if len(jobs) == limit:
            self.env.ref('mart369_support.cron_mart369_notify_jobs')._trigger()
