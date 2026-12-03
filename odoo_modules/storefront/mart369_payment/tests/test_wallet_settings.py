"""The 369 Wallet's main switch and rules (Settings > Payments)."""

from odoo.exceptions import UserError
from odoo.tests import tagged

from .common import Mart369PaymentCase


@tagged('post_install', '-at_install')
class TestMart369WalletSettings(Mart369PaymentCase):

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.Param = cls.env['ir.config_parameter'].sudo()
        cls.Card = cls.env['loyalty.card']
        cls.partner = cls.env['res.partner'].create({'name': 'Settings Tester'})
        cls.wallet = cls.Card._mart369_wallet(cls.partner)
        cls.wallet._mart369_move(500, 'reward', 'Start')

    def _set(self, key, value):
        self.Param.set_param('mart369.wallet.%s' % key, value)

    # ------------------------------------------------------------ main switch

    def test_on_by_default(self):
        self.assertTrue(self.Card._mart369_wallet_on())

    def test_off_blocks_every_movement_but_keeps_the_balance(self):
        self._set('enabled', '0')
        for kind in ('add', 'spend', 'reward', 'refund'):
            with self.assertRaises(UserError):
                self.wallet._mart369_move(10, kind, 'x')
        self.assertEqual(self.wallet.points, 500)
        self._set('enabled', '1')
        self.wallet._mart369_move(10, 'spend', 'Back on')
        self.assertEqual(self.wallet.points, 490)

    def test_off_still_returns_money_already_owed(self):
        """A paid top-up, or a failed payment's wallet share, still goes in."""
        self._set('enabled', '0')
        self.wallet.with_context(mart369_wallet_owed=True)._mart369_move(20, 'refund', 'Payment failed')
        self.assertEqual(self.wallet.points, 520)

    def test_switching_off_in_settings_also_stops_the_checkout(self):
        provider = self._mart369_wallet_provider().sudo()
        self.assertNotEqual(provider.state, 'disabled')
        self.env['mart369.config']._mart369_save_wallet_rules({'enabled': False})
        self.assertFalse(self.Card._mart369_wallet_on())
        self.assertEqual(provider.state, 'disabled')

    # ------------------------------------------------------------- the rules

    def test_spend_caps(self):
        self._set('cap_payment', '100')
        with self.assertRaises(UserError):
            self.wallet._mart369_move(150, 'spend', 'Too big')
        self._set('cap_payment', '0')
        self._set('cap_day', '120')
        self.wallet._mart369_move(100, 'spend', 'One')
        with self.assertRaises(UserError):
            self.wallet._mart369_move(30, 'spend', 'Two')
        self.wallet._mart369_move(20, 'spend', 'Fits')
        self.assertEqual(self.wallet.points, 380)

    def test_refunds_are_never_capped(self):
        self._set('cap_payment', '1')
        self.wallet._mart369_move(50, 'refund', 'Back')
        self.assertEqual(self.wallet.points, 550)

    def test_settings_validation(self):
        Config = self.env['mart369.config']
        with self.assertRaises(UserError):
            Config._mart369_save_wallet_rules({'limit': 0})
        with self.assertRaises(UserError):
            Config._mart369_save_wallet_rules({'topupMin': 100, 'topupMax': 50})
        with self.assertRaises(UserError):
            Config._mart369_save_wallet_rules({'refundsTo': 'somewhere'})
        Config._mart369_save_wallet_rules({'limit': 5000, 'topupMax': 2000, 'refundsTo': 'original'})
        settings = self.Card._mart369_settings()
        self.assertEqual(settings['limit'], 5000)
        self.assertEqual(settings['topupMax'], 2000)
        self.assertEqual(settings['refundsTo'], 'original')

    # ------------------------------------------------------------ staff take

    def test_take_back_needs_a_reason_and_skips_caps(self):
        self._set('cap_payment', '1')
        with self.assertRaises(UserError):
            self.Card.mart369_admin_take_back(self.wallet.id, 50, '')
        self.Card.mart369_admin_take_back(self.wallet.id, 50, 'Added twice by mistake')
        self.assertEqual(self.wallet.points, 450)
        last = self.wallet._mart369_ledger(limit=1)
        self.assertIn('Added twice by mistake', last.mart369_sub)
        self.assertTrue(last.mart369_by_staff)

    def test_take_back_does_not_use_the_customers_daily_limit(self):
        self._set('cap_day', '100')
        self.Card.mart369_admin_take_back(self.wallet.id, 90, 'Mistake')
        self.wallet._mart369_move(100, 'spend', 'Still allowed')
        self.assertEqual(self.wallet.points, 310)
