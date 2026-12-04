{
    'name': '369 Mart: Order e-mails',
    'version': '19.0.1.5.5',
    'category': 'Website',
    'summary': 'Website orders also tell the customer by e-mail, step by step',
    'description': """
The same six order updates the website sends on WhatsApp - placed, packed,
shipped, out for delivery, delivered (with the invoice), cancelled - now also
go by e-mail to the customer's account address.

* Each step has its own on/off switch, subject and wording, on the console's
  Settings > Email tab and in the back office (Website > 369 Mart store menu >
  Order e-mails).
* Sent from the company's "Send email from" address (WhatsApp and Email >
  Configuration), the one the e-mail sign-in code uses; without one, through
  the database's own outgoing mail.
* Website orders only: orders taken in a WhatsApp group are not touched.
* The WhatsApp updates are not changed; this sits beside them.
""",
    'author': 'Alphalize',
    'license': 'LGPL-3',
    'depends': [
        'mart369_support',
        'mart369_order',
        'whatsapp_email',
    ],
    'data': [
        'views/mail_settings_views.xml',
    ],
    'assets': {
        'web.assets_backend': [
            # Settings > Email in the back office (the console already has it).
            'mart369_email_notify/static/src/**/*',
        ],
    },
    'installable': True,
    'application': False,
    'auto_install': True,
}
