from . import models
from . import controllers


def post_init_hook(env):
    """Nothing disappears on install: every product already in the shop is
    'In shop', and the rest wait as 'Not sent yet' until someone sends them."""
    Template = env['product.template'].with_context(active_test=False, mart369_review_system=True)
    Template.search([('is_published', '=', True)]).write({'review_state': 'live'})
    Template.search([('is_published', '=', False)]).write({'review_state': 'draft'})
    env['product.image'].with_context(active_test=False).search([]).write({'review_status': 'good'})


def uninstall_hook(env):
    """Photos marked bad were only hidden. Bring them back, so the shop has
    every photo it had before the module."""
    if 'active' in env['product.image']._fields:
        env['product.image'].with_context(active_test=False).search(
            [('active', '=', False)]).write({'active': True})
