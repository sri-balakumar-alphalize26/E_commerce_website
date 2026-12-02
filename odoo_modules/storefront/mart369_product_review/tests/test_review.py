"""Product review: a new product waits for a reviewer before it is in the shop.

Draft -> (send) -> Missing info or To check -> (Put in shop) -> In shop.
Only a reviewer puts things in the shop, photos are marked good or bad, and
questions go back and forth with a notice to the other person.
"""

import base64
import io

from PIL import Image

from odoo.exceptions import AccessError, UserError
from odoo.tests import TransactionCase, tagged


def picture():
    out = io.BytesIO()
    Image.new('RGB', (8, 8), 'red').save(out, 'PNG')
    return base64.b64encode(out.getvalue())


@tagged('post_install', '-at_install')
class TestMart369ProductReview(TransactionCase):

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        # Keep test pictures in the database.
        cls.env['ir.config_parameter'].sudo().set_param('ai369_image_server.enabled', 'False')
        cls.config = cls.env['mart369.config']._get()
        cls.config.write({'review_required': True, 'require_price': False,
                          'require_image': False, 'require_stock': False})
        Users = cls.env['res.users'].with_context(no_reset_password=True)
        cls.reviewer = Users.create({
            'name': 'Lisa Reviewer', 'login': 'review_lisa',
            'group_ids': [(6, 0, [cls.env.ref('base.group_user').id,
                                  cls.env.ref('mart369_product_review.group_reviewer').id])]})
        cls.uploader = Users.create({
            'name': 'Alex Uploader', 'login': 'review_alex',
            'group_ids': [(6, 0, [cls.env.ref('base.group_user').id,
                                  cls.env.ref('website.group_website_designer').id])]})
        cls.Template = cls.env['product.template']
        cls.tracks = 'free_qty' in cls.env['product.product']._fields

    def _product(self, name='Desk Lamp', **vals):
        return self.Template.create(dict({'name': name, 'list_price': 10}, **vals))

    def _sent(self, **vals):
        product = self._product(**vals)
        product.with_user(self.uploader).mart369_review_send()
        return product

    def _notices(self, user):
        return self.env['mart369.product.review.notice'].search(
            [('user_id', '=', user.id), ('personal', '=', True)])

    def test_new_product_waits(self):
        """A new product is hidden and not sent yet; sending it puts it in To check."""
        product = self._product()
        self.assertFalse(product.is_published)
        self.assertEqual(product.review_state, 'draft')
        product.with_user(self.uploader).mart369_review_send()
        self.assertEqual(product.review_state, 'pending')

    def test_cards_in_bulk_match_one_by_one(self):
        """The batch builder gives the same list lines as building them one by one."""
        products = self._sent(name='Bulk A') | self._sent(name='Bulk B')
        bulk = products._mart369_review_cards()
        single = [p._mart369_review_card() for p in products]
        for b, s in zip(bulk, single):
            for key in ('id', 'state', 'photos', 'uploader'):
                self.assertEqual(b[key], s[key], key)
            self.assertEqual((b['last'] or {}).get('action'), (s['last'] or {}).get('action'))

    def test_badge_red_then_green(self):
        """The dot is red with only the created line, then green with the history."""
        product = self._product()
        badge = product.mart369_review_badge()
        self.assertEqual(badge['colour'], 'red')
        self.assertEqual([r['action'] for r in badge['history']], ['created'])
        product.with_user(self.uploader).mart369_review_send()
        product.with_user(self.reviewer).mart369_review_put_in_shop()
        badge = product.mart369_review_badge()
        self.assertEqual(badge['colour'], 'green')
        actions = [r['action'] for r in badge['history']]
        self.assertEqual(actions[0], 'put_in_shop')
        self.assertEqual(actions[-1], 'created')

    def test_price_switch(self):
        """With a price required, a free item is Missing info until it gets a price."""
        self.config.require_price = True
        product = self._sent(list_price=0)
        self.assertEqual(product.review_state, 'not_ready')
        self.assertIn('No Sales Price yet', product.ready_problems)
        product.list_price = 10
        self.assertEqual(product.review_state, 'pending')

    def test_only_reviewer_puts_in_shop(self):
        """The uploader cannot put an item in the shop; the reviewer can."""
        product = self._sent()
        with self.assertRaises(AccessError):
            product.with_user(self.uploader).mart369_review_put_in_shop()
        product.with_user(self.reviewer).mart369_review_put_in_shop()
        self.assertEqual(product.review_state, 'live')
        self.assertTrue(product.is_published)

    def test_no_publish_by_hand(self):
        """Switching Show in store on by hand, before a check, is refused."""
        product = self._sent()
        with self.assertRaises(UserError):
            product.write({'is_published': True})

    def test_photos(self):
        """Every photo needs good or bad first; bad hides it, back restores it."""
        product = self._sent()
        photo = self.env['product.image'].create(
            {'name': 'Side', 'image_1920': picture(), 'product_tmpl_id': product.id})
        self.assertEqual(photo.review_status, 'todo')
        with self.assertRaises(UserError):
            product.with_user(self.reviewer).mart369_review_put_in_shop()
        product.with_user(self.reviewer).mart369_review_photo(photo.id, 'bad')
        self.assertFalse(photo.active)
        self.assertNotIn(photo, product.product_template_image_ids)
        product.with_user(self.reviewer).mart369_review_photo(photo.id, 'back')
        self.assertTrue(photo.active)
        self.assertEqual(photo.review_status, 'good')
        self.assertIn(photo, product.product_template_image_ids)

    def test_put_back(self):
        """One change from the History can be put back, once."""
        product = self._sent()
        photo = self.env['product.image'].create(
            {'name': 'Side', 'image_1920': picture(), 'product_tmpl_id': product.id})
        product.with_user(self.reviewer).mart369_review_photo(photo.id, 'bad')
        self.assertFalse(photo.active)
        log = product.review_log_ids.filtered(lambda l: l.action == 'photo_bad')[:1]
        self.assertTrue(log._mart369_row()['canPutBack'])
        product.with_user(self.reviewer).mart369_review_put_back(log.id)
        self.assertTrue(photo.active)
        self.assertEqual(photo.review_status, 'todo')
        self.assertTrue(log.put_back)
        self.assertFalse(log._mart369_row()['canPutBack'])
        product.write({'list_price': 20})
        log = self.env['mart369.product.review.log'].create(
            {'product_id': product.id, 'action': 'changed', 'detail': 'Selling price 10 → 20',
             'undo_data': '{"list_price": 10}'})
        product.with_user(self.reviewer).mart369_review_put_back(log.id)
        self.assertEqual(product.list_price, 10)
        with self.assertRaises(UserError):
            product.with_user(self.reviewer).mart369_review_put_back(log.id)

    def test_question_and_answer(self):
        """A question goes to the uploader, the answer back to the reviewer,
        and Put in shop clears it in the reviewer's name."""
        product = self._sent()
        note_id = product.with_user(self.reviewer).mart369_review_ask(['Price looks wrong'], '')
        note = self.env['mart369.product.review.note'].browse(note_id)
        self.assertEqual(product.review_state, 'doubt')
        self.assertEqual(note.status, 'open')
        self.assertTrue(self._notices(self.uploader))
        note.with_user(self.uploader).mart369_answer('It is right')
        self.assertEqual(note.status, 'answered')
        self.assertTrue(self._notices(self.reviewer))
        product.with_user(self.reviewer).mart369_review_put_in_shop()
        self.assertEqual(note.status, 'cleared')
        self.assertEqual(note.cleared_by, self.reviewer)

    def test_own_question_clears(self):
        """A reviewer answering their own question clears it at once, no text needed."""
        product = self._sent()
        note_id = product.with_user(self.reviewer).mart369_review_ask([], 'Check the name')
        note = self.env['mart369.product.review.note'].browse(note_id)
        note.with_user(self.reviewer).mart369_answer('')
        self.assertEqual(note.status, 'cleared')
        self.assertEqual(note.cleared_by, self.reviewer)

    def test_review_off(self):
        """With the check off, a new product goes in the shop at once, as before."""
        self.config.review_required = False
        product = self._product(is_published=True)
        self.assertTrue(product.is_published)
        self.assertEqual(product.review_state, 'live')

    def test_stock_switch(self):
        """Turning stock on moves a waiting item with no stock to Missing info,
        and leaves one already in the shop where it is."""
        if not self.tracks:
            self.skipTest('No stock on this database.')
        waiting = self._sent(is_storable=True)
        live = self._sent(name='Chair', is_storable=True)
        live.with_user(self.reviewer).mart369_review_put_in_shop()
        self.env['mart369.config']._mart369_admin_save_group('review', {'requireStock': True})
        self.assertEqual(waiting.review_state, 'not_ready')
        self.assertIn('Out of stock', waiting.ready_problems)
        self.assertEqual(live.review_state, 'live')

    def test_main_photo_bad(self):
        """A bad main photo: the first good extra photo is shown first and the
        old main is kept hidden; with no good one it stays and is flagged."""
        product = self._sent(image_1920=picture())
        self.assertEqual(product.review_main_status, 'todo')
        with self.assertRaises(UserError):
            product.with_user(self.reviewer).mart369_review_put_in_shop()
        photo = self.env['product.image'].create(
            {'name': 'Side', 'image_1920': picture(), 'product_tmpl_id': product.id})
        product.with_user(self.reviewer).mart369_review_photo(photo.id, 'good')
        product.with_user(self.reviewer).mart369_review_photo(0, 'bad')
        self.assertEqual(product.review_main_status, 'good')
        self.assertFalse(photo.active)
        self.assertEqual(photo.review_status, 'bad')
        product.with_user(self.reviewer).mart369_review_put_in_shop()
        self.assertEqual(product.review_state, 'live')

        lone = self._sent(name='Chair', image_1920=picture())
        lone.with_user(self.reviewer).mart369_review_photo(0, 'bad')
        self.assertEqual(lone.review_main_status, 'bad')
        self.assertTrue(lone.image_1920)

    def test_locked_live_photo(self):
        """On a live item with a new photo, the photo already in the shop is locked."""
        product = self._sent()
        old = self.env['product.image'].create(
            {'name': 'Old', 'image_1920': picture(), 'product_tmpl_id': product.id})
        product.with_user(self.reviewer).mart369_review_photo(old.id, 'good')
        product.with_user(self.reviewer).mart369_review_put_in_shop()
        self.env['product.image'].create(
            {'name': 'New', 'image_1920': picture(), 'product_tmpl_id': product.id})
        self.assertTrue(product.review_new_photo)
        with self.assertRaises(UserError):
            product.with_user(self.reviewer).mart369_review_photo(old.id, 'bad')

    def test_last_action_on_card(self):
        """Each queue card shows the latest step on the item."""
        product = self._sent()
        product.with_user(self.reviewer).mart369_review_ask(['Is the price right?'], '')
        last = product.with_user(self.reviewer)._mart369_review_card()['last']
        self.assertEqual(last['action'], 'asked')
        self.assertEqual(last['who'], 'You')

    def test_dashboard_per_hour(self):
        """Checks per hour counts this person's checks today."""
        for name in ('Cup', 'Plate'):
            self._sent(name=name).with_user(self.reviewer).mart369_review_put_in_shop()
        logs = self.env['mart369.product.review.log'].search([('user_id', '=', self.reviewer.id)])
        hours = logs._mart369_per_hour(self.reviewer)
        self.assertEqual(sum(n for _h, n in hours), 2)
        self.assertEqual(len(hours), 1)

    def test_old_products_sent_and_undone(self):
        """Old shop items go to To check but stay in the shop; only the Owner
        may send them; undo within 10 minutes puts unchecked ones back."""
        old = self.Template.with_context(mart369_review_system=True).create(
            {'name': 'Old Kettle', 'list_price': 20, 'is_published': True, 'review_state': 'live'})
        with self.assertRaises(AccessError):
            self.Template.with_user(self.reviewer).mart369_review_send_old()
        status = self.Template.mart369_review_send_old()
        self.assertEqual(old.review_state, 'pending')
        self.assertTrue(old.is_published, 'it stays in the shop while it is checked')
        self.assertTrue(status['undoUntil'])
        self.Template.mart369_review_undo_old()
        self.assertEqual(old.review_state, 'live')
        self.assertFalse(old.review_old)
