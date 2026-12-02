"""POST /369mart/stock-alert {product: '41' | 'v123', phone?, country?}

Signed in: the account's own mobile. Signed out: the number the page asked
for, checked by the same mobile rule as sign-in (mart369_auth)."""

from odoo import _, http
from odoo.http import request


class Mart369StockAlertApi(http.Controller):

    def _json(self, payload, status=200):
        return request.make_json_response(payload, status=status)

    @http.route('/369mart/stock-alert', type='http', auth='public', methods=['POST'],
                csrf=False, sitemap=False)
    def stock_alert(self, **kwargs):
        try:
            body = request.get_json_data()
        except Exception:  # noqa: BLE001
            body = None
        body = body if isinstance(body, dict) else {}
        mixin = request.env['mart369.serializable'].sudo()
        parsed = mixin._mart369_parse_key(body.get('product'))
        product = request.env['product.product'].sudo()
        if parsed and parsed[0] == 'variant':
            product = product.browse(parsed[1]).exists()
        elif parsed:
            tmpl = request.env['product.template'].sudo().browse(parsed[1]).exists()
            product = tmpl.product_variant_ids[:1]
        if not product or not product.product_tmpl_id.is_published:
            return self._json({'ok': False, 'error': _('That product is not available.')}, 404)
        user = request.env.user
        partner = None
        phone = (body.get('phone') or '').strip()
        if user and not user._is_public():
            partner = user.partner_id.commercial_partner_id
            phone = partner.phone or user.partner_id.phone or phone
        if not phone:
            # Signed out (or an account with no number): the page asks for one.
            return self._json({'ok': False, 'field': 'phone', 'needPhone': True,
                               'error': _('Enter a mobile number.')}, 400)
        if body.get('country') and body.get('phone') and phone == body['phone'].strip():
            ok, phone_or_err = request.env['res.partner'].sudo()._mart369_check_mobile(
                phone, region=body.get('country'))
            if not ok:
                return self._json({'ok': False, 'field': 'phone', 'error': phone_or_err}, 400)
            phone = phone_or_err
        ok, result = request.env['mart369.stock.alert'].sudo()._mart369_ask(
            product, phone, partner=partner)
        if not ok:
            return self._json({'ok': False, 'field': 'phone', 'error': result}, 400)
        return self._json({'ok': True})
