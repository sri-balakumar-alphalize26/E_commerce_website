# -*- coding: utf-8 -*-
"""Delivery slots on or off, per company (13 Nov 2026, owner).

On (the default): the slots added in the backend are offered - at the
storefront checkout and on the WhatsApp order page - and picking one is
optional. Off: no slot choice anywhere for that company's orders.
"""
from odoo import fields, models


class ResCompany(models.Model):
    _inherit = 'res.company'

    mart369_slots_on = fields.Boolean(
        string='Offer delivery slots', default=True,
        help="On: customers can pick one of the delivery slots set up under "
             "Delivery > Slots, at the storefront checkout and on the "
             "WhatsApp order page (optional for them). Off: no slot choice "
             "for this company's orders.")

    # 4 Dec 2026, owner: Quick and Express can be switched off. Off means one
    # delivery for everything: every item goes the Express way (its fee rule,
    # its slots, its order steps) and the shop never says Quick or Express.
    mart369_quick_on = fields.Boolean(
        string='Quick and Express', default=True,
        help="On: each item is Quick or Express, as set up under Delivery. "
             "Off: one delivery for everything, using the Express fee and "
             "slots; customers just read \"Delivery\".")
