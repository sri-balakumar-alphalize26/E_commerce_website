"""Store > Delivery is shown again on every database.

The quick/express link used to switch this menu off when it copied the
delivery settings across; it no longer does, so a database where it was
switched off gets it back here.
"""

from odoo import SUPERUSER_ID, api


def migrate(cr, version):
    env = api.Environment(cr, SUPERUSER_ID, {})
    menu = env.ref('mart369_cart.menu_mart369_delivery_desk', raise_if_not_found=False)
    if menu and not menu.active:
        menu.active = True
