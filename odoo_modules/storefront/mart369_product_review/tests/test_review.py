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

    def test_price_switch(self):
        """With a price required, a free item is Missing info until it gets a price."""
        self.config.require_price = True
        product = self._sent(list_price=0)
        self.assertEqual(product.review_state, 'not_ready')
        self.assertIn('No selling price yet', product.ready_problems)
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
