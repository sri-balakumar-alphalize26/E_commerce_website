"""The bill, the delivery rules, serviceability and the slots.

All public: a shopper fills a basket, checks a pincode and sees a total long
before they sign in, and the app has always let them.

The one that matters is POST /369mart/cart/bill. Until now the browser decided
what it owed; from here the server does, and mart369_order will place an order
by asking this same code rather than trusting a number the app sends.
"""

import logging

from odoo import http
from odoo.http import request

from odoo.addons.mart369.controllers.public import _PUBLIC_JSON

_logger = logging.getLogger(__name__)

# The bill is a POST because a basket is too big for a query string, but it
# changes nothing, so it stays on the read-only cursor.
_PUBLIC_POST = dict(_PUBLIC_JSON, methods=['POST'])


class Mart369CartApi(http.Controller):

    def _body(self):
        try:
            data = request.get_json_data()
        except Exception:  # noqa: BLE001 - an empty or broken body is just {}
            data = None
        return data if isinstance(data, dict) else {}

    def _cached(self, payload):
        config = request.env['mart369.config'].sudo()._get()
        return request.make_json_response(payload, headers=[
            ('Cache-Control', 'public, max-age=%d' % max(config.cache_seconds or 0, 0)),
        ])

    # ---------------------------------------------------------- the rules

    @http.route('/369mart/cart/rules', **_PUBLIC_JSON)
    def rules(self, **kwargs):
        """CART_RULES and COUPONS, as the cart page and offers page want them.

        Shape: {"rules": {"quick": {...}, "all": {...}}, "coupons": [...]}
        """
        Rule = request.env['mart369.delivery.rule'].sudo()
        Coupon = request.env['mart369.coupon'].sudo()
        quick_on = request.env['mart369.cart'].sudo()._mart369_quick_on(request.env.company)
        return self._cached({
            'rules': {mode: rule._mart369_serialize()
                      for mode, rule in Rule._mart369_rules().items()
                      if quick_on or mode != 'quick'},
            'quickOn': quick_on,
            'couponsOn': request.env['mart369.config'].sudo()._mart369_coupons_on(),
            'coupons': [c._mart369_serialize() for c in Coupon.search([])
                        if c._mart369_live()],
        })

    # ----------------------------------------------------------- the bill

    @http.route('/369mart/cart/bill', **_PUBLIC_POST)
    def bill(self, **kwargs):
        """What this basket costs.

        Body: {"items": {"<product id>": qty, ...}, "coupon": "QUICK20",
               "slotFee": 49, "addressId": 42}

        `addressId` is optional. With it, each line is Quick or Express for
        that address - see `_mart369_bill` - and `modes` says which.
        """
        body = self._body()
        items = body.get('items')
        if not isinstance(items, dict):
            return request.make_json_response(
                {'ok': False, 'error': 'Send the basket as items.'}, status=400)
        try:
            slot_fee = float(body.get('slotFee') or 0.0)
        except (TypeError, ValueError):
            slot_fee = 0.0

        bill = request.env['mart369.cart'].sudo()._mart369_bill(
            items, coupon=body.get('coupon'), slot_fee=slot_fee,
            address=self._own_address(body.get('addressId')))
        bill['ok'] = True
        return request.make_json_response(bill)

    def _own_address(self, address_id):
        """The signed-in customer's own address, or nothing.

        Someone else's id - or any id from a guest - is quietly ignored rather
        than refused: the bill still adds up, it just cannot say which items
        are Quick where. Placing the order checks the address properly.
        """
        Partner = request.env['res.partner']
        user = request.env.user
        if not address_id or user._is_public():
            return Partner.browse()
        try:
            address = Partner.sudo().browse(int(address_id)).exists()
        except (TypeError, ValueError):
            return Partner.browse()
        if not address or address.parent_id != user.partner_id:
            return Partner.browse()
        return address

    # ------------------------------------------------------- the badges

    # A page of cards is a few dozen products; more than this is not a page.
    BADGES_MAX = 200

    @http.route('/369mart/delivery/badges', **_PUBLIC_JSON)
    def badges(self, ids=None, address=None, pin=None, **kwargs):
        """Quick or Express, and who sells it, for each product on a page.

        ?ids=41,42,v123&address=<id>&pin=<pincode>

        `address` counts only when it is the signed-in customer's own
        (`_own_address`); `pin` is for a guest who only typed a pincode.
        Shape: {"ok": true, "sellers": bool,
                "badges": {"41": {"mode": "quick", "eta": "...", "seller": {...}}}}
        """
        keys = [k.strip() for k in (ids or '').split(',') if k.strip()][:self.BADGES_MAX]
        answer = request.env['mart369.cart'].sudo()._mart369_badges(
            keys, address=self._own_address(address), pin=(pin or '').strip()[:12])
        answer['ok'] = True
        return request.make_json_response(answer)

    # ------------------------------------------------------ serviceability

    @http.route('/369mart/serviceability', **_PUBLIC_JSON)
    def serviceability(self, pin=None, **kwargs):
        """Exactly what `demoCheck` answered, so the picker is unchanged:
        {ok: true, quick: bool, eta: str} or {ok: false, error: str}."""
        answer = request.env['mart369.service.area'].sudo()._mart369_check(pin)
        if answer.get('ok') and not request.env['mart369.cart'].sudo()._mart369_quick_on(request.env.company):
            answer.update(quick=False, needPin=False, quickOn=False)
        return request.make_json_response(answer, status=200 if answer['ok'] else 200)

    @http.route('/369mart/pincode-spot', **_PUBLIC_JSON)
    def pincode_spot(self, pin=None, **kwargs):
        """Where a pincode is, roughly, so "Pick on map" opens there:
        {known, lat, lng, place}. {known: false} when it is not on the list."""
        return request.make_json_response(
            request.env['mart369.postcode'].sudo()._mart369_spot((pin or '')[:12]))

    @http.route('/369mart/pincode-pin', **_PUBLIC_JSON)
    def pincode_pin(self, pin=None, lat=None, lng=None, **kwargs):
        """Does the typed pincode match the map pin? The address form asks
        before saving, and only warns: {known, match, km, place}."""
        try:
            lat, lng = float(lat), float(lng)
        except (TypeError, ValueError):
            return request.make_json_response({'known': False})
        answer = request.env['mart369.postcode'].sudo()._mart369_pin_check(
            (pin or '')[:12], lat, lng)
        return request.make_json_response(answer)

    # ----------------------------------------------------------- the slots

    @http.route('/369mart/slots', **_PUBLIC_JSON)
    def slots(self, **kwargs):
        """{"quick": [chip, ...], "all": [chip, ...]} - the shape useSlots()
        built from the browser clock."""
        # 13 Nov 2026: per company, slots can be switched off - then the
        # checkout offers no slot at all ("on": false) rather than made-up ones.
        Slot = request.env['mart369.delivery.slot'].sudo()
        on = Slot._mart369_slots_on(request.env.company)
        data = Slot._mart369_slots() if on else {'quick': [], 'all': []}
        data['on'] = on
        data['quickOn'] = request.env['mart369.cart'].sudo()._mart369_quick_on(request.env.company)
        if not data['quickOn']:
            data['quick'] = []
        return request.make_json_response(data)
