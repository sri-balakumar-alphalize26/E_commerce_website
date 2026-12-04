"""The shop name and logo: the setting, its checks, the dark copy and /369mart/brand."""
import base64
import io
import json

from odoo.exceptions import UserError
from odoo.tests import HttpCase, TransactionCase, tagged


def _png(size=(40, 20)):
    from PIL import Image
    img = Image.new('RGBA', (100, 60), (0, 0, 0, 0))
    for x in range(30, 30 + size[0]):
        for y in range(20, 20 + size[1]):
            img.putpixel((x, y), (10, 110, 150, 255))
    img.putpixel((2, 2), (0, 0, 0, 30))  # a faint speck the dark copy drops
    out = io.BytesIO()
    img.save(out, format='PNG')
    return base64.b64encode(out.getvalue()).decode()


@tagged('post_install', '-at_install')
class TestBrand(TransactionCase):

    def setUp(self):
        super().setUp()
        self.Config = self.env['mart369.config']
        self.config = self.Config._get()

    def test_shop_name_default(self):
        self.assertEqual(self.Config.new({}).shop_name, '369 Mart')
        self.assertIn('shopName', self.Config.mart369_admin_settings()['store'])

    def test_save_validation(self):
        company_name = self.env.company.name
        self.Config.mart369_admin_save('store', {'shopName': '  Fresh   Corner  '})
        self.assertEqual(self.config.shop_name, 'Fresh Corner')
        self.assertEqual(self.env.company.name, company_name)
        with self.assertRaises(UserError):
            self.Config.mart369_admin_save('store', {'shopName': '   '})
        with self.assertRaises(UserError):
            self.Config.mart369_admin_save('store', {'shopName': 'x' * 41})
        self.assertEqual(self.config.shop_name, 'Fresh Corner')

    def test_brand_keys_and_stamp(self):
        brand = self.Config._mart369_brand()
        self.assertEqual(set(brand), {'name', 'logo_url', 'logo_dark_url', 'version'})
        self.assertTrue(brand['logo_url'].startswith('/369mart/logo?v='))
        self.assertTrue(brand['logo_dark_url'].startswith('/369mart/logo-dark?v='))
        self.config.write({'shop_name': 'Corner Shop'})
        self.env.cr.execute("UPDATE mart369_config SET write_date = write_date + interval '5 seconds' WHERE id = %s",
                            [self.config.id])
        self.config.invalidate_recordset()
        after = self.Config._mart369_brand()
        self.assertEqual(after['name'], 'Corner Shop')
        self.assertNotEqual(after['version'], brand['version'])

    def test_dark_copy_on_upload(self):
        self.Config._mart369_save_logo('data:image/png;base64,' + _png())
        self.assertTrue(self.config.shop_logo_dark)
        from PIL import Image
        dark = Image.open(io.BytesIO(base64.b64decode(self.config.shop_logo_dark)))
        self.assertEqual(dark.size, (40, 20))  # cropped, the faint speck gone
        self.Config._mart369_save_logo('')
        self.assertFalse(self.config.shop_logo)
        self.assertFalse(self.config.shop_logo_dark)


@tagged('post_install', '-at_install')
class TestBrandRoute(HttpCase):

    def test_brand_json(self):
        brand = self.env['mart369.config']._mart369_brand()
        self.authenticate(None, None)  # a visitor's session on this database
        res = self.url_open('/369mart/brand')
        self.assertEqual(res.status_code, 200)
        self.assertIn('max-age=60', res.headers.get('Cache-Control', ''))
        data = json.loads(res.text)
        self.assertEqual(set(data), {'name', 'logo', 'logoDark', 'version'})
        self.assertEqual(data['name'], brand['name'])
        self.assertTrue(data['logoDark'].startswith('/369mart/logo-dark?v='))
