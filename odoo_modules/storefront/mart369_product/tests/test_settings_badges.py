"""Settings > Badges changes the pills under the price on every product."""

from odoo.exceptions import UserError
from odoo.tests import tagged
from odoo.tests.common import TransactionCase


@tagged('post_install', '-at_install')
class TestSettingsBadges(TransactionCase):

    def setUp(self):
        super().setUp()
        self.Config = self.env['mart369.config']
        self.Page = self.env['mart369.product.page']
        self.product = self.env['product.template'].create({
            'name': 'Badge Test Product', 'is_published': True, 'list_price': 10})

    def _pills(self):
        return {b['key']: b['text'] for b in self.Page.details(self.product).get('trust', [])}

    def test_text_and_switch_reach_every_product(self):
        self.Config.mart369_admin_save('badges', {
            'returns': {'on': True, 'text': '10-day replacement'},
            'cod': {'on': False, 'text': 'Cash on delivery'},
        })
        pills = self._pills()
        self.assertEqual(pills.get('returns'), '10-day replacement')
        self.assertNotIn('cod', pills)
        groups = self.Config.mart369_admin_settings()
        self.assertEqual(groups['badges']['returns'], {'on': True, 'text': '10-day replacement'})
        self.assertFalse(groups['badges']['cod']['on'])

    def test_on_needs_words(self):
        with self.assertRaises(UserError):
            self.Config.mart369_admin_save('badges', {'returns': {'on': True, 'text': ' '}})
