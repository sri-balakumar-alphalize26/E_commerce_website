"""A question or a send-back, and its answer.

Open -> Answered -> Cleared.

* A reviewer raises it with reasons (the tapped pills) and/or a typed note.
* Whoever answers it is saved by name - the person signed in. Nobody types a
  name.
* The person who raised it does not have to answer their own: fixing it clears
  it straight away.
* It is cleared when the item is put in the shop, or when the raiser fixes it.
"""

from odoo import _, fields, models
from odoo.exceptions import UserError


class Mart369ProductReviewNote(models.Model):
    _name = 'mart369.product.review.note'
    _description = 'Product review question or send-back'
    _order = 'create_date desc, id desc'

    product_id = fields.Many2one('product.template', required=True, ondelete='cascade', index=True)
    kind = fields.Selection([('question', 'Question'), ('send_back', 'Sent back')],
                            required=True, default='question')
    reasons = fields.Char(help='The tapped reasons, separated by " · ".')
    note = fields.Text()
    raised_by = fields.Many2one('res.users', required=True, default=lambda self: self.env.user,
                                ondelete='restrict', index=True)
    status = fields.Selection([('open', 'Open'), ('answered', 'Answered'), ('cleared', 'Cleared')],
                              required=True, default='open', index=True)
    answer = fields.Text()
    answered_by = fields.Many2one('res.users', ondelete='restrict')
    answered_at = fields.Datetime()
    cleared_by = fields.Many2one('res.users', ondelete='restrict')
    cleared_at = fields.Datetime()

    def _mart369_text(self):
        return ' · '.join(x for x in [self.reasons, self.note] if x)

    def mart369_answer(self, answer):
        """The person signed in answers. Their own: no answer needed, it is
        cleared. Somebody else's: an answer is needed, and the raiser is told."""
        self.ensure_one()
        me = self.env.user
        if self.status != 'open':
            raise UserError(_('This one is already answered.'))
        now = fields.Datetime.now()
        mine = self.raised_by == me
        answer = (answer or '').strip()
        if not answer and not mine:
            raise UserError(_('Tap an answer or type one.'))
        vals = {'answer': answer or _('Fixed it myself'), 'answered_by': me.id, 'answered_at': now,
                'status': 'cleared' if mine else 'answered'}
        if mine:
            vals.update(cleared_by=me.id, cleared_at=now)
        self.sudo().write(vals)
        product = self.product_id
        product._mart369_review_log('answered', vals['answer'])
        Notice = self.env['mart369.product.review.notice']
        if not mine:
            Notice._mart369_tell(self.raised_by, '✅', _('%(who)s answered your %(what)s on %(item)s: %(ans)s',
                                 who=me.name, item=product.name, ans=vals['answer'],
                                 what=_('question') if self.kind == 'question' else _('send-back')),
                                 product, personal=True)
        Notice._mart369_tell_reviewers('💬', _('%(who)s answered %(item)s: %(ans)s',
                                       who=me.name, item=product.name, ans=vals['answer']),
                                       product, skip=me | self.raised_by)
        # Back to the reviewers (or Missing info if a switch now fails).
        product.sudo().with_context(mart369_review_system=True).write({'review_state': 'pending'})
        product._mart369_review_regate()
        return True

    def _mart369_clear(self):
        """The item went in the shop: every open or answered one is done, and
        whoever raised it is told who put it in."""
        me = self.env.user
        now = fields.Datetime.now()
        Notice = self.env['mart369.product.review.notice']
        for note in self.filtered(lambda n: n.status != 'cleared'):
            note.sudo().write({'status': 'cleared', 'cleared_by': me.id, 'cleared_at': now})
            if note.raised_by != me:
                Notice._mart369_tell(note.raised_by, '✅',
                                     _('%(who)s put %(item)s in the shop, which you %(what)s',
                                       who=me.name, item=note.product_id.name,
                                       what=_('asked about') if note.kind == 'question' else _('sent back')),
                                     note.product_id, personal=True)

    def _mart369_row(self, me=None):
        me = me or self.env.user

        def who(user):
            return '' if not user else ('You' if user == me else user.name)

        return {
            'id': self.id,
            'productId': self.product_id.id,
            'product': self.product_id.name,
            'uploader': self.product_id.review_submitted_by.name or self.product_id.create_uid.name,
            'kind': self.kind,
            'reasons': [r for r in (self.reasons or '').split(' · ') if r],
            'note': self.note or '',
            'raisedBy': who(self.raised_by),
            'raisedById': self.raised_by.id,
            'mine': self.raised_by == me,
            'status': self.status,
            'answer': self.answer or '',
            'answeredBy': who(self.answered_by),
            'clearedBy': who(self.cleared_by),
            'fixedItself': bool(self.cleared_by) and self.cleared_by == self.raised_by,
            'at': fields.Datetime.to_string(self.create_date),
            'answeredAt': fields.Datetime.to_string(self.answered_at) if self.answered_at else '',
            'clearedAt': fields.Datetime.to_string(self.cleared_at) if self.cleared_at else '',
        }
