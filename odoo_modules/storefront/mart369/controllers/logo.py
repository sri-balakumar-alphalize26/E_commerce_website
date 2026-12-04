"""/369mart/logo - the shop's logo as uploaded in the console (Settings >
Store), for the storefront and for every page sent by link. 404 when none is
uploaded: each caller then shows the logo that ships with it."""
import json

from odoo import http
from odoo.http import request


class Mart369Logo(http.Controller):

    @http.route('/369mart/logo', type='http', auth='public', methods=['GET'], csrf=False,
                sitemap=False, readonly=True, save_session=False)
    def logo(self, **kwargs):
        config = request.env['mart369.config'].sudo()._get()
        if not config.shop_logo:
            # None uploaded: the 369 Mart logo that ships with the shop
            # (4 Dec 2026), so no page ever shows a placeholder.
            return request.redirect('/mart369/static/img/369mart-logo.png', code=302)
        # ?v= changes with every upload, so a long cache is safe.
        return request.env['ir.binary']._get_image_stream_from(
            config, field_name='shop_logo').get_response(max_age=86400)

    @http.route('/369mart/logo-dark', type='http', auth='public', methods=['GET'], csrf=False,
                sitemap=False, readonly=True, save_session=False)
    def logo_dark(self, **kwargs):
        """The logo for dark backgrounds (sign-in panel, footer), made on upload."""
        config = request.env['mart369.config'].sudo()._get()
        if not config.shop_logo_dark:
            return request.not_found()
        return request.env['ir.binary']._get_image_stream_from(
            config, field_name='shop_logo_dark').get_response(max_age=86400)

    @http.route('/369mart/brand', type='http', auth='public', methods=['GET'], csrf=False,
                sitemap=False, readonly=True, save_session=False)
    def brand(self, **kwargs):
        """The shop's name and logo addresses, for the website and the app."""
        brand = request.env['mart369.config'].sudo()._mart369_brand()
        body = json.dumps({
            'name': brand['name'],
            'logo': brand['logo_url'],
            'logoDark': brand['logo_dark_url'],
            'version': brand['version'],
        })
        return request.make_response(body, headers=[
            ('Content-Type', 'application/json; charset=utf-8'),
            ('Cache-Control', 'public, max-age=5'),
        ])
