"""The product page's review list: who may review, sort, filters, the photo
strip, highlights, and the stars on product cards."""

from datetime import timedelta

from odoo import fields
from odoo.tests import tagged

from .common import Mart369AccountCase
from .test_review_features import _png
from ..models.rating_rating import NOT_A_BUYER


@tagged('post_install', '-at_install')
class TestMart369ReviewList(Mart369AccountCase):

    def setUp(self):
        super().setUp()
        self.Rating = self.env['rating.rating']
        self.config = self.env['mart369.config'].sudo()._get()
        self._n = 0

    def _shopper(self):
        self._n += 1
        return self.env['res.partner'].sudo().create({'name': 'Shopper %d' % self._n})

    def _by(self, partner, stars=5, tags=None, helpful=0, verified=False, age=0, text='Nice'):
        row = self.Rating._mart369_write_review(partner, self.quick_product, {
            'stars': stars, 'text': text, 'tags': tags or []})
        row.sudo().write({'mart369_helpful': helpful, 'mart369_verified': verified})
        if age:
            self.env.cr.execute('UPDATE rating_rating SET create_date = %s WHERE id = %s',
                                (fields.Datetime.now() - timedelta(days=age), row.id))
            row.invalidate_recordset(['create_date'])
        return row

    def _list(self, **kw):
        return self.Rating._mart369_public_reviews(self.quick_product, **kw)

    # ------------------------------------------------------- only buyers

    def test_someone_who_has_not_received_it_is_refused(self):
        self.assertTrue(self.config.review_buyers_only, 'on by default')
        self.assertEqual(self.Rating._mart369_may_review(self.partner, self.quick_product),
                         (False, NOT_A_BUYER))
        self._place()  # placed but not delivered yet
        self.assertFalse(self.Rating._mart369_may_review(self.partner, self.quick_product)[0])

    def test_a_buyer_whose_order_was_delivered_may_review(self):
        self._delivered()
        self.assertEqual(self.Rating._mart369_may_review(self.partner, self.quick_product), (True, ''))

    def test_switch_off_lets_anyone_signed_in_review(self):
        self.config.review_buyers_only = False
        self.assertTrue(self.Rating._mart369_may_review(self.partner, self.quick_product)[0])
        self.assertFalse(self.Rating._mart369_may_review(None, self.quick_product)[0], 'not signed in')

    def test_an_existing_review_can_still_be_edited(self):
        self._review()
        self.assertTrue(self.Rating._mart369_may_review(self.partner, self.quick_product)[0])

    def test_the_settings_screen_saves_the_switch(self):
        Config = self.env['mart369.config']
        self.assertIs(Config._mart369_admin_settings_groups()['reviews']['buyersOnly'], True)
        Config._mart369_admin_save_group('reviews', {'buyersOnly': False})
        self.assertFalse(self.config.review_buyers_only)

    # ------------------------------------------------------ sort, filter

    def test_sort_orders(self):
        a = self._by(self._shopper(), stars=3, helpful=1, age=3)
        b = self._by(self._shopper(), stars=5, helpful=0, age=1)
        c = self._by(self._shopper(), stars=1, helpful=7, age=2)
        ids = lambda out: [r['id'] for r in out['reviews']]  # noqa: E731
        self.assertEqual(ids(self._list()), [c.id, a.id, b.id], 'most helpful first by default')
        self.assertEqual(ids(self._list(sort='newest')), [b.id, c.id, a.id])
        self.assertEqual(ids(self._list(sort='highest')), [b.id, a.id, c.id])
        self.assertEqual(ids(self._list(sort='lowest')), [c.id, a.id, b.id])
        self.assertEqual(self._list(sort='nonsense')['sort'], 'helpful')

    def test_filters_and_counts(self):
        five = self._by(self._shopper(), stars=5, tags=['Fresh'], verified=True)
        self._by(self._shopper(), stars=5, tags=['Good value'])
        two = self._by(self._shopper(), stars=2, tags=['Damaged'])
        out = self._list(stars=5)
        self.assertEqual(out['total'], 3)
        self.assertEqual(out['counts'], {'1': 0, '2': 1, '3': 0, '4': 0, '5': 2})
        self.assertEqual(out['matched'], 2)
        self.assertEqual([r['id'] for r in self._list(verified=True)['reviews']], [five.id])
        self.assertEqual([r['id'] for r in self._list(tag='Damaged')['reviews']], [two.id])
        self.assertEqual(self._list(media=True)['reviews'], [], 'no approved photos yet')
        two.sudo().mart369_state = 'hidden'
        self.assertEqual(self._list()['total'], 2, 'hidden reviews are not counted')

    def test_paging_ten_at_a_time(self):
        for __ in range(12):
            self._by(self._shopper())
        first, second = self._list(), self._list(page=2)
        self.assertEqual((len(first['reviews']), first['hasMore']), (10, True))
        self.assertEqual((len(second['reviews']), second['hasMore']), (2, False))

    # -------------------------------------------------------- photo strip

    def test_strip_and_media_filter_only_show_approved_photos(self):
        row = self._by(self._shopper())
        waiting = row._mart369_add_media('a.png', 'image/png', _png((400, 300)))
        out = self._list()
        self.assertEqual((out['photos'], out['photoTotal']), ([], 0), 'waiting photos stay out')
        self.assertEqual(self._list(media=True)['reviews'], [])
        waiting.state = 'approved'
        out = self._list()
        self.assertEqual([(p['id'], p['reviewId']) for p in out['photos']], [(waiting.id, row.id)])
        self.assertEqual(out['photoTotal'], 1)
        self.assertEqual([r['id'] for r in self._list(media=True)['reviews']], [row.id])
        row.sudo().mart369_state = 'hidden'
        self.assertEqual(self._list()['photos'], [], 'a hidden review takes its photos with it')

    # --------------------------------------------------------- highlights

    def test_highlights_need_five_reviews_and_count_each_tag(self):
        for __ in range(3):
            self._by(self._shopper(), stars=5, tags=['Fresh', 'Well packed'])
        self._by(self._shopper(), stars=4, tags=['Fresh'])
        self.assertEqual(self._list()['highlights'], {'good': [], 'bad': []}, 'four is too few')
        self._by(self._shopper(), stars=2, tags=['Not fresh'])
        self.assertEqual(self._list()['highlights'], {
            'good': [{'tag': 'Fresh', 'count': 4}, {'tag': 'Well packed', 'count': 3}],
            'bad': [{'tag': 'Not fresh', 'count': 1}],
        })

    # ------------------------------------------------------- card stars

    def test_card_rating_is_the_published_average_and_count(self):
        self._by(self._shopper(), stars=5)
        self._by(self._shopper(), stars=4)
        hidden = self._by(self._shopper(), stars=1)
        hidden.sudo().mart369_state = 'hidden'
        signal = self.quick_product.sudo()._mart369_signal_map()[self.quick_product.id]
        self.assertEqual((signal['rating'], signal['ratingCount']), (4.5, 2))
