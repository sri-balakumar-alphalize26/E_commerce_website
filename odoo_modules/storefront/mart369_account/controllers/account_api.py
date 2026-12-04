"""The account routes.

Same shape as every other 369 Mart controller: type='http' answering bare JSON,
called by the storefront's own server, failures as {ok: false, error, field?}.

Everything here is one customer's own data, so every route resolves through
`_me()` and nothing takes an id that is not checked against it. A review, an
invite, a scratch card and a wishlist row are all found *within* the signed-in
customer's records rather than found and then checked - so a guessed id is
simply not there, and answers 404 rather than confirming it exists.
"""

import logging
from urllib.parse import urlsplit

from odoo import http
from odoo.exceptions import UserError
from odoo.http import request

_logger = logging.getLogger(__name__)

# The shop's public address comes from one setting, the order link's
# (mart369_support), so an invite and a tracking link never disagree.
TRACK_PARAM = 'mart369_support.track_url'
SHOP_SITE = 'https://shop.369ai.biz'

_GET = {'type': 'http', 'auth': 'user', 'methods': ['GET'], 'csrf': False, 'sitemap': False}
_POST = {'type': 'http', 'auth': 'user', 'methods': ['POST'], 'csrf': False, 'sitemap': False}
_PATCH = {'type': 'http', 'auth': 'user', 'methods': ['PATCH'], 'csrf': False, 'sitemap': False}
_DELETE = {'type': 'http', 'auth': 'user', 'methods': ['DELETE'], 'csrf': False, 'sitemap': False}


class Mart369AccountApi(http.Controller):

    # --------------------------------------------------------------- helpers

    def _json(self, payload, status=200):
        return request.make_json_response(payload, status=status)

    def _body(self):
        try:
            data = request.get_json_data()
        except Exception:
            data = None
        return data if isinstance(data, dict) else {}

    def _mart369_site(self):
        """'https://shop.369ai.biz' - the scheme and host of the order link."""
        link = request.env['ir.config_parameter'].sudo().get_param(TRACK_PARAM) or ''
        parts = urlsplit(link)
        if parts.scheme and parts.netloc:
            return '%s://%s' % (parts.scheme, parts.netloc)
        return SHOP_SITE

    def _fail(self, error, field=None, status=400):
        payload = {'ok': False, 'error': error}
        if field:
            payload['field'] = field
        return self._json(payload, status=status)

    def _me(self):
        return request.env.user.partner_id

    def _website(self):
        """The shop a wishlist row belongs to.

        `product.wishlist.website_id` is required, and these routes are not
        website routes - there is no `request.website` to inherit one from, so
        `get_current_website()` is asked and the only website there is serves
        as the answer when it cannot say. Without this the insert fails on a
        not-null constraint, which is a 422 the storefront can do nothing with.
        """
        Website = request.env['website'].sudo()
        try:
            website = Website.get_current_website()
        except Exception:
            website = Website.browse()
        return website or Website.search([], limit=1)

    def _product(self, product_id):
        """A published product, or nothing."""
        try:
            product_id = int(product_id)
        except (TypeError, ValueError):
            return request.env['product.template'].browse()
        product = request.env['product.template'].sudo().browse(product_id).exists()
        if not product or not product.is_published:
            return request.env['product.template'].browse()
        return product

    # --------------------------------------------------------------- profile

    @http.route('/369mart/profile', **_PATCH)
    def save_profile(self, **kwargs):
        """The write the app never had.

        `onSave` is synchronous and the screen says "Saved" before this answers,
        with no error path at all - so a refusal has to be a real HTTP failure
        the caller can notice, rather than an ok body nobody reads.
        """
        ok, error = self._me()._mart369_write_profile(self._body())
        if not ok:
            message, field = error
            status = 409 if field == 'email' else 400
            return self._fail(message, field, status=status)
        return self._json(request.env.user._mart369_profile())

    # --------------------------------------------------------------- reviews

    @http.route('/369mart/reviews', **_GET)
    def reviews(self, **kwargs):
        """Every review this customer has written, keyed by product id.

        A map rather than a list because that is what the app holds: it reads
        `myReviews[p.id]`, which is also why there can only ever be one review
        per product.
        """
        rows = request.env['rating.rating'].sudo().search([
            ('res_model', '=', 'product.template'),
            ('partner_id', '=', self._me().id),
            ('consumed', '=', True),
        ])
        return self._json({
            'ok': True,
            'reviews': {str(row.res_id): row._mart369_serialize() for row in rows},
        })

    @http.route('/369mart/reviews/<int:product_id>', **_POST)
    def write_review(self, product_id, **kwargs):
        product = self._product(product_id)
        if not product:
            return self._fail('No such product.', status=404)
        body = self._body()
        try:
            stars = int(body.get('stars') or 0)
        except (TypeError, ValueError):
            stars = 0
        if not 1 <= stars <= 5:
            return self._fail('Choose a rating first.', 'stars')
        may, why = request.env['rating.rating']._mart369_may_review(self._me(), product)
        if not may:
            return self._fail(why, status=403)

        row = request.env['rating.rating']._mart369_write_review(
            self._me(), product, body)
        return self._json({
            'ok': True,
            'productId': str(product.id),
            'review': row._mart369_serialize(),
        }, status=201)

    @http.route('/369mart/reviews/product/<int:product_id>', type='http', auth='public',
                methods=['GET'], csrf=False, sitemap=False)
    def product_reviews(self, product_id, sort='helpful', stars=None, media=None,
                        verified=None, tag=None, page=1, **kwargs):
        """The product page's reviews: sorted, filtered, ten at a time, with
        the photo strip, the highlights and whether this shopper may write one."""
        product = self._product(product_id)
        if not product:
            return self._fail('No such product.', status=404)
        try:
            stars = int(stars) if stars not in (None, '') else None
            page = int(page or 1)
        except (TypeError, ValueError):
            return self._fail('Bad filter.')
        flag = lambda v: str(v or '').lower() in ('1', 'true', 'yes')  # noqa: E731
        Rating = request.env['rating.rating']
        payload = Rating._mart369_public_reviews(
            product, sort=sort, stars=stars, media=flag(media), verified=flag(verified),
            tag=(tag or '').strip() or None, page=page)
        user = request.env.user
        me = user.partner_id if user and not user._is_public() else None
        may, why = Rating._mart369_may_review(me, product)
        payload.update({'ok': True, 'canReview': may, 'reviewNote': why})
        return self._json(payload)

    @http.route('/369mart/reviews/<int:product_id>', **_DELETE)
    def drop_review(self, product_id, **kwargs):
        row = request.env['rating.rating']._mart369_review_for(
            self._me(), self._product(product_id))
        if not row:
            return self._fail('No such review.', status=404)
        row.sudo().unlink()
        return self._json({'ok': True})

    # ------------------------------------------- review photos, video, votes

    @http.route('/369mart/reviews/<int:product_id>/media', **_POST)
    def review_media(self, product_id, **kwargs):
        """Attach one photo or video to the customer's own review of this
        product. Body: {name, mime, data (base64)}. The limits in Settings >
        Reviews are checked on the server (review_media.py); the item waits
        for staff before anyone else sees it."""
        row = request.env['rating.rating']._mart369_review_for(self._me(), self._product(product_id))
        if not row:
            return self._fail('Write the review first, then add photos.', status=404)
        body = self._body()
        try:
            media = row._mart369_add_media(body.get('name'), body.get('mime'), body.get('data'))
        except UserError as exc:
            return self._fail(str(exc), 'media', status=400)
        return self._json({'ok': True, 'media': media._mart369_serialize(),
                           'review': row._mart369_serialize()}, status=201)

    @http.route('/369mart/reviews/media/<int:media_id>', **_DELETE)
    def drop_review_media(self, media_id, **kwargs):
        media = request.env['mart369.review.media'].sudo().browse(media_id).exists()
        if not media or media.rating_id.partner_id != self._me():
            return self._fail('No such photo.', status=404)
        row = media.rating_id
        media.unlink()
        return self._json({'ok': True, 'review': row._mart369_serialize()})

    @http.route('/369mart/reviews/<int:rating_id>/vote', **_POST)
    def vote_review(self, rating_id, **kwargs):
        """Helpful, or Report with a reason - once each per customer."""
        row = request.env['rating.rating'].sudo().search([
            ('id', '=', rating_id), ('res_model', '=', 'product.template'),
            ('mart369_state', '=', 'published')], limit=1)
        if not row:
            return self._fail('No such review.', status=404)
        body = self._body()
        try:
            counted = row._mart369_vote(self._me(), body.get('kind'), body.get('reason'))
        except UserError as exc:
            return self._fail(str(exc), status=400)
        return self._json({'ok': True, 'counted': counted, 'helpful': row.mart369_helpful or 0})

    @http.route('/369mart/reviews/photo/<int:media_id>', type='http', auth='public',
                methods=['GET'], csrf=False, sitemap=False)
    def review_photo(self, media_id, **kwargs):
        """A review photo or video, for anybody - but only once staff have
        approved it and only while its review is live."""
        media = request.env['mart369.review.media'].sudo().browse(media_id).exists()
        if not media or media.state != 'approved' or media.rating_id.mart369_state != 'published':
            return request.not_found()
        return request.env['ir.binary']._get_stream_from(
            media.attachment_id, 'datas').get_response(immutable=True)

    @http.route('/369mart/orders/<string:ref>/rate', **_POST)
    def rate_order(self, ref, **kwargs):
        """The order and rider rating the app kept in orderPatches."""
        order = request.env['sale.order'].sudo().search([
            ('mart369_ref', '=', ref),
            ('partner_id', '=', self._me().id),
        ], limit=1)
        if not order or order.mart369_state in (False, 'draft'):
            return self._fail('No such order.', status=404)
        if order.mart369_state != 'delivered':
            return self._fail('You can rate an order once it has arrived.', status=409)
        body = self._body()
        try:
            stars = int(body.get('stars') or 0)
        except (TypeError, ValueError):
            stars = 0
        if not 1 <= stars <= 5:
            return self._fail('Choose a rating first.', 'stars')
        row = request.env['rating.rating']._mart369_rate_order(self._me(), order, body)
        return self._json({'ok': True, 'rating': {
            'stars': int(round(row.rating)),
            'comment': row.feedback or '',
            'tags': [t for t in (row.mart369_tags or '').split(',') if t],
            'at': int(row.create_date.timestamp() * 1000) if row.create_date else None,
        }}, status=201)

    # --------------------------------------------------------- notifications

    @http.route('/369mart/notifications', **_GET)
    def notifications(self, **kwargs):
        payload = request.env['mart369.notifications']._mart369_for(self._me())
        payload['ok'] = True
        payload['prefs'] = self._me()._mart369_prefs()
        return self._json(payload)

    @http.route('/369mart/notifications/read', **_POST)
    def mark_read(self, **kwargs):
        """Mark some, or all, as read."""
        body = self._body()
        ids = body.get('ids')
        if not isinstance(ids, list):
            ids = [ids] if ids else []
        if body.get('all'):
            feed = request.env['mart369.notifications']._mart369_for(self._me())
            ids = [row['id'] for row in feed['notifications']]
        read = self._me()._mart369_add_ids('mart369_read_ids', ids)
        return self._json({'ok': True, 'read': read})

    @http.route('/369mart/notifications/dismiss', **_POST)
    def dismiss(self, **kwargs):
        body = self._body()
        ids = body.get('ids')
        if not isinstance(ids, list):
            ids = [ids] if ids else []
        if not ids:
            return self._fail('Nothing to dismiss.')
        dismissed = self._me()._mart369_add_ids('mart369_dismissed_ids', ids)
        return self._json({'ok': True, 'dismissed': dismissed})

    @http.route('/369mart/notifications/prefs', **_PATCH)
    def prefs(self, **kwargs):
        return self._json({'ok': True, 'prefs': self._me()._mart369_write_prefs(self._body())})

    # ---------------------------------------------------------------- pop-ups
    # The browser side is public/sw.js and lib/push.js in the storefront.

    @http.route('/369mart/push/key', **_GET)
    def push_key(self, **kwargs):
        """The shop's public key, which a browser needs to sign up."""
        return self._json({'ok': True, 'key': request.env['mart369.push']._mart369_public_key()})

    @http.route('/369mart/push/subscribe', **_POST)
    def push_subscribe(self, **kwargs):
        """This browser, for this customer: {endpoint, keys: {p256dh, auth}}."""
        row = request.env['mart369.push']._mart369_subscribe(
            self._me(), self._body(), device=request.httprequest.headers.get('User-Agent'))
        if not row:
            return self._fail('That is not a browser pop-up address.', 'endpoint')
        return self._json({'ok': True}, status=201)

    @http.route('/369mart/push/unsubscribe', **_POST)
    def push_unsubscribe(self, **kwargs):
        request.env['mart369.push']._mart369_unsubscribe(
            self._me(), self._body().get('endpoint'))
        return self._json({'ok': True})

    @http.route('/369mart/push/test', **_POST)
    def push_test(self, **kwargs):
        """A pop-up to every browser this customer turned them on in, now -
        "did it work?" answered on the spot rather than at the next order."""
        push = request.env['mart369.push']
        jobs = push._mart369_jobs(self._me(), {
            'id': 'n-push-test',
            'title': '369 Mart pop-ups are on',
            'body': "You'll see your order updates here, even with the shop closed.",
            'url': '/account/notifications',
        })
        if not jobs:
            return self._fail('Pop-ups are not turned on in any browser yet.', status=404)
        results = push._mart369_deliver(jobs)
        sent = sum(1 for r in results.values() if r == 'sent')
        return self._json({'ok': bool(sent), 'sent': sent, 'devices': len(jobs)})

    # -------------------------------------------------------------- referrals

    @http.route('/369mart/referrals', **_GET)
    def referrals(self, **kwargs):
        me = self._me()
        code = me.sudo()._mart369_code()
        rows = me.mart369_referral_ids
        payload = {
            'ok': True,
            'code': code,
            'link': '%s/r/%s' % (self._mart369_site(), code),
            'referrals': [row._mart369_serialize() for row in rows],
        }
        payload.update(me._mart369_referral_stats())
        return self._json(payload)

    @http.route('/369mart/referrals', **_POST)
    def invite(self, **kwargs):
        """Record an invite. The customer can only ever create an `invited` row -
        joining and ordering are claims only the server can make."""
        body = self._body()
        name = (body.get('name') or '').strip()
        if not name:
            return self._fail('Who are you inviting?', 'name')
        row = request.env['mart369.referral'].sudo().create({
            'partner_id': self._me().id,
            'name': name[:80],
            'contact': (body.get('contact') or '').strip()[:120] or False,
        })
        return self._json({'ok': True, 'referral': row._mart369_serialize()}, status=201)

    # --------------------------------------------------------------- wishlist

    @http.route('/369mart/wishlist', **_GET)
    def wishlist(self, **kwargs):
        return self._json({'ok': True, 'ids': self._mart369_wish_ids()})

    @http.route('/369mart/wishlist', **_POST)
    def wishlist_add(self, **kwargs):
        product = self._product(self._body().get('id'))
        if not product:
            return self._fail('No such product.', status=404)
        website = self._website()
        if not website:
            return self._fail('Your list is unavailable right now.', status=503)
        Wishlist = request.env['product.wishlist'].sudo()
        existing = Wishlist.search([
            ('partner_id', '=', self._me().id),
            ('product_id', '=', product.product_variant_id.id),
        ], limit=1)
        if not existing:
            Wishlist.create({
                'partner_id': self._me().id,
                'product_id': product.product_variant_id.id,
                'website_id': website.id,
            })
        return self._json({'ok': True, 'ids': self._mart369_wish_ids()}, status=201)

    @http.route('/369mart/wishlist/<int:product_id>', **_DELETE)
    def wishlist_drop(self, product_id, **kwargs):
        rows = request.env['product.wishlist'].sudo().search([
            ('partner_id', '=', self._me().id),
            ('product_id.product_tmpl_id', '=', product_id),
        ])
        if not rows:
            return self._fail('Not on your list.', status=404)
        rows.unlink()
        return self._json({'ok': True, 'ids': self._mart369_wish_ids()})

    def _mart369_wish_ids(self):
        """Template ids, newest first, as the app's `369mart.list` holds them.

        Unpublished products are dropped rather than returned: the app hides ids
        it cannot resolve anyway, and a list that silently shrinks on screen is
        worse than one that arrives already correct.
        """
        rows = request.env['product.wishlist'].sudo().search(
            [('partner_id', '=', self._me().id)], order='id desc')
        out = []
        for row in rows:
            template = row.product_id.product_tmpl_id
            if template.is_published and str(template.id) not in out:
                out.append(str(template.id))
        return out

    # ---------------------------------------------------------------- rewards

    @http.route('/369mart/rewards', **_GET)
    def rewards(self, **kwargs):
        payload = request.env['mart369.scratch']._mart369_rewards_for(self._me())
        payload['ok'] = True
        payload['enabled'] = request.env['mart369.config'].sudo()._mart369_coupons_on()
        payload['coupons'] = [
            coupon._mart369_serialize()
            for coupon in request.env['mart369.coupon'].sudo().search([])
            if coupon._mart369_live()
        ]
        return self._json(payload)

    @http.route('/369mart/rewards/<int:card_id>/scratch', **_POST)
    def scratch(self, card_id, **kwargs):
        card = request.env['mart369.scratch'].sudo().search([
            ('id', '=', card_id), ('partner_id', '=', self._me().id),
        ], limit=1)
        if not card:
            return self._fail('No such card.', status=404)
        try:
            card._mart369_scratch()
        except UserError as exc:
            return self._fail(str(exc))
        return self._json({'ok': True, 'card': card._mart369_serialize()})
