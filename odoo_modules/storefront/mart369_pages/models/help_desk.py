"""Help, Rules & About us - the simple screen behind Account > Help, Legal
information and About us (4 Dec 2026).

369 Mart > Page building > Help, Rules & About us edits the same records as
Info pages: the FAQs page's questions, the pages in the Policies column and
the About page. Plain words for shop staff; deleting moves to a Trash that is
emptied after 30 days.

Hidden and trashed both use `active` = False, so the shop (footer, /page/...,
Account) never shows them; `deleted_at` tells the Trash apart from "hidden".
"""

from datetime import timedelta

from odoo import api, fields, models
from odoo.exceptions import UserError
from odoo.tools import html2plaintext

LIMIT_PARAM = 'mart369_pages.answer_limit'
TRASH_DAYS = 30

STARTER_FAQS = [
    ('How do I place an order?', 'Add items to your cart, tap Proceed to payment, choose your address and delivery time, then pay. You get a message as soon as the order is placed.'),
    ('How fast will my order arrive?', 'Quick items usually arrive in 10-20 minutes. Express items take 2-5 days. The time for your area is shown before you pay.'),
    ('How much does delivery cost?', 'The delivery charge is shown in your cart before you pay. Orders above the free-delivery amount are delivered free.'),
    ('How can I pay?', 'Pay online by card or UPI, with your 369 Wallet, or with cash on delivery.'),
    ('How do I track my order?', 'Open Account, then Orders, and tap the order. You can see each step and, when it is on the way, the rider on the map.'),
    ('Can I cancel my order?', 'Yes. Open the order and tap Cancel. You can cancel until the order is packed.'),
    ('When will I get my refund?', 'Money paid online comes back in 3-5 working days. Money put in your 369 Wallet arrives at once.'),
    ('An item is missing or damaged. What do I do?', 'Open the order within 2 days of delivery and tap Get help. We will replace the item or give your money back.'),
    ('Can I return an item?', 'Most items can be returned within 7 days if they are unused and in their box. Open the order and tap Return.'),
    ('Do products come with a warranty?', 'Yes. Every product is genuine and has its brand warranty. Keep your invoice; it is in your order and in your e-mail.'),
    ('How do I change my address or phone number?', 'Open Account, then My Profile or Delivery Address, and tap Change.'),
    ('How do I talk to someone?', 'Tap Chat with us in Help, or message us on WhatsApp. We answer 7 days a week.'),
]

STARTER_ABOUT = (
    'Computer parts and gear, delivered fast',
    '<p>{shop name} sells computer parts, accessories and everyday electronics from stores near you.</p>'
    '<p>Quick items reach you in minutes. Everything else comes through Express in 2-5 days.</p>'
    '<p>Every product is genuine and comes with its brand warranty. Pay online, with your 369 Wallet, or cash on delivery.</p>'
    '<p>Questions? We answer on WhatsApp and by phone, 7 days a week.</p>',
    '10-20 | min Quick delivery\n2-5 | day Express delivery\n100% | genuine products\n7 days | help on WhatsApp',
)

STARTER_RULES = {
    'terms': '<h2>1. Using the shop</h2><p>By using our shop or placing an order, you agree to these rules.</p>'
             '<h2>2. Your account</h2><ul><li>Keep your sign-in code and password to yourself.</li><li>Give a correct name, phone number and address.</li><li>You are responsible for orders placed from your account.</li></ul>'
             '<h2>3. Prices and stock</h2><ul><li>Prices include tax unless shown otherwise.</li><li>The price you pay is the one shown when you place the order.</li><li>If an item runs out after you order, we offer a replacement or give your money back.</li></ul>'
             '<h2>4. Orders</h2><p>We may cancel an order if the price was shown wrongly, the item is not available, or the order looks unsafe. Any money paid comes back to you.</p>'
             '<h2>5. Changes to these rules</h2><p>We may update these rules. The date at the top shows the latest change.</p>',
    'privacy': '<h2>What we keep</h2><ul><li>Your name, phone number and e-mail.</li><li>Your delivery addresses.</li><li>Your orders and payments (we never keep your full card number).</li></ul>'
               '<h2>Why we keep it</h2><ul><li>To deliver your orders and send you updates.</li><li>To give refunds and answer your questions.</li><li>To keep the shop safe from misuse.</li></ul>'
               '<h2>Who we share it with</h2><p>Only with the people needed to deliver your order and take payment, such as riders and the payment company. We never sell your details.</p>'
               '<h2>Your choices</h2><ol><li>See and change your details in Account.</li><li>Turn off offers and messages any time.</li><li>Ask us to delete your account by writing to us.</li></ol>',
    'cancellation-policy': '<h2>Cancelling</h2><ul><li>You can cancel an order until it is packed.</li><li>Open the order and tap Cancel.</li></ul>'
                           '<h2>Returns</h2><ul><li>Most items can be returned within 7 days of delivery.</li><li>The item must be unused, in its box, with all parts.</li><li>Some items cannot be returned for safety reasons, such as opened cables or batteries.</li></ul>'
                           '<h2>Refunds</h2><ul><li>Paid online: back to your card or UPI in 3-5 working days.</li><li>369 Wallet: back at once.</li><li>Cash on delivery: back to your 369 Wallet or your bank account.</li></ul>',
    'shipping-policy': '<h2>Where we deliver</h2><p>Type your PIN code or pick your location to see if we deliver there.</p>'
                       '<h2>How long it takes</h2><ul><li>Quick: about 10-20 minutes from a store near you.</li><li>Express: 2-5 days.</li></ul>'
                       '<h2>Delivery charges</h2><p>The charge is shown in your cart before you pay. Orders above the free-delivery amount are delivered free.</p>'
                       '<h2>At your door</h2><ul><li>Give the rider your delivery code to receive the order.</li><li>If you are not home, the rider will call you. After two missed tries the order comes back and your money is returned.</li></ul>',
    'grievance': '<h2>Raise a complaint</h2><ol><li>Open the order and tap Get help, or</li><li>Message us on WhatsApp, or</li><li>Write to our grievance officer (below).</li></ol>'
                 '<h2>Grievance officer</h2><p><b>Name:</b> (fill in)<br/><b>E-mail:</b> (fill in)<br/><b>Phone:</b> (fill in)</p>'
                 '<h2>When we answer</h2><ul><li>We reply within 48 hours.</li><li>We try to solve it within 30 days.</li></ul>',
}


STARTER_POLICY_PAGES = {
    'return-policy': ('Return policy', 'How to return an item and get your money back.',
        '<h2>Returns</h2><ul><li>You can return most items within the days shown on the product.</li>'
        '<li>The item must be unused, in its box, with all parts.</li><li>Open the order and tap <b>Return or replace</b>.</li></ul>'
        '<h2>Items we cannot take back</h2><ul><li>Products marked "Not returnable" on their page.</li></ul>'
        '<h2>Your money</h2><p>Once we pick up and check the item, your money comes back. Paid online: 3-5 working days. 369 Wallet: at once.</p>'),
    'warranty-policy': ('Warranty policy', 'What the warranty covers and how to claim it.',
        "<h2>Warranty</h2><p>Most products come with the brand's own warranty. The time is shown on each product.</p>"
        "<h2>How to claim</h2><ol><li>Open the order and tap <b>Claim warranty</b>.</li><li>We show the brand's service number, or collect the item for you.</li>"
        "<li>Keep your invoice: it is always in your order.</li></ol>"
        "<h2>Not covered</h2><ul><li>Damage from falls, water or misuse.</li><li>Normal wear and tear.</li></ul>"),
}


class Mart369InfoFaq(models.Model):
    _inherit = 'mart369.info.faq'

    active = fields.Boolean(default=True)
    deleted_at = fields.Datetime(string='Deleted on', copy=False)


class Mart369InfoPage(models.Model):
    _inherit = 'mart369.info.page'

    deleted_at = fields.Datetime(string='Deleted on', copy=False)
    about_boxes = fields.Text(
        string='Number boxes',
        help='About page only: one box per line, "number | words", e.g. "2-5 | day delivery". Up to 4.')

    # ------------------------------------------------------------- reading

    @api.model
    def _mart369_hidden_slugs(self):
        """Policy pages whose switch is off (Returns / Warranty) - not shown
        to customers anywhere."""
        Config = self.env['mart369.config']
        if not hasattr(Config, '_mart369_returns_rules'):
            return set()
        hidden = set()
        if not Config._mart369_returns_rules()['on']:
            hidden.add('return-policy')
        if not Config._mart369_warranty_rules()['on']:
            hidden.add('warranty-policy')
        return hidden

    @api.model
    def _desk_check(self):
        if not (self.env.user.has_group('base.group_system')
                or self.env.user.has_group('website.group_website_designer')):
            raise UserError(self.env._('You may not change the shop pages.'))

    @api.model
    def _faq_page(self):
        page = self.sudo().with_context(active_test=False).search([('kind', '=', 'faqs')], limit=1)
        if not page:
            page = self.sudo().create({'name': 'Help', 'slug': 'faqs', 'kind': 'faqs', 'column': 'help'})
        return page

    @api.model
    def _boxes(self, text):
        out = []
        for line in (text or '').splitlines():
            if '|' in line:
                num, words = line.split('|', 1)
                if num.strip() or words.strip():
                    out.append([num.strip(), words.strip()])
        return out[:4]

    @api.model
    def mart369_desk_get(self):
        """The whole screen as plain data."""
        self._desk_check()
        Faq = self.env['mart369.info.faq'].sudo().with_context(active_test=False)
        Page = self.sudo().with_context(active_test=False)
        faq_page = self._faq_page()
        faqs = Faq.search([('page_id', '=', faq_page.id), ('deleted_at', '=', False)])
        rules = Page.search([('column', '=', 'policies'), ('deleted_at', '=', False)])
        about = Page.search([('slug', '=', 'about')], limit=1)
        trash = []
        for f in Faq.search([('deleted_at', '!=', False)], order='deleted_at desc'):
            trash.append({'kind': 'help', 'id': f.id, 'title': f.question,
                          'at': fields.Datetime.to_string(f.deleted_at)})
        for p in Page.search([('deleted_at', '!=', False)], order='deleted_at desc'):
            trash.append({'kind': 'legal', 'id': p.id, 'title': p.name,
                          'at': fields.Datetime.to_string(p.deleted_at)})
        return {
            'limit': int(self.env['ir.config_parameter'].sudo().get_param(LIMIT_PARAM, 500) or 500),
            'faqs': [{'id': f.id, 'q': f.question or '', 'a': html2plaintext(f.answer or '').strip(),
                      'on': f.active} for f in faqs],
            'legal': [{'id': p.id, 't': p.name or '', 's': p.summary or '', 'h': p.body or '',
                       'on': p.active, 'slug': p.slug,
                       'u': fields.Date.to_string(p.write_date.date()) if p.write_date else ''} for p in rules],
            'about': {'id': about.id, 's': about.summary or '',
                      't': html2plaintext(about.body or '').strip(),
                      'boxes': self._boxes(about.about_boxes)} if about else None,
            'trash': trash,
            'trashDays': TRASH_DAYS,
        }

    # ------------------------------------------------------------- writing

    @api.model
    def _records(self, kind, ids):
        model = 'mart369.info.faq' if kind == 'help' else 'mart369.info.page'
        return self.env[model].sudo().with_context(active_test=False).browse([int(i) for i in ids]).exists()

    @api.model
    def mart369_desk_save_faq(self, vals):
        self._desk_check()
        q = (vals.get('q') or '').strip()
        a = (vals.get('a') or '').strip()
        limit = int(self.env['ir.config_parameter'].sudo().get_param(LIMIT_PARAM, 500) or 500)
        if not q:
            raise UserError(self.env._('Write the question first.'))
        if len(q) > 120 or len(a) > limit:
            raise UserError(self.env._('Too long - shorten it, then Save.'))
        html = ''.join('<p>%s</p>' % line.replace('&', '&amp;').replace('<', '&lt;')
                       for line in a.split('\n') if line.strip())
        Faq = self.env['mart369.info.faq'].sudo().with_context(active_test=False)
        record = Faq.browse(int(vals['id'])).exists() if vals.get('id') else Faq
        if record:
            record.write({'question': q, 'answer': html})
        else:
            page = self._faq_page()
            last = max(page.with_context(active_test=False).faq_ids.mapped('sequence') or [0])
            Faq.create({'page_id': page.id, 'question': q, 'answer': html, 'sequence': last + 10})
        return self.mart369_desk_get()

    @api.model
    def mart369_desk_save_page(self, vals):
        self._desk_check()
        t = (vals.get('t') or '').strip()
        if not t:
            raise UserError(self.env._('Give the page a name.'))
        Page = self.sudo().with_context(active_test=False)
        record = Page.browse(int(vals['id'])).exists() if vals.get('id') else Page
        data = {'name': t, 'summary': (vals.get('s') or '').strip(), 'body': vals.get('h') or ''}
        if record:
            record.write(data)
        else:
            base = ''.join(c if c.isalnum() else '-' for c in t.lower()).strip('-') or 'rules'
            slug, n = base, 2
            while Page.search_count([('slug', '=', slug)]):
                slug, n = '%s-%s' % (base, n), n + 1
            last = max(Page.search([('column', '=', 'policies')]).mapped('sequence') or [0])
            Page.create(dict(data, slug=slug, column='policies', kind='page', sequence=last + 10))
        return self.mart369_desk_get()

    @api.model
    def mart369_desk_save_about(self, vals):
        self._desk_check()
        about = self.sudo().with_context(active_test=False).search([('slug', '=', 'about')], limit=1)
        if not about:
            about = self.sudo().create({'name': 'About {shop name}', 'slug': 'about', 'column': 'company'})
        text = (vals.get('t') or '').strip()
        html = ''.join('<p>%s</p>' % line.replace('&', '&amp;').replace('<', '&lt;')
                       for line in text.split('\n') if line.strip())
        boxes = '\n'.join('%s | %s' % (n, w) for n, w in (vals.get('boxes') or [])[:4]
                          if (n or '').strip() or (w or '').strip())
        about.write({'summary': (vals.get('s') or '').strip(), 'body': html, 'about_boxes': boxes})
        return self.mart369_desk_get()

    @api.model
    def mart369_desk_order(self, kind, ids):
        self._desk_check()
        for n, record in enumerate(self._records(kind, ids)):
            record.sequence = (n + 1) * 10
        return self.mart369_desk_get()

    @api.model
    def mart369_desk_show(self, kind, record_id, on):
        self._desk_check()
        self._records(kind, [record_id]).write({'active': bool(on)})
        return self.mart369_desk_get()

    @api.model
    def mart369_desk_delete(self, kind, ids):
        """To the Trash: hidden from the shop, gone for good after 30 days."""
        self._desk_check()
        self._records(kind, ids).write({'active': False, 'deleted_at': fields.Datetime.now()})
        return self.mart369_desk_get()

    @api.model
    def mart369_desk_restore(self, kind, record_id):
        self._desk_check()
        self._records(kind, [record_id]).write({'active': True, 'deleted_at': False})
        return self.mart369_desk_get()

    @api.model
    def mart369_desk_empty(self, kind):
        """Empty the Trash now - for good."""
        self._desk_check()
        model = 'mart369.info.faq' if kind == 'help' else 'mart369.info.page'
        self.env[model].sudo().with_context(active_test=False).search([('deleted_at', '!=', False)]).unlink()
        return self.mart369_desk_get()

    @api.model
    def mart369_desk_set_limit(self, limit):
        self._desk_check()
        limit = int(limit or 500)
        if limit not in (100, 200, 300, 500, 800):
            raise UserError(self.env._('Choose one of the answer lengths offered.'))
        self.env['ir.config_parameter'].sudo().set_param(LIMIT_PARAM, limit)
        return self.mart369_desk_get()

    # ------------------------------------------------------------ the rest

    @api.model
    def _mart369_trash_gc(self):
        """Daily: whatever has been in the Trash for 30 days goes for good."""
        before = fields.Datetime.now() - timedelta(days=TRASH_DAYS)
        for model in ('mart369.info.faq', 'mart369.info.page'):
            self.env[model].sudo().with_context(active_test=False).search(
                [('deleted_at', '!=', False), ('deleted_at', '<', before)]).unlink()

    @api.model
    def _mart369_seed_starter(self):
        """Starter words, only where a part is still empty - never over the
        shop's own words."""
        page = self._faq_page()
        if not page.with_context(active_test=False).faq_ids:
            for n, (q, a) in enumerate(STARTER_FAQS):
                self.env['mart369.info.faq'].sudo().create({
                    'page_id': page.id, 'question': q, 'answer': '<p>%s</p>' % a, 'sequence': (n + 1) * 10})
        Page = self.sudo().with_context(active_test=False)
        for slug, html in STARTER_RULES.items():
            rule = Page.search([('slug', '=', slug)], limit=1)
            if rule and not html2plaintext(rule.body or '').strip():
                rule.body = html
        for slug, (name, summary, html) in STARTER_POLICY_PAGES.items():
            if not Page.search_count([('slug', '=', slug)]):
                last = max(Page.search([('column', '=', 'policies')]).mapped('sequence') or [0])
                Page.create({'name': name, 'slug': slug, 'summary': summary, 'body': html,
                             'column': 'policies', 'kind': 'page', 'sequence': last + 10})
        about = Page.search([('slug', '=', 'about')], limit=1)
        if about:
            vals = {}
            if not (about.summary or '').strip():
                vals['summary'] = STARTER_ABOUT[0]
            if not html2plaintext(about.body or '').strip():
                vals['body'] = STARTER_ABOUT[1]
            if not (about.about_boxes or '').strip():
                vals['about_boxes'] = STARTER_ABOUT[2]
            if vals:
                about.write(vals)
