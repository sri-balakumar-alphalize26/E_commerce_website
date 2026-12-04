"""Returns and Warranty: switches, rules and per-product exceptions (4 Dec 2026).

Returns used to be always on: the order page offered "Return or replace" for
7 days (a number typed into the page), and the route took a return at any time
after delivery. Now:

* One switch each, off in a new shop. Off: no return / warranty words or
  buttons anywhere, and the route refuses.
* Returns: the days after delivery, money back and/or the same item again,
  free or paid pickup, photo needed, one return per order, the reasons offered.
* Warranty: the usual time and who gives it (brand or shop), a "Claim warranty"
  button, brand service numbers.
* Each product can keep the shop's rule, or be "not returnable" / have its own
  days, and have no warranty / its own warranty.

Edited in 369 Mart > Page building > Help, Rules & About us (Returns and
Warranty tabs). The policy pages are rules pages there too.
"""

from dateutil.relativedelta import relativedelta

from odoo import api, fields, models
from odoo.exceptions import UserError

DEFAULT_REASONS = 'Damaged or broken\nWrong item sent\nItem missing parts\nNot as shown'


def _lines(text):
    return [x.strip() for x in (text or '').splitlines() if x.strip()]


class Mart369Config(models.Model):
    _inherit = 'mart369.config'

    returns_enabled = fields.Boolean(string='Customers can return items', default=False)
    return_days = fields.Integer(string='Days after delivery', default=7)
    return_refund = fields.Boolean(string='Money back', default=True)
    return_replace = fields.Boolean(string='Same item again', default=True)
    return_pickup_fee = fields.Float(string='Pickup charge (0 = free)', default=0.0)
    return_photo = fields.Boolean(string='Customer must add a photo', default=True)
    return_once = fields.Boolean(string='Only one return per order', default=True)
    return_reasons = fields.Text(string='Reasons offered', default=DEFAULT_REASONS)
    return_never = fields.Text(string="Things that can't be returned")

    warranty_enabled = fields.Boolean(string='Show warranty', default=False)
    warranty_months = fields.Integer(string='Usual warranty (months)', default=12)
    warranty_by = fields.Selection([('brand', 'The brand'), ('shop', 'Our shop')],
                                   string='Who gives it', default='brand')
    warranty_claim = fields.Boolean(string='"Claim warranty" button', default=True)
    warranty_brands = fields.Text(string='Brand service numbers',
                                  help='One per line: "Brand | phone".')

    # ------------------------------------------------------------ reading

    @api.model
    def _mart369_returns_rules(self):
        c = self.sudo()._get()
        return {
            'on': bool(c.returns_enabled), 'days': c.return_days or 7,
            'refund': bool(c.return_refund), 'replace': bool(c.return_replace),
            'pickupFee': c.return_pickup_fee or 0.0, 'photo': bool(c.return_photo),
            'once': bool(c.return_once), 'reasons': _lines(c.return_reasons),
            'never': _lines(c.return_never),
        }

    @api.model
    def _mart369_warranty_rules(self):
        c = self.sudo()._get()
        brands = []
        for line in _lines(c.warranty_brands):
            name, _sep, phone = line.partition('|')
            brands.append([name.strip(), phone.strip()])
        return {'on': bool(c.warranty_enabled), 'months': c.warranty_months,
                'by': c.warranty_by or 'brand', 'claim': bool(c.warranty_claim), 'brands': brands}

    @api.model
    def mart369_returns_desk_get(self):
        """For the Help, Rules & About us screen."""
        return {'returns': self._mart369_returns_rules(), 'warranty': self._mart369_warranty_rules()}

    @api.model
    def mart369_returns_desk_save(self, what, values):
        if not (self.env.user.has_group('base.group_system')
                or self.env.user.has_group('website.group_website_designer')
                or self.env.user.has_group('sales_team.group_sale_manager')):
            raise UserError(self.env._('You may not change these settings.'))
        values = values if isinstance(values, dict) else {}
        vals = {}
        if what == 'returns':
            if 'on' in values:
                vals['returns_enabled'] = bool(values['on'])
            if 'days' in values:
                days = int(values['days'] or 0)
                if not 1 <= days <= 90:
                    raise UserError(self.env._('Choose between 1 and 90 days.'))
                vals['return_days'] = days
            for key, field in (('refund', 'return_refund'), ('replace', 'return_replace'),
                               ('photo', 'return_photo'), ('once', 'return_once')):
                if key in values:
                    vals[field] = bool(values[key])
            if 'pickupFee' in values:
                vals['return_pickup_fee'] = max(0.0, float(values['pickupFee'] or 0))
            if 'reasons' in values:
                vals['return_reasons'] = '\n'.join(x.strip() for x in values['reasons'] if x.strip())
            if 'never' in values:
                vals['return_never'] = '\n'.join(x.strip() for x in values['never'] if x.strip())
            refund = vals.get('return_refund', self._get().return_refund)
            replace = vals.get('return_replace', self._get().return_replace)
            if not (refund or replace):
                raise UserError(self.env._('Keep "Money back" or "Same item again" on.'))
        elif what == 'warranty':
            if 'on' in values:
                vals['warranty_enabled'] = bool(values['on'])
            if 'months' in values:
                vals['warranty_months'] = max(0, int(values['months'] or 0))
            if values.get('by') in ('brand', 'shop'):
                vals['warranty_by'] = values['by']
            if 'claim' in values:
                vals['warranty_claim'] = bool(values['claim'])
            if 'brands' in values:
                vals['warranty_brands'] = '\n'.join(
                    '%s | %s' % (b[0].strip(), (b[1] or '').strip())
                    for b in values['brands'] if b and (b[0] or '').strip())
        if vals:
            self.sudo()._get().write(vals)
        return self.mart369_returns_desk_get()


class ProductTemplate(models.Model):
    _inherit = 'product.template'

    mart369_return_rule = fields.Selection(
        [('shop', "Use the shop's rule"), ('no', "Can't be returned"), ('days', 'Its own number of days')],
        string='Returns', default='shop')
    mart369_return_days = fields.Integer(string='Return days')
    mart369_warranty_rule = fields.Selection(
        [('shop', 'Usual warranty'), ('none', 'No warranty'), ('own', 'Its own warranty')],
        string='Warranty', default='shop')
    mart369_warranty_months = fields.Integer(string='Warranty months')
    mart369_warranty_by = fields.Selection([('brand', 'The brand'), ('shop', 'Our shop')],
                                           string='Warranty from')

    def _mart369_return_days_for(self, rules):
        """None = not returnable; else the days for this product."""
        self.ensure_one()
        if not rules['on'] or self.mart369_return_rule == 'no':
            return None
        if self.mart369_return_rule == 'days' and self.mart369_return_days > 0:
            return self.mart369_return_days
        return rules['days']

    def _mart369_warranty_for(self, rules):
        """(months, by) or None."""
        self.ensure_one()
        if not rules['on'] or self.mart369_warranty_rule == 'none':
            return None
        if self.mart369_warranty_rule == 'own' and self.mart369_warranty_months > 0:
            return self.mart369_warranty_months, self.mart369_warranty_by or rules['by']
        return (rules['months'], rules['by']) if rules['months'] > 0 else None


def _months_text(months):
    if months % 12 == 0:
        years = months // 12
        return '%s year%s' % (years, '' if years == 1 else 's')
    return '%s month%s' % (months, '' if months == 1 else 's')


class SaleOrder(models.Model):
    _inherit = 'sale.order'

    def _mart369_delivered_at(self):
        stamp = self.mart369_stamp_ids.filtered(lambda s: s.state == 'delivered')[:1]
        return stamp.at if stamp else False

    def _mart369_return_policy(self):
        """What this order may ask for, now - the page shows it, the route
        enforces it."""
        self.ensure_one()
        rules = self.env['mart369.config']._mart369_returns_rules()
        out = {'on': rules['on'], 'can': False, 'why': ''}
        if not rules['on']:
            return out
        days = [d for d in (line.product_id.product_tmpl_id._mart369_return_days_for(rules)
                            for line in self.order_line.filtered(lambda l: l.product_id and not l.display_type))
                if d]
        out.update({'refund': rules['refund'], 'replace': rules['replace'], 'photo': rules['photo'],
                    'pickupFee': rules['pickupFee'], 'reasons': rules['reasons'],
                    'days': max(days) if days else 0})
        delivered = self._mart369_delivered_at()
        if self.mart369_state != 'delivered' or not delivered:
            out['why'] = 'not_delivered'
            return out
        if not days:
            out['why'] = 'not_returnable'
            return out
        until = delivered + relativedelta(days=max(days))
        out['until'] = int(until.timestamp() * 1000)
        if fields.Datetime.now() > until:
            out['why'] = 'too_late'
            return out
        if rules['once'] and self.mart369_return_ids:
            out['why'] = 'already'
            return out
        out['can'] = True
        out['left'] = max(0, (until - fields.Datetime.now()).days + 1)
        return out

    def _mart369_warranty_lines(self):
        """[{name, months, text, until, by, phone}] for the order page."""
        self.ensure_one()
        rules = self.env['mart369.config']._mart369_warranty_rules()
        if not rules['on']:
            return []
        delivered = self._mart369_delivered_at()
        phones = {b[0].strip().lower(): b[1] for b in rules['brands']}
        out = []
        for line in self.order_line.filtered(lambda l: l.product_id and not l.display_type):
            tmpl = line.product_id.product_tmpl_id
            got = tmpl._mart369_warranty_for(rules)
            if not got:
                continue
            months, by = got
            # The brand's number: the first listed brand whose name is in the
            # product's name (e.g. "Logitech" in "Logitech K380").
            pname = (line.product_id.display_name or '').lower()
            phone = next((p for b, p in phones.items() if b and b in pname), '')
            out.append({
                'name': line.product_id.display_name, 'months': months,
                'text': '%s %s warranty' % (_months_text(months), 'brand' if by == 'brand' else 'shop'),
                'until': int((delivered + relativedelta(months=months)).timestamp() * 1000) if delivered else None,
                'by': by, 'phone': phone if by == 'brand' else '',
            })
        return out

    def _mart369_serialize(self):
        data = super()._mart369_serialize()
        data['returnPolicy'] = self._mart369_return_policy()
        warranty = self.env['mart369.config']._mart369_warranty_rules()
        data['warranty'] = {'on': warranty['on'], 'claim': warranty['claim'],
                            'lines': self._mart369_warranty_lines()}
        return data
