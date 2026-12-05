"""Category pages and the search box.

Same shape as mart369_home's endpoints - type='http' answering a bare JSON body,
public and cached - because the app fetches them the same way.

What these routes deliberately do **not** return is facet counts.
`useProductFilters` in components/home/Browse.jsx already builds the brand
counts and the price range from the list it is given, and runs every filter and
all five sorts in the browser. So each card carries its own attribute values
(`facets`: Type, Brand, RAM...) and the attribute chips are counted the same
way; sending counts from here would mean rewriting that hook.
"""

import logging

from odoo import fields, http
from odoo.http import request

from odoo.addons.mart369.controllers.public import _PUBLIC_JSON

_logger = logging.getLogger(__name__)

# The typeahead under the search box shows eight rows (SearchOverlay.jsx).
SUGGEST_LIMIT = 8
# A category page is long but finite; the app filters client-side from here.
BROWSE_LIMIT = 240
SEARCH_LIMIT = 500
# How many matches are ranked before cutting down to one of the limits above.
SEARCH_POOL = 500
# Enough for any real search, and a bound on how long the query can get.
SEARCH_MAX_WORDS = 6

# /369mart/search counts what was searched for, so it cannot run on Odoo's
# read-only cursor the way the rest of these routes do. Everything else about it
# is identical to the public feed.
_PUBLIC_COUNTING = dict(_PUBLIC_JSON, readonly=False)

# Recent searches belong to one customer, so they need a session.
_MINE = {
    'type': 'http', 'auth': 'user', 'csrf': False, 'sitemap': False,
}
_MINE_GET = dict(_MINE, methods=['GET'])
_MINE_POST = dict(_MINE, methods=['POST'])
_MINE_DELETE = dict(_MINE, methods=['DELETE'])


class Mart369CatalogApi(http.Controller):

    # --------------------------------------------------------------- helpers

    def _cached(self, payload):
        """Answer with the same cache window the home feed uses, but never
        past the next moment a price changes.

        A deal opening at midnight would otherwise be served from a copy
        cached at ten to, so the card says the old price while the cart -
        which is never cached - already charges the new one. The customer is
        shown two numbers and believes the smaller one.
        """
        config = request.env['mart369.config'].sudo()._get()
        max_age = max(config.cache_seconds or 0, 0)
        if 'mart369.deal' in request.env:
            max_age = request.env['mart369.deal'].sudo()._mart369_cache_seconds(max_age)
            if not max_age:
                return request.make_json_response(payload, headers=[('Cache-Control', 'no-store')])
            edge = request.env['mart369.deal'].sudo()._mart369_next_edge()
            if edge:
                seconds = (edge - fields.Datetime.now()).total_seconds()
                # A floor of a second: zero would mean "never cache", and a
                # deal starting this instant should not switch caching off
                # for the request that happens to straddle it.
                max_age = max(1, min(max_age, int(seconds)))
        return request.make_json_response(payload, headers=[
            ('Cache-Control', 'public, max-age=%d' % max_age),
        ])

    def _cards(self, templates, mode_key=None):
        """Product cards, priced and signalled in one pass for the whole page.

        `mode_key='own'` lets each product say for itself - Express when it has
        a delivery time, as the product page and the cart decide - rather than
        one mode for the whole page."""
        mixin = request.env['mart369.serializable'].sudo()
        templates = templates.sudo()
        price_ctx = mixin._price_context_for(templates)
        mixin._mart369_load_stock(templates)
        return [mixin._serialize_product(
                    t, None, price_ctx,
                    ('all' if t.mart_delivery_text else 'quick') if mode_key == 'own' else mode_key)
                for t in templates]

    def _category(self, slug):
        """A category by its app address, or an empty recordset."""
        return request.env['product.public.category'].sudo().search(
            [('mart_slug', '=', slug), ('mart_in_app', '=', True)], limit=1)

    def _missing(self, what, value):
        return request.make_json_response(
            {'error': 'not_found', what: value}, status=404)

    # ------------------------------------------------------------ the tree

    @http.route('/369mart/catalog', **_PUBLIC_JSON)
    def catalog(self, **kwargs):
        """Every category the app shows, with its sub-categories.

        Shape: {"categories": [{slug, name, mode, tone, accent, blurb,
                                subs: [{slug, name, ...}]}]}
        matching CATALOG in components/home/catalog.js.
        """
        Category = request.env['product.public.category'].sudo()
        tops = Category.search([
            ('mart_in_app', '=', True), ('parent_id', '=', False),
        ], order='sequence, id')
        return self._cached({
            'categories': [c._mart369_serialize() for c in tops],
            # Every page loads this one, and every page prints prices.
            'currency': request.env['mart369.serializable'].sudo()
                                                           ._mart369_shop_currency(),
        })

    # ------------------------------------------------------ a category page

    @http.route(['/369mart/browse/<string:slug>',
                 '/369mart/browse/<string:slug>/<string:sub>'], **_PUBLIC_JSON)
    def browse(self, slug, sub=None, **kwargs):
        """The products of one category, or of one sub-category.

        Shape: {"category": {...}, "items": [card, ...]}. A category with no
        products still answers 200 with an empty list - "Launching soon" is a
        real state, not an error.
        """
        category = self._category(slug)
        if not category:
            return self._missing('category', slug)

        shown = category
        if sub:
            shown = self._category(sub)
            if not shown or shown.parent_id != category:
                return self._missing('sub', sub)

        templates = request.env['product.template'].sudo().search(
            shown._mart369_product_domain(), limit=BROWSE_LIMIT)
        return self._cached({
            'category': category._mart369_serialize(),
            'sub': shown._mart369_serialize(with_subs=False) if sub else None,
            # Each product for itself: a category no longer has a storefront.
            'items': self._cards(templates, 'own'),
        })

    # ---------------------------------------------------------- the search

    def _search_domain(self, q):
        """Name, brand, pack size or category - what a shopper would type.

        Every word has to match, in any order and in any of those places, so
        "switch tp-link" finds "TP-Link 8-Port Switch"."""
        domain = request.env['product.template'].sudo()._mart369_listed_domain()
        for word in q.split()[:SEARCH_MAX_WORDS]:
            domain = domain + [
                '|', '|', '|',
                ('name', 'ilike', word),
                ('mart_brand', 'ilike', word),
                ('mart_unit_text', 'ilike', word),
                ('public_categ_ids.name', 'ilike', word),
            ]
        return domain

    def _search_rank(self, template, q):
        """Lower is better: the name starts with what was typed, then a word in
        the name does, then it is somewhere in the name, then the match was on
        the brand, pack size or category."""
        name = (template.name or '').lower()
        if name.startswith(q):
            return 0
        if ' ' + q in ' ' + name:
            return 1
        if all(word in name for word in q.split()):
            return 2
        return 3

    def _search(self, q, limit):
        q = ' '.join((q or '').lower().split())
        if not q:
            return request.env['product.template'].browse()
        # Ranked from a wider pool than is shown: the limit alone would keep the
        # first names alphabetically and only then put the best ones first.
        found = request.env['product.template'].sudo().search_fetch(
            self._search_domain(q), ['name'], limit=max(limit, SEARCH_POOL))
        # sorted() keeps Odoo's own order among products that rank the same.
        return found.sorted(key=lambda t: self._search_rank(t, q))[:limit]

    def _suggestions(self, templates):
        """The rows under the search box, priced in one pass."""
        mixin = request.env['mart369.serializable'].sudo()
        templates = templates.sudo()
        price_ctx = mixin.with_context(mart369_prices_only=True)._price_context_for(templates)
        mixin._mart369_load_stock(templates)
        return [mixin._serialize_suggestion(t, price_ctx) for t in templates]

    @http.route('/369mart/search', **_PUBLIC_COUNTING)
    def search(self, q=None, **kwargs):
        """Search results. Also what makes Trending true."""
        templates = self._search(q, SEARCH_LIMIT)
        items = self._cards(templates)
        # Counted after the search, never before: a term that found nothing is
        # worth recording too, but only as the gap it is.
        request.env['mart369.search.term'].sudo()._mart369_record(q, len(items))
        return self._cached({'q': (q or '').strip(), 'items': items})

    @http.route('/369mart/search/suggest', **_PUBLIC_JSON)
    def suggest(self, q=None, **kwargs):
        """The eight rows under the search box as someone types.

        Not counted: every keystroke would arrive here, so counting would make
        "coff" as trending as "coffee".
        """
        templates = self._search(q, SUGGEST_LIMIT)
        # How many there are in all, for the "See all" line above the rows.
        total = request.env['product.template'].sudo().search_count(
            self._search_domain(' '.join(q.lower().split()))) if templates else 0
        return self._cached({'q': (q or '').strip(), 'total': total,
                             'items': self._suggestions(templates)})

    @http.route('/369mart/search/trending', **_PUBLIC_JSON)
    def trending(self, **kwargs):
        """Shape: {"trending": ["coffee beans", ...]} - the app prints these
        as they are, so they are already normalised."""
        return self._cached({
            'trending': request.env['mart369.search.term'].sudo()._mart369_trending(),
        })


    # ------------------------------------------------ products by id, offers

    @http.route('/369mart/products', **_PUBLIC_JSON)
    def products(self, ids=None, **kwargs):
        """Cards for a list of ids: /369mart/products?ids=12,40,7

        The app keeps ids in the browser - the basket, the wishlist, recently
        viewed - and on a cold load it knows nothing else about them. Without
        this it has to ask for each one separately, and a twenty line basket
        becomes twenty requests for twenty full product pages.

        Ids that no longer exist, or were never published, are simply absent
        from the answer. That is the point: the app draws what comes back and
        nothing else, so a product that has gone away leaves a gap rather than
        a stale card.
        """
        mixin = request.env['mart369.serializable'].sudo()
        parsed = [mixin._mart369_parse_key(i) for i in (ids or '').split(',')]
        parsed = [p for p in parsed if p][:BROWSE_LIMIT]
        if not parsed:
            return self._cached({'ok': True, 'items': []})
        # Plain numbers are products, 'v123' a chosen variant (a basket line
        # or a shared link to one colour).
        templates = request.env['product.template'].sudo().search([
            ('id', 'in', [i for kind, i in parsed if kind == 'template']),
            ('is_published', '=', True),
        ])
        variants = mixin._mart369_published_variants(
            [i for kind, i in parsed if kind == 'variant'])
        return self._cached({'ok': True, 'items': self._cards(templates)
                             + mixin._serialize_variants(variants)})

    @http.route('/369mart/offers', **_PUBLIC_JSON)
    def offers(self, **kwargs):
        """Everything on offer, biggest saving first, plus the coupons.

        Shape: {"deals": [card, ...], "coupons": [...]} - what the offers page
        shows. Two things count as on offer, and both have to, or the page
        contradicts the cards it is made of:

        * a product a live `mart369.deal` names - the price is cut by the
          pricer, and nothing is written to the product, so no stored column
          would ever find it;
        * a product hand-priced below its own compare price, which is how the
          shop did offers before deals existed.

        Ordered by the saving either way, the same ranking the "Biggest
        savings" home row uses, so the two agree.
        """
        Template = request.env['product.template'].sudo()
        listed = Template._mart369_listed_domain()

        on_deal = Template.browse()
        if 'mart369.deal' in request.env:
            wanted = request.env['mart369.deal'].sudo()._mart369_product_ids()
            if wanted:
                on_deal = Template.search([('id', 'in', wanted)] + listed)

        # Only deals from the Deals desk (5 Dec 2026): with every deal switched
        # off the page is empty. A product priced under its own M.R.P. still
        # shows its "% OFF" on its card everywhere - it is just not an offer.
        deals = on_deal
        # Ranked on what a shopper actually saves, which for a deal is only
        # knowable by pricing it - the whole point of the pricer.
        priced = request.env['mart369.serializable'].sudo()._price_context_for(deals)

        def saving(tmpl):
            entry = priced.get(tmpl.id) or {}
            price = entry.get('price') or tmpl.list_price or 0.0
            was = entry.get('mrp') or 0.0
            return (was - price) / was if was > price > 0 else 0.0

        deals = deals.sorted(key=saving, reverse=True)[:BROWSE_LIMIT]
        payload = {'deals': self._cards(deals), 'endsAt': None}
        # What the page's timer counts down to: the first real deal end among
        # the products shown. None when nothing shown has one (hand-priced
        # products and open-ended deals), and the page then shows no timer.
        # UTC with a Z, so the browser does not read it as its own local time.
        if 'mart369.deal' in request.env:
            payload['dealNames'] = request.env['mart369.deal'].sudo()._mart369_names_for(deals.ids)
            end = request.env['mart369.deal'].sudo()._mart369_soonest_end(deals.ids)
            if end:
                payload['endsAt'] = end.strftime('%Y-%m-%dT%H:%M:%SZ')
        # The cart module owns coupons; offers only borrows them to show. Same
        # live-window filter /369mart/cart/rules uses, so the two never disagree.
        if 'mart369.coupon' in request.env:
            Coupon = request.env['mart369.coupon'].sudo()
            payload['coupons'] = [c._mart369_serialize() for c in Coupon.search([])
                                  if c._mart369_live()]
        # Never cached (5 Dec 2026): a deal saved in the backend is on this
        # page at the next refresh, not a minute later.
        return request.make_json_response(payload, headers=[('Cache-Control', 'no-store')])

    # -------------------------------------------------- my recent searches

    def _me(self):
        return request.env.user.partner_id

    def _recent(self, found):
        return request.make_json_response({'ok': True, 'recent': found})

    @http.route('/369mart/search/recent', **_MINE_GET)
    def recent(self, **kwargs):
        return self._recent(self._me()._mart369_recent_list())

    @http.route('/369mart/search/recent', **_MINE_POST)
    def recent_add(self, **kwargs):
        try:
            body = request.get_json_data()
        except Exception:  # noqa: BLE001 - an empty or broken body is a 400
            body = None
        term = (body or {}).get('q') if isinstance(body, dict) else None
        if not term:
            return request.make_json_response(
                {'ok': False, 'error': 'Send the search text as q.'}, status=400)
        return self._recent(self._me()._mart369_recent_add(term))

    @http.route('/369mart/search/recent', **_MINE_DELETE)
    def recent_clear(self, **kwargs):
        return self._recent(self._me()._mart369_recent_clear())
