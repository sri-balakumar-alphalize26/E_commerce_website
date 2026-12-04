{
    'name': '369 Mart - WhatsApp and Email link',
    'version': '19.0.1.2.1',
    'category': 'Website',
    'summary': "369 Mart's sign-in codes and order updates go from the company's main WhatsApp",
    'description': """
Installs by itself where both 369 Mart (WhatsApp bridge) and WhatsApp and Email
are installed.

WhatsApp and Email > Configuration > a company gets a **369 Mart** tab with one
box: "Send 369 Mart sign-in codes and order updates from this company's main
WhatsApp". Ticked on the website's company, the shop's number is the one set on
that screen ("Send WhatsApp from"), so staff choose it in one place.

A second box, "Send 369 Mart sign-in codes by e-mail from this company's main
e-mail", lets a customer who signs in with an e-mail get the code from the
address set in "Send email from".

Not ticked, or the module removed: 369 Mart picks its number as before
(369 Mart > Settings > WhatsApp). WhatsApp and Email's own files are not changed.
    """,
    'author': '369 Mart',
    'license': 'LGPL-3',
    'depends': ['mart369_auth', 'mart369_whatsapp_bridge', 'whatsapp_email'],
    'data': [
        'views/whatsapp_config_views.xml',
    ],
    'installable': True,
    'application': False,
    'auto_install': True,
}
