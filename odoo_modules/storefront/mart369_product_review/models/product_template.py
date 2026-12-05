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

import json
from datetime import timedelta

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
UNDO_OLD = timedelta(minutes=10)
GATE_FIELDS = {'list_price', 'image_1920', 'product_template_image_ids', 'type', 'is_storable', 'active'}


class ProductTemplate(models.Model):
    _inherit = 'product.template'

    list_price = fields.Float(tracking=True)
    review_state = fields.Selection(STATES, string='Check', default='live', index=True,
                                    copy=False, tracking=True)
    ready_problems = fields.Char(string='Missing', copy=False)
    review_old = fields.Boolean(copy=False,
                                help='Was in the shop before review started and was sent for checking by the admin. '
                                     'It stays in the shop while it is checked.')
    review_old_sent_at = fields.Datetime(copy=False)
    review_new_photo = fields.Boolean(copy=False,
                                      help='In the shop, with a new photo waiting to be checked.')
    review_main_status = fields.Selection(
        [('todo', 'Not checked'), ('good', 'Good'), ('bad', 'Bad')], string='Main photo',
        default='todo', copy=False, help='What a reviewer said about the main photo.')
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

    def _mart369_review_log(self, action, detail='', undo=None):
        Log = self.env['mart369.product.review.log'].sudo()
        detail = (detail or '')[:250]
        # a double tap logs once: the same thing by the same person within 3 s (5 Dec 2026)
        recent = fields.Datetime.now() - timedelta(seconds=3)
        twice = set(Log.search([('product_id', 'in', self.ids), ('action', '=', action), ('detail', '=', detail),
                                ('user_id', '=', self.env.user.id), ('create_date', '>=', recent)]).product_id.ids)
        Log.create([{'product_id': p.id, 'action': action, 'detail': detail,
                     'undo_data': json.dumps(undo) if undo else False} for p in self if p.id not in twice])

    def _mart369_ready_problems(self):
        """Plain words, one per switch that is on and fails. Empty: ready.
        The same three rules the shop uses (product_listing.py), so an item
        that reaches a reviewer is one the shop would show."""
        self.ensure_one()
        config = self.env['mart369.config'].sudo()._get()
        out = []
        if config.require_price and not self.list_price > 0:
            out.append(_('No Sales Price yet'))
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

    def _mart369_review_has_main(self):
        return bool(self.env['ir.attachment'].sudo().search_count([
            ('res_model', '=', 'product.template'), ('res_id', '=', self.id),
            ('res_field', '=', 'image_1920'), ('file_size', '>', 0)]))

    def _mart369_review_has_photo(self):
        Attachment = self.env['ir.attachment'].sudo()
        if self.review_main_status != 'bad' and Attachment.search_count([('res_model', '=', 'product.template'), ('res_id', '=', self.id),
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
        # Module data (demo shops, seeds) loads as it was written.
        if self.env.context.get('mart369_review_system') or self.env.context.get('install_mode') \
                or not self._mart369_review_on():
            return products
        # Products 1.6.17 starts every product in the shop; with the check on,
        # it waits for a reviewer instead.
        products.with_context(mart369_review_system=True).write(
            {'review_state': 'draft', 'is_published': False})
        if self.env.context.get('import_file'):
            products.mart369_review_send()       # complete rows go straight to the reviewers
        return products

    def write(self, vals):
        system = self.env.context.get('mart369_review_system') or self.env.context.get('install_mode')
        if not system and vals.get('is_published') and self._mart369_review_on() \
                and any(p.review_state != 'live' for p in self):
            raise UserError(_('This item has to be checked first. Send it for checking; '
                              'a reviewer puts it in the shop.'))
        res = super().write(vals)
        if not system and 'image_1920' in vals:
            # A new main photo is looked at again (an item in the shop keeps it).
            self.filtered(lambda p: p.review_state != 'live').with_context(
                mart369_review_system=True).write({'review_main_status': 'todo'})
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
        if not int(photo_id or 0):
            return self._mart369_review_main_photo(status)
        photo = self.env['product.image'].with_context(active_test=False).browse(int(photo_id))
        if photo.product_tmpl_id != self:
            raise UserError(_('That photo is not on this item.'))
        if status in ('good', 'bad') and self.review_new_photo and photo.active:
            raise UserError(_('This photo is already in the shop. Just check the new one.'))
        system = photo.sudo().with_context(mart369_review_system=True)
        undo = {'photo': photo.id, 'status': photo.review_status, 'active': photo.active}
        if status == 'good':
            # An item already in the shop shows the photo only after Put in shop.
            system.write({'review_status': 'good', 'active': not (self.is_published and self.review_new_photo)})
            self._mart369_review_log('photo_good', photo.name or '', undo=undo)
        elif status == 'bad':
            system.write({'review_status': 'bad', 'active': False})
            self._mart369_review_log('photo_bad', photo.name or '', undo=undo)
        elif status == 'back':
            system.write({'review_status': 'good', 'active': True})
            self._mart369_review_log('photo_back', photo.name or '', undo=undo)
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

    def _mart369_review_main_photo(self, status):
        """The main photo. Bad: the first good extra photo becomes the main
        one and the old main is kept as a hidden photo that can be used again.
        With no good photo to put first, it stays and is flagged."""
        self.ensure_one()
        if self.review_new_photo:
            raise UserError(_('This photo is already in the shop. Just check the new one.'))
        if not self._mart369_review_has_main():
            raise UserError(_('This item has no main photo.'))
        me = self.sudo().with_context(mart369_review_system=True)
        undo = {'photo': 0, 'status': self.review_main_status or 'todo'}
        if status in ('good', 'back'):
            me.write({'review_main_status': 'good'})
            self._mart369_review_log('photo_good' if status == 'good' else 'photo_back', _('Main photo'),
                                     undo=undo)
        elif status == 'bad':
            good = self.product_template_image_ids.filtered(
                lambda i: i.review_status == 'good' and i.active and i.image_1920)[:1]
            if good:
                old = self.image_1920
                me.write({'image_1920': good.image_1920, 'review_main_status': 'good'})
                good.sudo().with_context(mart369_review_system=True).write(
                    {'image_1920': old, 'name': _('Old main photo'),
                     'review_status': 'bad', 'active': False})
                self._mart369_review_log('photo_bad', _('Main photo · %s shown first now') % (good.name or _('next photo')))
            else:
                me.write({'review_main_status': 'bad'})
                self._mart369_review_log('photo_bad', _('Main photo · no good photo to put first'), undo=undo)
            me._mart369_review_regate()
        else:
            raise UserError(_('Unknown photo choice.'))
        return True

    def mart369_review_put_back(self, log_id):
        """Undo one change from the History. Other changes stay."""
        self.ensure_one()
        self._mart369_review_check()
        log = self.env['mart369.product.review.log'].sudo().browse(int(log_id or 0)).exists()
        if not log or log.product_id != self or not log.undo_data:
            raise UserError(_("This change can't be put back."))
        if log.put_back:
            raise UserError(_('This change was already put back.'))
        try:
            undo = json.loads(log.undo_data)
        except ValueError:
            raise UserError(_("This change can't be put back.")) from None
        system = self.sudo().with_context(mart369_review_system=True)
        if 'photo' in undo:
            if int(undo['photo'] or 0):
                photo = self.env['product.image'].sudo().with_context(
                    active_test=False, mart369_review_system=True).browse(int(undo['photo'])).exists()
                if not photo or photo.product_tmpl_id != self:
                    raise UserError(_("This change can't be put back."))
                photo.write({'review_status': undo.get('status') or 'todo',
                             'active': bool(undo.get('active'))})
            else:
                system.write({'review_main_status': undo.get('status') or 'todo'})
            system._mart369_review_regate()
        else:
            vals = {}
            for key, value in undo.items():
                if key == 'taxes_id':
                    vals[key] = [(6, 0, value or [])]
                elif key in self._fields:
                    vals[key] = value
            self.sudo().write(vals)
            if self.review_state in ('not_ready', 'pending'):
                self._mart369_review_regate()
        log.write({'put_back': True})
        self._mart369_review_log('changed', _('Put back: %s') % (log.detail or log.action))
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
            if product.review_state == 'live':
                # Already in the shop and a reviewer changed something: confirm the
                # changes. It stays in the shop; the switches still have to pass.
                problems = product._mart369_ready_problems()
                if problems:
                    raise UserError(_("Can't update the shop: %s. Fix it first.") % ' · '.join(problems))
                product.write({'review_published_by': self.env.user.id, 'review_published_at': now})
                product._mart369_review_log('put_in_shop', _('Changes checked · updated in the shop'))
                continue
            if product.review_state not in ('pending', 'doubt', 'rejected'):
                raise UserError(_('%s is not waiting to be checked.') % product.name)
            photos = product.with_context(active_test=False).product_template_image_ids
            if photos.filtered(lambda i: i.review_status == 'todo'):
                raise UserError(_('Say good or bad for every photo first.'))
            if not product.review_new_photo and product.review_main_status == 'todo'                     and product._mart369_review_has_main():
                raise UserError(_('Say good or bad for the main photo first.'))
            problems = product._mart369_ready_problems()
            if problems:
                product.write({'review_state': 'not_ready', 'ready_problems': ' · '.join(problems)})
                product._mart369_review_log('missing', ' · '.join(problems))
                raise UserError(_("Can't put it in the shop: %s. It went back to the uploader.")
                                % ' · '.join(problems))
            photos.filtered(lambda i: i.review_status == 'good').write({'active': True})
            if product.review_main_status == 'todo':
                product.review_main_status = 'good'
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

    # ------------------------------------------------------------ old products

    @api.model
    def _mart369_review_old_domain(self):
        """In the shop, but never put there by a reviewer: they were live
        before the module was installed."""
        return [('review_state', '=', 'live'), ('review_published_at', '=', False),
                ('review_old', '=', False), ('is_published', '=', True)]

    @api.model
    def mart369_review_old_status(self):
        Sudo = self.sudo()
        sent = Sudo.search_count([('review_old', '=', True)])
        done = Sudo.search_count([('review_old', '=', True), ('review_published_at', '!=', False)])
        last = Sudo.search([('review_old', '=', True)], order='review_old_sent_at desc', limit=1).review_old_sent_at
        until = last + UNDO_OLD if last else False
        undo = bool(until and until > fields.Datetime.now() and Sudo.search_count(self._mart369_review_undo_domain(last)))
        return {'notChecked': Sudo.search_count(self._mart369_review_old_domain()),
                'sent': sent, 'checked': done,
                'undoUntil': fields.Datetime.to_string(until) if undo else '',
                'undoLeft': Sudo.search_count(self._mart369_review_undo_domain(last)) if undo else 0}

    @api.model
    def _mart369_review_undo_domain(self, sent_at):
        """The ones that batch sent and nobody has checked yet."""
        return [('review_old', '=', True), ('review_old_sent_at', '=', sent_at),
                ('review_published_at', '=', False)]

    @api.model
    def mart369_review_undo_old(self):
        """Owner only, within 10 minutes of sending: the old products nobody
        has checked yet go back to plain In shop. Ones already checked stay."""
        if not (self.env.user.has_group('mart369_product_review.group_review_admin') or self.env.su):
            raise AccessError(_('Only the Owner can do this.'))
        Sudo = self.sudo()
        last = Sudo.search([('review_old', '=', True)], order='review_old_sent_at desc', limit=1).review_old_sent_at
        if not last or last + UNDO_OLD < fields.Datetime.now():
            raise UserError(_('Undo is only possible for 10 minutes after sending.'))
        back = Sudo.search(self._mart369_review_undo_domain(last))
        back.with_context(mart369_review_system=True).write(
            {'review_state': 'live', 'review_old': False, 'review_old_sent_at': False,
             'ready_problems': False, 'review_info_ok': False})
        back._mart369_review_log('taken_back', _('Undo: back to In shop without checking'))
        self.env['mart369.product.review.notice']._mart369_tell_reviewers(
            '↩', _('The admin undid sending old products: %(n)s are no longer waiting to be checked.', n=len(back)))
        return self.mart369_review_old_status()

    @api.model
    def mart369_review_send_old(self):
        """Owner only. Every old live product goes to To check and STAYS in
        the shop meanwhile, so customers can keep buying."""
        if not (self.env.user.has_group('mart369_product_review.group_review_admin') or self.env.su):
            raise AccessError(_('Only the Owner can do this.'))
        old = self.sudo().search(self._mart369_review_old_domain())
        if not old:
            raise UserError(_('There are no old products left to send.'))
        old.with_context(mart369_review_system=True).write(
            {'review_state': 'pending', 'review_old': True, 'review_info_ok': False,
             'review_old_sent_at': fields.Datetime.now()})
        old._mart369_review_log('sent', _('Old product sent for checking (stays in the shop)'))
        self.env['mart369.product.review.notice']._mart369_tell_reviewers(
            '📦', _('%(n)s old products were sent for checking. They stay in the shop meanwhile.', n=len(old)))
        old._mart369_review_regate()
        return self.mart369_review_old_status()

    # ------------------------------------------------------------ for the screens

    def mart369_review_badge(self):
        """The dot and eye on the product page, grid and list: colour, a short
        line, and the history (newest first) ending with who created it."""
        self.ensure_one()
        product = self.sudo()
        state = product.review_state or 'live'
        colour = {'live': 'green', 'doubt': 'orange', 'rejected': 'orange'}.get(state, 'red')
        logs = product.review_log_ids.sorted(lambda l: (l.create_date, l.id), reverse=True)
        rows = [log._mart369_row() for log in logs]
        rows.append({
            'id': 0, 'action': 'created', 'label': _('Created'), 'detail': '',
            'who': 'You' if product.create_uid == self.env.user else product.create_uid.name or '',
            'at': fields.Datetime.to_string(product.create_date),
        })
        return {
            'state': state,
            'stateLabel': dict(self._fields['review_state']._description_selection(self.env)).get(state, state),
            'colour': colour,
            'createdAt': fields.Datetime.to_string(product.create_date),
            'history': rows,
        }

    def _mart369_review_cards(self, live_problems=False):
        """Many list lines at once: the last history line, photo counts and
        main photos are read in a few queries for the whole batch, not per
        item. The shop-rule check of live items is left out unless asked
        (the item itself carries it when opened)."""
        if not self:
            return []
        ids = self.ids
        Log = self.env['mart369.product.review.log'].sudo()
        last_ids = [max_id for _p, max_id in Log._read_group(
            [('product_id', 'in', ids)], ['product_id'], ['id:max'])]
        last = {l.product_id.id: l for l in Log.browse(last_ids)}
        counts = {}
        if 'product_template_image_ids' in self._fields:
            counts = {p.id: n for p, n in self.env['product.image'].sudo().with_context(
                active_test=False)._read_group([('product_tmpl_id', 'in', ids)],
                                               ['product_tmpl_id'], ['__count'])}
        mains = set(self.env['ir.attachment'].sudo().search([
            ('res_model', '=', 'product.template'), ('res_id', 'in', ids),
            ('res_field', '=', 'image_1920'), ('file_size', '>', 0)]).mapped('res_id'))
        return [p._mart369_review_card(pre={
            'last': last.get(p.id), 'photos': counts.get(p.id, 0) + (1 if p.id in mains else 0),
            'live_problems': live_problems}) for p in self]

    def _mart369_review_card(self, pre=None):
        """One line in a list."""
        self.ensure_one()
        if pre is None:
            pre = {'last': self.review_log_ids.sorted(lambda l: (l.create_date, l.id), reverse=True)[:1],
                   'photos': len(self.with_context(active_test=False).product_template_image_ids)
                   + (1 if self._mart369_review_has_main() else 0),
                   'live_problems': True}
        last = pre['last']
        return {
            'last': last._mart369_row() if last else None,
            # An item in the shop that a check turned on later would stop.
            'liveProblems': self._mart369_ready_problems()
            if pre['live_problems'] and self.review_state == 'live' else [],
            'id': self.id,
            'name': self.name,
            'state': self.review_state,
            'newPhoto': self.review_new_photo,
            'old': self.review_old,
            'missing': [m for m in (self.ready_problems or '').split(' · ') if m],
            'price': self.list_price,
            'photos': pre['photos'],
            'thumb': '/web/image/product.template/%s/image_128' % self.id,
            'uploader': (self.review_submitted_by or self.create_uid).name,
            'sentAt': fields.Datetime.to_string(self.review_submitted_at or self.create_date),
            'publishedBy': self.review_published_by.name or '',
            'publishedAt': fields.Datetime.to_string(self.review_published_at) if self.review_published_at else '',
        }
