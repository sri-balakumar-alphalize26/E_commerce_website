{
    'name': '369 Mart Delivery & Pricing',
    'version': '19.0.1.13.12',
    'category': 'Website',
    'summary': 'The bill, delivery fees, coupons, service areas and slots.',
    'description': """
369 Mart Delivery & Pricing
===========================

Until now the 369 Mart app added up its own basket. The prices were in the
browser's bundle, the delivery fee was a constant next to them, and a coupon's
discount was a line of JavaScript - so the customer's own machine decided what
it would be charged.

This module moves all of that into 369ai, without changing a single screen:

* the bill - items, MRP saving, delivery fees, coupon, total;
* what delivery costs and when it stops costing anything;
* which pincodes are served, and how fast;
* the delivery slots, now with a capacity so two hundred orders cannot all
  choose the same window.

Everything starts out holding the numbers the app has been using, so nothing a
shopper sees changes on the day it is installed. From then on an operator edits
them in **369 Mart -> Delivery & Pricing**.
""",
    'author': '369 Mart',
    'license': 'LGPL-3',
    'depends': [
        'mart369', 'mart369_catalog', 'mart369_address', 'delivery', 'stock'],
    'data': [
        'security/ir.model.access.csv',
        'data/cart_data.xml',
        'views/pricing_views.xml',
        'views/deal_views.xml',
        'views/res_company_views.xml',
        # After the views, so the menu exists by the time the examples do.
        'data/deal_cron.xml',
        'data/postcode_cron.xml',
        'data/delivery_autosetup_cron.xml',
        'views/delivery_setup_views.xml',
    ],
    'assets': {
        'web.assets_backend': [
            'mart369_cart/static/src/deals/**/*',
            'mart369_cart/static/src/delivery/**/*',
            'mart369_cart/static/src/coupons/**/*',
        ],
    },
    'images': [
        # The delivery desk first: it is the front door of Delivery &
        # Pricing, and the twin of the screen staff use in the app.
        'static/description/delivery_desk.png',
        'static/description/delivery_desk_slots.png',
        'static/description/delivery_desk_slot_dialog.png',
        'static/description/delivery_desk_areas.png',
        'static/description/delivery_desk_branches.png',
        'static/description/delivery_desk_branch_dialog.png',
        # Then deals and coupons: what staff open this module for day to day.
        'static/description/deal_desk.png',
        'static/description/deal_desk_dialog.png',
        'static/description/deal_desk_trash.png',
        'static/description/deals.png',
        'static/description/deal_form.png',
        'static/description/delivery_rules.png',
        'static/description/coupons.png',
        'static/description/service_areas.png',
        'static/description/slots.png',
    ],
    'installable': True,
    'application': False,
    'auto_install': False,
}
