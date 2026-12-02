"""Where an item is in the check, and every move it can make.

    draft --send--> not_ready <--> pending --Put in shop--> live
                                   pending --ask--> doubt --answer--> pending
                                   pending --send back--> rejected --answer--> pending
                                   live --take back--> pending

* **Missing info (not_ready)**: one of the shop switches that is on fails (no
  selling price, no photo, no stock). It stays with the uploader with the
  reason, and reviewers never see it. When it is fixed it moves on by itself.
* **Put in shop** is the only way in: `is_published` is set here and nowhere
  else while the module is on. Somebody switching "Show in store" on by hand is
  told to send it for checking instead.
* Every move checks the right on the server. Hiding a button is not enough.

With `review_required` off on the settings, none of this runs and products
behave as they did before the module.
"""

from odoo import _, api, fields, models
from odoo.exceptions import AccessError, UserError

STATES = [
    ('draft', 'Not sent yet'),
    ('not_ready', 'Missing info'),
    ('pending', 'To check'),
    ('doubt', 'Question asked'),
    ('rejected', 'Sent back'),
    ('live', 'In shop'),
]
REVIEWER = 'mart369_product_review.group_reviewer'
EDITOR = 'website.group_website_designer'
# A change to these runs the switches again.
GATE_FIELDS = {'list_price', 'image_1920', 'product_template_image_ids', 'type', 'is_storable', 'active'}


class ProductTemplate(models.Model):
    _inherit = 'product.template'

    list_price = fields.Float(tracking=True)
    review_state = fields.Selection(STATES, string='Check', default='live', index=True,
                                    copy=False, tracking=True)
    ready_problems = fields.Char(string='Missing', copy=False)
    review_new_photo = fields.Boolean(copy=False,
                                      help='In the shop, with a new photo waiting to be checked.')
    review_info_ok = fields.Boolean(copy=False, help='A reviewer said the info is right.')
    review_submitted_by = fields.Many2one('res.users', copy=False, ondelete='set null')
    review_submitted_at = fields.Datetime(copy=False)
    review_published_by = fields.Many2one('res.users', copy=False, ondelete='set null')
    review_published_at = fields.Datetime(copy=False)
    review_note_ids = fields.One2many('mart369.product.review.note', 'product_id')
    review_log_ids = fields.One2many('mart369.product.review.log', 'product_id')

    # ------------------------------------------------------------ helpers

    @api.model
    def _mart369_review_on(self):
        return bool(self.env['mart369.config'].sudo()._get().review_required)

    def _mart369_review_check(self, group=REVIEWER):
        if not (self.env.user.has_group(group) or self.env.su):
            raise AccessError(_('Only a reviewer can do this.') if group == REVIEWER
                              else _('You do not have access to this.'))

    def _mart369_review_log(self, action, detail=''):
        self.env['mart369.product.review.log'].sudo().create(
            [{'product_id': p.id, 'action': action, 'detail': (detail or '')[:250]} for p in self])

    def _mart369_ready_problems(self):
        """Plain words, one per switch that is on and fails. Empty: ready.
        The same three rules the shop uses (product_listing.py), so an item
        that reaches a reviewer is one the shop would show."""
        self.ensure_one()
        config = self.env['mart369.config'].sudo()._get()
        out = []
        if config.require_price and not self.list_price > 0:
            out.append(_('No selling price yet'))
        if config.require_image and not self._mart369_review_has_photo():
            out.append(_('No photo'))
        if config.require_stock and self.type != 'service' and self._mart369_review_counts_stock():
            qty = sum(self.product_variant_ids.mapped('free_qty'))
            if qty <= 0:
                out.append(_('Out of stock'))
        return out

    def _mart369_review_counts_stock(self):
        if 'free_qty' not in self.env['product.product']._fields:
            return False
        return 'is_storable' not in self._fields or self.is_storable

    def _mart369_review_has_photo(self):
        Attachment = self.env['ir.attachment'].sudo()
        if Attachment.search_count([('res_model', '=', 'product.template'), ('res_id', '=', self.id),
                                    ('res_field', '=', 'image_1920'), ('file_size', '>', 0)]):
            return True
        if 'product_template_image_ids' in self._fields:
            return bool(self.product_template_image_ids.filtered(lambda i: i.review_status != 'bad'))
        return False

    def _mart369_review_regate(self):
        """Run the switches on items that are waiting. Fails: Missing info.
        Passes: To check. Items in the shop are never taken out by this."""
        for product in self.sudo().with_context(mart369_review_system=True):
            if product.review_state not in ('not_ready', 'pending'):
                continue
            problems = product._mart369_ready_problems()
            if problems:
                if product.review_state != 'not_ready':
                    product._mart369_review_log('missing', ' · '.join(problems))
                product.write({'review_state': 'not_ready', 'ready_problems': ' · '.join(problems)})
            elif product.review_state == 'not_ready':
                product.write({'review_state': 'pending', 'ready_problems': False})
                product._mart369_review_log('ready')
                self.env['mart369.product.review.notice']._mart369_tell_reviewers(
                    '📦', _('%s is ready to check') % product.name, product)

    @api.model
    def _mart369_review_regate_all(self):
        self.sudo().search([('review_state', 'in', ('not_ready', 'pending'))])._mart369_review_regate()

    # ------------------------------------------------------------ create / write

    @api.model_create_multi
    def create(self, vals_list):
        products = super().create(vals_list)
        if self.env.context.get('mart369_review_system') or not self._mart369_review_on():
            return products
        # Products 1.6.17 starts every product in the shop; with the check on,
        # it waits for a reviewer instead.
        products.with_context(mart369_review_system=True).write(
            {'review_state': 'draft', 'is_published': False})
        if self.env.context.get('import_file'):
            products.mart369_review_send()       # complete rows go straight to the reviewers
        return products

    def write(self, vals):
        system = self.env.context.get('mart369_review_system')
        if not system and vals.get('is_published') and self._mart369_review_on() \
                and any(p.review_state != 'live' for p in self):
            raise UserError(_('This item has to be checked first. Send it for checking; '
                              'a reviewer puts it in the shop.'))
        res = super().write(vals)
        if not system and GATE_FIELDS & set(vals) and self._mart369_review_on():
            waiting = self.filtered(lambda p: p.review_state in ('not_ready', 'pending'))
            waiting._mart369_review_regate()
            self.filtered(lambda p: p.review_state == 'pending').with_context(
                mart369_review_system=True).write({'review_info_ok': False})
        return res

    # ------------------------------------------------------------ the moves

    def mart369_review_send(self):
        """The uploader sends it. The switches run first."""
        if not self.env.context.get('import_file'):
            self._mart369_review_check(EDITOR)
        now = fields.Datetime.now()
        for product in self.sudo().with_context(mart369_review_system=True):
            if product.review_state not in ('draft', 'not_ready', 'rejected', 'doubt'):
                continue
            product.write({'review_state': 'pending', 'review_submitted_by': self.env.user.id,
                           'review_submitted_at': now})
            product._mart369_review_log('sent')
            product._mart369_review_regate()
            if product.review_state == 'pending':
                self.env['mart369.product.review.notice']._mart369_tell_reviewers(
                    '📦', _('%(who)s sent %(item)s to check', who=self.env.user.name, item=product.name),
                    product, skip=self.env.user)
        return True

    def mart369_review_photo(self, photo_id, status):
        """good / bad / back (use again) / first (show first). Reviewers only."""
        self.ensure_one()
        self._mart369_review_check()
        photo = self.env['product.image'].with_context(active_test=False).browse(int(photo_id))
        if photo.product_tmpl_id != self:
            raise UserError(_('That photo is not on this item.'))
        system = photo.sudo().with_context(mart369_review_system=True)
        if status == 'good':
            # An item already in the shop shows the photo only after Put in shop.
            system.write({'review_status': 'good', 'active': not (self.is_published and self.review_new_photo)})
            self._mart369_review_log('photo_good', photo.name or '')
        elif status == 'bad':
            system.write({'review_status': 'bad', 'active': False})
            self._mart369_review_log('photo_bad', photo.name or '')
        elif status == 'back':
            system.write({'review_status': 'good', 'active': True})
            self._mart369_review_log('photo_back', photo.name or '')
        elif status == 'first':
            if photo.review_status == 'bad':
                raise UserError(_("A bad photo can't be shown first."))
            if photo.image_1920:
                old = self.image_1920
                self.sudo().with_context(mart369_review_system=True).write({'image_1920': photo.image_1920})
                if old:
                    system.write({'image_1920': old})
            self._mart369_review_log('photo_first', photo.name or '')
        else:
            raise UserError(_('Unknown photo choice.'))
        return True

    def mart369_review_info_ok(self, ok=True):
        self.ensure_one()
        self._mart369_review_check()
        self.sudo().with_context(mart369_review_system=True).write({'review_info_ok': bool(ok)})
        return True

    def mart369_review_put_in_shop(self):
        """The only way into the shop. The switches run once more, so an item
        that changed meanwhile (stock ran out) cannot go in."""
        self._mart369_review_check()
        now = fields.Datetime.now()
        for product in self.sudo().with_context(mart369_review_system=True):
            if product.review_state not in ('pending', 'doubt', 'rejected'):
                raise UserError(_('%s is not waiting to be checked.') % product.name)
            photos = product.with_context(active_test=False).product_template_image_ids
            if photos.filtered(lambda i: i.review_status == 'todo'):
                raise UserError(_('Say good or bad for every photo first.'))
            problems = product._mart369_ready_problems()
            if problems:
                product.write({'review_state': 'not_ready', 'ready_problems': ' · '.join(problems)})
                product._mart369_review_log('missing', ' · '.join(problems))
                raise UserError(_("Can't put it in the shop: %s. It went back to the uploader.")
                                % ' · '.join(problems))
            photos.filtered(lambda i: i.review_status == 'good').write({'active': True})
            product.write({'review_state': 'live', 'is_published': True, 'review_new_photo': False,
                           'review_published_by': self.env.user.id, 'review_published_at': now,
                           'ready_problems': False})
            product._mart369_review_log('put_in_shop')
            product.review_note_ids._mart369_clear()
        return True

    def _mart369_review_raise(self, kind, reasons, note):
        self.ensure_one()
        self._mart369_review_check()
        reasons = [r.strip() for r in (reasons or []) if r and r.strip()]
        note = (note or '').strip()
        if not reasons and not note:
            raise UserError(_('Pick a reason or type one.'))
        rec = self.env['mart369.product.review.note'].create({
            'product_id': self.id, 'kind': kind, 'reasons': ' · '.join(reasons), 'note': note})
        state = 'doubt' if kind == 'question' else 'rejected'
        self.sudo().with_context(mart369_review_system=True).write({'review_state': state})
        text = rec._mart369_text()
        self._mart369_review_log('asked' if kind == 'question' else 'sent_back', text)
        uploader = self.review_submitted_by or self.create_uid
        Notice = self.env['mart369.product.review.notice']
        me = self.env.user
        if kind == 'question':
            msg = _('%(who)s asked about %(item)s: %(text)s', who=me.name, item=self.name, text=text)
        else:
            msg = _('%(who)s sent %(item)s back: %(text)s', who=me.name, item=self.name, text=text)
        Notice._mart369_tell(uploader - me, '❓' if kind == 'question' else '↩', msg, self, personal=True)
        Notice._mart369_tell_reviewers('❓' if kind == 'question' else '↩', msg, self, skip=me | uploader)
        return rec.id

    def mart369_review_ask(self, reasons=None, note=''):
        return self._mart369_review_raise('question', reasons, note)

    def mart369_review_send_back(self, reasons=None, note=''):
        return self._mart369_review_raise('send_back', reasons, note)

    def mart369_review_take_back(self, reason):
        """Out of the shop and back to To check, with a reason for the history."""
        self._mart369_review_check()
        reason = (reason or '').strip()
        if not reason:
            raise UserError(_('Please say why.'))
        for product in self.sudo().with_context(mart369_review_system=True):
            if product.review_state != 'live':
                continue
            product.write({'review_state': 'pending', 'is_published': False, 'review_info_ok': False})
            product._mart369_review_log('taken_back', reason)
            self.env['mart369.product.review.notice']._mart369_tell_reviewers(
                '↩', _('%(who)s took %(item)s out of the shop: %(why)s',
                       who=self.env.user.name, item=product.name, why=reason), product, skip=self.env.user)
            product._mart369_review_regate()
        return True

    # ------------------------------------------------------------ for the screens

    def _mart369_review_card(self):
        """One line in a list."""
        self.ensure_one()
        return {
            'id': self.id,
            'name': self.name,
            'state': self.review_state,
            'newPhoto': self.review_new_photo,
            'missing': [m for m in (self.ready_problems or '').split(' · ') if m],
            'price': self.list_price,
            'photos': len(self.with_context(active_test=False).product_template_image_ids) + (1 if self.image_128 else 0),
            'thumb': '/web/image/product.template/%s/image_128' % self.id,
            'uploader': (self.review_submitted_by or self.create_uid).name,
            'sentAt': fields.Datetime.to_string(self.review_submitted_at or self.create_date),
            'publishedBy': self.review_published_by.name or '',
            'publishedAt': fields.Datetime.to_string(self.review_published_at) if self.review_published_at else '',
        }
