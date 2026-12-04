"""The Returns and Warranty badges under the price follow the shop's switches
and each product's own rule (mart369_order return_rules.py, 4 Dec 2026).

Off: the badge is not shown. On: "7-day return or replacement" from the days
(the product's own days when it has them), or "Not returnable"; the warranty
badge says the product's warranty ("1 year brand warranty").
Without mart369_order installed nothing changes.
"""

from odoo import api, models


def _months_text(months):
    if months % 12 == 0:
        years = months // 12
        return '%s year%s' % (years, '' if years == 1 else 's')
    return '%s month%s' % (months, '' if months == 1 else 's')


class Mart369ProductPage(models.AbstractModel):
    _inherit = 'mart369.product.page'

    @api.model
    def details(self, product, shown=None, keys=None):
        d = super().details(product, shown=shown, keys=keys)
        Config = self.env['mart369.config']
        if not hasattr(Config, '_mart369_returns_rules'):
            return d
        tmpl = product.product_tmpl_id if 'product_tmpl_id' in product._fields else product
        returns = Config._mart369_returns_rules()
        warranty = Config._mart369_warranty_rules()
        trust = [t for t in (d.get('trust') or []) if t.get('key') not in ('returns', 'warranty')]
        extra = []
        if returns['on']:
            days = tmpl._mart369_return_days_for(returns)
            if days:
                what = ('return or replacement' if returns['refund'] and returns['replace']
                        else 'return' if returns['refund'] else 'replacement')
                extra.append({'key': 'returns', 'text': '%s-day %s' % (days, what)})
            else:
                extra.append({'key': 'returns', 'text': 'Not returnable'})
        if warranty['on']:
            got = tmpl._mart369_warranty_for(warranty)
            if got:
                months, by = got
                extra.append({'key': 'warranty', 'text': '%s %s warranty' % (
                    _months_text(months), 'brand' if by == 'brand' else 'shop')})
        d['trust'] = extra + trust
        if not d['trust']:
            d.pop('trust', None)
        return d
