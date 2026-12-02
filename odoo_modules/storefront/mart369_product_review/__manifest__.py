{
    'name': '369 Mart Product Review',
    'version': '19.0.1.1.0',
    'category': 'Website',
    'summary': 'A reviewer checks every new product before it goes in the shop.',
    'description': """
369 Mart Product Review
=======================

With this module installed, a new product does not go in the shop straight
away. It goes like this:

1. **Missing info**: the three shop switches (a price, a photo, stock) are
   checked first. An item that fails one that is switched on stays with the
   person who added it, with the reason, and reviewers do not see it.
2. **To check**: it waits for a reviewer.
3. The reviewer says whether each photo is good or bad, checks the info, and
   taps **Put in shop**. Only then can customers see it.
   Or the reviewer asks a question or sends it back, with reasons.

The three switches move from 369 Mart Settings > Products to the review
settings. They are the same saved switches, so the shop keeps hiding items
that fail them.

Uninstall the module and everything is as before: new products go in the shop
at once, and the switches are back in 369 Mart Settings.

No other 369 Mart module is changed. The screens are in the website admin; this
module keeps the data, the rules and the notes, behind /369mart/admin/review.
""",
    'author': '369 Mart',
    'license': 'LGPL-3',
    'depends': ['mart369', 'mart369_product', 'mart369_roles', 'mart369_payment',
                'website_sale', 'mail'],
    'data': [
        'security/review_security.xml',
        'security/ir.model.access.csv',
        'views/review_desk_views.xml',
        'views/product_badge_views.xml',
    ],
    'assets': {
        'web.assets_backend': [
            'mart369_product_review/static/src/**/*',
        ],
    },
    'post_init_hook': 'post_init_hook',
    'uninstall_hook': 'uninstall_hook',
    'installable': True,
    'application': False,
    'auto_install': False,
}
