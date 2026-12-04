"""The look of 369 Mart's e-mails: shop green, a step line, the order's items.

Design 4 "Progress tracker" in design 1's green, as chosen on the design page
(3 Dec 2026). Tables and inline styles only - the way Gmail, Outlook and phone
mail apps accept colour. The logo is a text badge, not a picture, so it shows
even where a mail app holds back images from a new sender.

Plain functions, no database: the sign-in code e-mail (mart369_wa_email_link)
imports them too.
"""

from html import escape

GREEN = '#16803c'
INK = '#17202b'
MUTE = '#6a7686'
LINE = '#e4e9ef'
PAGE = '#f2f5f9'
RED = '#c0392b'
DARK = '#0f5f2c'
SUN = '#ffd34d'

# Order e-mails (3 Dec 2026 design page): a coloured band with the step's
# headline, a short line and a big picture. Emoji, not images or SVG: they
# show in every mail app without "load images".
BANNERS = {
    'placed': ('Order confirmed', "We'll let you know when it's packed.", '🛍️'),
    'packed': ('Your order is packed', 'A rider will pick it up soon.', '📦'),
    'shipped': ('Your order has shipped', 'It is on its way to your area.', '🚚'),
    'out': ('Out for delivery', 'Your rider is on the way.', '🛵'),
    'delivered': ('Delivered', 'Thank you for shopping with 369 Mart.', '🏠'),
    'cancelled': ('Order cancelled', 'Any money you paid is on its way back.', '❌'),
}
# The same clean system font the big shops use, with safe fallbacks.
F = ("font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',"
     "Arial,sans-serif;")
BLUE = '#0a6d9c'
SOFT = '#f6f8fa'
SHOP = '369 Mart'

STEPS = ('Placed', 'Packed', 'Out', 'Delivered')
STEP_OF = {'placed': 0, 'packed': 1, 'shipped': 2, 'out': 2, 'delivered': 3}


def badge():
    return ('<span style="%sdisplay:inline-block;background:%s;color:#ffffff;font-weight:bold;'
            'font-size:15px;padding:6px 10px;border-radius:6px">369</span>'
            '<span style="%sfont-weight:bold;font-size:17px;color:%s;margin-left:8px;'
            'vertical-align:middle">Mart</span>' % (F, GREEN, F, INK))


def banner(state, sub_line=None):
    """The step's band: green (red when cancelled), headline, line, picture."""
    head, line, icon = BANNERS.get(state, ('', '', ''))
    if not head:
        return ''
    colour = RED if state == 'cancelled' else GREEN
    return ('<table role="presentation" width="100%%" cellpadding="0" cellspacing="0" '
            'style="background:%s"><tr><td style="padding:22px">'
            '<div style="%sfont-size:22px;font-weight:600;color:#ffffff;line-height:1.25">%s</div>'
            '<div style="%sfont-size:14px;color:#ffffff;margin-top:6px">%s</div></td>'
            '<td align="right" width="80" style="padding:16px 22px 16px 0;font-size:48px;'
            'line-height:1">%s</td></tr></table>'
            % (colour, F, escape(head), F, escape(sub_line or line), icon))


def bar(logo_url=''):
    """The top of the order e-mails: the 369 Mart logo on white (its "MART"
    is navy, so it needs a light ground). With no logo address, or where the
    mail app holds back pictures, the alt text and the text badge stand in."""
    mark = ('<img src="%s" alt="%s" height="40" style="display:block;height:40px;width:auto;'
            'border:0;outline:none;text-decoration:none">' % (escape(logo_url, quote=True), SHOP)
            if logo_url else badge())
    return ('<table role="presentation" width="100%%" cellpadding="0" cellspacing="0" '
            'style="background:#ffffff;border-bottom:1px solid %s"><tr><td style="padding:14px 22px">'
            '%s</td></tr></table>' % (LINE, mark))


def summary(ref, eta='', label='Arriving'):
    """A light box with the order number and, when known, the delivery time."""
    cells = ('<td style="%sfont-size:13px;color:%s;padding:12px 14px">Order number<br>'
             '<span style="font-size:15px;color:%s;font-weight:600">#%s</span></td>'
             % (F, MUTE, INK, escape(ref)))
    if eta:
        cells += ('<td style="%sfont-size:13px;color:%s;padding:12px 14px">%s<br>'
                  '<span style="font-size:15px;color:%s;font-weight:600">%s</span></td>'
                  % (F, MUTE, escape(label), INK, escape(eta)))
    return ('<table role="presentation" width="100%%" cellpadding="0" cellspacing="0" '
            'style="background:%s;border-radius:8px;margin:14px 0 18px"><tr>%s</tr></table>'
            % (SOFT, cells))


def heading(text):
    return ('<p style="%sfont-size:16px;font-weight:600;color:%s;margin:4px 0 6px">%s</p>'
            % (F, INK, escape(text)))


def page(inner, footer=True, top=''):
    """The grey page, the white card, the badge on top and the footer.
    `top` (bar + banner) replaces the badge row in the order e-mails."""
    foot = ''
    if footer:
        foot = ('<tr><td style="padding:0 22px 18px"><p style="%sfont-size:12px;color:%s;'
                'text-align:center;margin:8px 0 0;line-height:1.5">%s · You get this because '
                'you shopped with us.<br>Questions? Reply to this e-mail.</p></td></tr>'
                % (F, MUTE, SHOP))
    return ('<table role="presentation" width="100%%" cellpadding="0" cellspacing="0" '
            'style="background:%s"><tr><td align="center" style="padding:16px 8px">'
            '<table role="presentation" width="100%%" cellpadding="0" cellspacing="0" '
            'style="max-width:560px;background:#ffffff;border-radius:12px;overflow:hidden">'
            '%s<tr><td style="padding:22px">%s</td></tr>%s</table></td></tr></table>'
            % (PAGE, ('<tr><td>%s</td></tr>' % top) if top else
               '<tr><td style="padding:16px 22px;border-bottom:1px solid %s">%s</td></tr>'
               % (LINE, badge()), inner, foot))


def title(text):
    return '<h1 style="%sfont-size:21px;color:%s;margin:0 0 6px">%s</h1>' % (F, INK, escape(text))


def para(text, muted=False):
    """Escaped text; each line its own paragraph."""
    return ''.join(
        '<p style="%sfont-size:15px;color:%s;line-height:1.55;margin:0 0 10px">%s</p>'
        % (F, MUTE if muted else INK, escape(line))
        for line in (text or '').split('\n') if line.strip())


def steps(state):
    """The line Placed - Packed - Out - Delivered, done steps ticked; empty for other states."""
    if state not in STEP_OF:
        return ''
    now = STEP_OF[state]
    cells = []
    for i, name in enumerate(STEPS):
        lit = i <= now
        cells.append(
            '<td align="center" style="%sfont-size:12px;color:%s;font-weight:%s">'
            '<div style="width:22px;height:22px;line-height:22px;border-radius:11px;'
            'margin:0 auto 6px;background:%s;color:#ffffff;font-size:12px">%s</div>%s</td>'
            % (F, GREEN if lit else MUTE, 'bold' if i == now else 'normal',
               GREEN if lit else LINE, '&#10003;' if i < now else i + 1, name))
    return ('<table role="presentation" width="100%%" cellpadding="0" cellspacing="0" '
            'style="margin:8px 0 16px"><tr>%s</tr></table>' % ''.join(cells))


def items(rows, total):
    """rows: [(name, qty or '', price text)]; total: price text."""
    out = []
    for name, qty, price in rows:
        q = (' <span style="color:%s">&times; %s</span>' % (MUTE, escape(str(qty)))) if qty else ''
        out.append('<tr><td style="padding:7px 0;border-bottom:1px solid %s">%s%s</td>'
                   '<td align="right" style="padding:7px 0;border-bottom:1px solid %s;'
                   'white-space:nowrap">%s</td></tr>' % (LINE, escape(name), q, LINE, escape(price)))
    out.append('<tr><td style="padding:12px 0 0;font-weight:600">Order total</td><td align="right" '
               'style="padding:12px 0 0;font-weight:600;font-size:16px;white-space:nowrap">%s</td></tr>'
               % escape(total))
    return ('<table role="presentation" width="100%%" cellpadding="0" cellspacing="0" '
            'style="%sfont-size:14px;color:%s;margin-top:6px">%s</table>' % (F, INK, ''.join(out)))


def button(text, url, colour=GREEN, ink='#ffffff'):
    return ('<table role="presentation" cellpadding="0" cellspacing="0" style="margin:20px 0 4px">'
            '<tr><td style="background:%s;border-radius:8px"><a href="%s" style="%sdisplay:inline-block;'
            'padding:12px 28px;color:%s;font-weight:600;font-size:15px;text-decoration:none">%s</a>'
            '</td></tr></table>' % (colour, escape(url, quote=True), F, ink, escape(text)))


def note(text, colour=RED):
    return ('<p style="%sfont-size:14px;font-weight:bold;color:%s;margin:4px 0 12px">%s</p>'
            % (F, colour, escape(text)))


def code_band(shop=SHOP):
    """The sign-in code's band, the same as the order e-mails' (green)."""
    return ('<table role="presentation" width="100%%" cellpadding="0" cellspacing="0" '
            'style="background:%s"><tr><td style="padding:22px">'
            '<div style="%sfont-size:22px;font-weight:600;color:#ffffff;line-height:1.25">Your sign-in code</div>'
            '<div style="%sfont-size:14px;color:#ffffff;margin-top:6px">Use it to sign in to %s.</div></td>'
            '<td align="right" width="80" style="padding:16px 22px 16px 0;font-size:48px;line-height:1">'
            '&#128272;</td></tr></table>' % (GREEN, F, F, escape(shop)))


def code_mail(code, shop=SHOP, logo_url=''):
    """The sign-in code e-mail in the order e-mails' look (4 Dec 2026): the
    logo bar, a green band, the code in a light box, and the same footer."""
    box = ('<table role="presentation" width="100%%" cellpadding="0" cellspacing="0" '
           'style="background:%s;border-radius:8px;margin:6px 0 18px"><tr><td align="center" '
           'style="%sfont-size:34px;font-weight:bold;letter-spacing:10px;color:%s;padding:18px 12px">'
           '%s</td></tr></table>' % (SOFT, F, INK, escape(code)))
    inner = (para('Here is your code:')
             + box
             + para('Valid for 10 minutes. Never share it - %s will never ask for it.\n'
                    "Didn't ask for it? You can ignore this e-mail." % shop, muted=True))
    return page(inner, top=bar(logo_url) + code_band(shop))
