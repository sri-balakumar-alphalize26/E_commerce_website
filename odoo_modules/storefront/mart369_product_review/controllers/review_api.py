"""The reviewer's side of new products, for the app's admin console.

A new product does not go straight into the shop. Somebody uploads it, it waits
in a queue, and a reviewer looks at it: the price, the photos, the details. The
reviewer then puts it in the shop, asks a question, or sends it back. These
routes are what the review screens talk to.

The same two rules as every other admin controller in the suite:

* **The group is checked on every route**, first. Somebody who is neither a
  reviewer nor an editor is refused, not handed an empty list.
* **Nothing is sudo'd here.** Records are read and written as the person signed
  in. Where a step really needs more (a notice to other reviewers, a system
  write), the model method already does it, and says why.

Reviewer-only steps (Put in shop, Ask, Send back...) are enforced inside the
model methods, so an uploader calling them gets a plain 403 from there.
"""

import logging
from datetime import datetime, time, timedelta

import pytz

from odoo import fields, http
from odoo.exceptions import AccessError, UserError, ValidationError
from odoo.http import request
from odoo.tools import file_open

_logger = logging.getLogger(__name__)

_GET = {'type': 'http', 'auth': 'user', 'methods': ['GET'],
        'csrf': False, 'sitemap': False}
_POST = {'type': 'http', 'auth': 'user', 'methods': ['POST'],
         'csrf': False, 'sitemap': False}
_GET_POST = {'type': 'http', 'auth': 'user', 'methods': ['GET', 'POST'],
             'csrf': False, 'sitemap': False}

REVIEWER_GROUP = 'mart369_product_review.group_reviewer'
EDITOR_GROUP = 'website.group_website_designer'
MANAGER_GROUP = 'mart369_roles.group_manager'
OWNER_GROUP = 'mart369_product_review.group_review_admin'
STATES = ('not_ready', 'pending', 'doubt', 'rejected', 'live')
CHECKED = ('put_in_shop', 'asked', 'sent_back')
ACTIONS = ('send', 'put_in_shop', 'ask', 'send_back', 'take_back', 'info_ok')


class Mart369ProductReviewApi(http.Controller):

    # --------------------------------------------------------------- helpers

    def _json(self, payload, status=200):
        return request.make_json_response(payload, status=status)

    def _fail(self, error, field=None, status=400):
        payload = {'ok': False, 'error': error}
        if field:
            payload['field'] = field
        return self._json(payload, status=status)

    def _body(self):
        try:
            data = request.get_json_data()
        except Exception:  # noqa: BLE001
            data = None
        return data if isinstance(data, dict) else {}

    def _may_use(self):
        """Refused, not filtered. A shopper must not learn this exists."""
        user = request.env.user
        return user.has_group(REVIEWER_GROUP) or user.has_group(EDITOR_GROUP)

    def _is_manager(self):
        return request.env.user.has_group(MANAGER_GROUP) or request.env.user.has_group(OWNER_GROUP)

    def _run(self, fn):
        """Every route: group first, then Odoo's own errors as plain answers."""
        if not self._may_use():
            return self._fail('You do not have access to this.', status=403)
        try:
            return fn()
        except AccessError as exc:
            return self._fail(str(exc), status=403)
        except (UserError, ValidationError) as exc:
            return self._fail(str(exc))

    def _product(self, pid):
        product = request.env['product.template'].with_context(active_test=False).browse(pid).exists()
        if not product:
            raise UserError('That item is not there any more.')
        return product

    def _since(self, hours):
        try:
            hours = float(hours or 0)
        except (TypeError, ValueError):
            hours = 0
        return fields.Datetime.now() - timedelta(hours=hours) if hours > 0 else None

    def _today_start(self):
        return fields.Datetime.now().replace(hour=0, minute=0, second=0, microsecond=0)

    @staticmethod
    def _m2o(rec):
        return (rec.id, rec.display_name or '') if rec else (None, '')

    # ----------------------------------------------------------- item payload

    def _item(self, product, lists=False):
        """The item for the room. The pick lists (categories, units, taxes)
        never change while reviewing, so they are sent only when asked for
        (the first open); saves leave them out."""
        payload = self._item_core(product)
        if lists:
            payload['lists'] = self._lists(product)
        return payload

    def _lists(self, product):
        env = request.env
        lists = {
            'categories': [{'id': c.id, 'name': c.complete_name}
                           for c in env['product.category'].search([], order='complete_name')],
            'uoms': [{'id': u.id, 'name': u.name} for u in env['uom.uom'].search([])],
            'taxes': [],
        }
        if 'account.tax' in env:
            # This company's active sale taxes, each name once - not every
            # company's copy of "5%".
            seen, taxes = set(), []
            for t in env['account.tax'].search([('type_tax_use', '=', 'sale'), ('active', '=', True),
                                                ('company_id', 'in', [env.company.id, False])]):
                if t.name not in seen or t.id in product.taxes_id.ids:
                    seen.add(t.name)
                    taxes.append({'id': t.id, 'name': t.name})
            lists['taxes'] = taxes
        return lists

    def _item_core(self, product):
        env = request.env
        me = env.user
        categ_id, categ_name = self._m2o(product.categ_id)
        uom_id, uom_name = self._m2o(product.uom_id)
        in_stock = None
        variants = product.product_variant_ids
        if 'free_qty' in variants._fields:
            in_stock = sum(variants.mapped('free_qty'))
        return {
            'ok': True,
            'card': product._mart369_review_card(),
            'fields': {
                'price': product.list_price, 'cost': product.standard_price,
                'categId': categ_id, 'categName': categ_name, 'type': product.type,
                'ref': product.default_code or '', 'barcode': product.barcode or '',
                'uomId': uom_id, 'uomName': uom_name,
                'taxIds': product.taxes_id.ids, 'taxNames': product.taxes_id.mapped('name'),
                'inStock': in_stock,
                # The old price shown struck through, when the shop has one.
                'mrp': product.compare_list_price if 'compare_list_price' in product._fields else None,
            },
            'mainPhoto': '/web/image/product.template/%s/image_1024?u=%s' % (
                product.id, fields.Datetime.to_string(product.write_date) or ''),
            'hasMain': product._mart369_review_has_main(),
            'mainStatus': product.review_main_status or 'todo',
            'mainLocked': bool(product.review_new_photo),
            'photos': [i._mart369_row() for i in
                       product.with_context(active_test=False).product_template_image_ids],
            'problems': product._mart369_ready_problems(),
            'infoOk': bool(product.review_info_ok),
            'notes': [n._mart369_row(me) for n in product.review_note_ids],
            'history': [l._mart369_row(me) for l in product.review_log_ids[:50]],
        }

    # ---------------------------------------------------------------- queue

    @http.route('/369mart/admin/review/queue', **_GET)
    def queue(self, state='pending', q='', hours='', **kwargs):
        def go():
            base = [('active', '=', True)]
            if q:
                base += ['|', '|', ('name', 'ilike', q), ('review_submitted_by.name', 'ilike', q),
                         ('create_uid.name', 'ilike', q)]
            since = self._since(hours)
            if since:
                base += ['|', ('review_submitted_at', '>=', since),
                         '&', ('review_submitted_at', '=', False), ('create_date', '>=', since)]
            Product = request.env['product.template']
            # One grouped count for every state, not one query per state.
            found = dict(Product._read_group(base + [('review_state', 'in', STATES)],
                                             ['review_state'], ['__count']))
            counts = {s: found.get(s, 0) for s in STATES}
            counts['all'] = sum(counts.values())
            order = 'review_submitted_at asc, id asc'
            if state in ('all', '', None):
                # Everything the room needs in one call: the waiting items,
                # and from the shop only those with a new photo to check.
                rows = Product.search(base + [('review_state', 'in', [s for s in STATES if s != 'live'])],
                                      order=order, limit=1200)
                rows |= Product.search(base + [('review_state', '=', 'live'), ('review_new_photo', '=', True)],
                                       order=order, limit=300)
            else:
                rows = Product.search(base + [('review_state', '=', state)], order=order, limit=300)
            return self._json({'ok': True, 'rows': rows._mart369_review_cards(),
                               'counts': counts, 'found': len(rows)})
        return self._run(go)

    @http.route('/369mart/admin/review/item/<int:pid>', **_GET)
    def item(self, pid, lists='', **kwargs):
        return self._run(lambda: self._json(self._item(self._product(pid), lists=bool(lists))))

    # ---------------------------------------------------------------- fields

    @http.route('/369mart/admin/review/item/<int:pid>/fields', **_POST)
    def item_fields(self, pid, **kwargs):
        def go():
            product = self._product(pid)
            body = self._body()
            vals, said, undo = {}, [], {}

            def money(key, label, zero_ok):
                try:
                    value = float(body[key])
                except (TypeError, ValueError):
                    return None, self._fail('%s has to be a number' % label, key)
                if value < 0 or (value == 0 and not zero_ok):
                    return None, self._fail('%s can’t be %s' % (label, '0' if value == 0 else 'below 0'), key)
                return value, None

            if 'price' in body:
                value, err = money('price', 'Price', False)
                if err:
                    return err
                if value != product.list_price:
                    vals['list_price'] = value
                    said.append('Selling price %g → %g' % (product.list_price, value))
            if 'mrp' in body and 'compare_list_price' in product._fields:
                # MRP: the higher price shown crossed out (₹600) above our Sales Price (₹300).
                if body['mrp'] in (None, '', 0, '0'):
                    value = 0.0
                else:
                    value, err = money('mrp', 'MRP', True)
                    if err:
                        return err
                price = vals.get('list_price', product.list_price)
                if value and value <= price:
                    return self._fail('MRP must be higher than the Sales Price (%g)' % price, 'mrp')
                if value != (product.compare_list_price or 0.0):
                    vals['compare_list_price'] = value
                    said.append('MRP %g → %g' % (product.compare_list_price or 0, value))
            if 'cost' in body:
                value, err = money('cost', 'Cost', True)
                if err:
                    return err
                if value != product.standard_price:
                    vals['standard_price'] = value
                    said.append('Cost %g → %g' % (product.standard_price, value))
            if 'barcode' in body:
                code = str(body['barcode'] or '').strip()
                if code and (not code.isdigit() or len(code) not in (8, 12, 13)):
                    return self._fail('Barcode has 8, 12 or 13 numbers', 'barcode')
                if code and request.env['product.product'].with_context(active_test=False).search_count(
                        [('barcode', '=', code), ('product_tmpl_id', '!=', product.id)]):
                    return self._fail('Another item already has this barcode', 'barcode')
                if code != (product.barcode or ''):
                    vals['barcode'] = code or False
                    said.append('Barcode %s → %s' % (product.barcode or '-', code or '-'))
            if 'ref' in body:
                ref = str(body['ref'] or '').strip()
                if ref and request.env['product.template'].with_context(active_test=False).search_count(
                        [('default_code', '=', ref), ('id', '!=', product.id)]):
                    return self._fail('Another item already has this code', 'ref')
                if ref != (product.default_code or ''):
                    vals['default_code'] = ref or False
                    said.append('Code %s → %s' % (product.default_code or '-', ref or '-'))
            if body.get('categId') and int(body['categId']) != product.categ_id.id:
                categ = request.env['product.category'].browse(int(body['categId'])).exists()
                if not categ:
                    return self._fail('Pick a category from the list', 'categId')
                vals['categ_id'] = categ.id
                said.append('Category %s → %s' % (product.categ_id.display_name or '-', categ.display_name))
            if body.get('type') and body['type'] != product.type:
                vals['type'] = body['type']
                said.append('Type %s → %s' % (product.type, body['type']))
            if body.get('uomId') and int(body['uomId']) != product.uom_id.id:
                uom = request.env['uom.uom'].browse(int(body['uomId'])).exists()
                if not uom:
                    return self._fail('Pick a unit from the list', 'uomId')
                vals['uom_id'] = uom.id
                said.append('Unit %s → %s' % (product.uom_id.name or '-', uom.name))
            if isinstance(body.get('taxIds'), list):
                ids = sorted(int(t) for t in body['taxIds'])
                if ids != sorted(product.taxes_id.ids):
                    vals['taxes_id'] = [(6, 0, ids)]
                    said.append('Taxes %s → %s' % (
                        ', '.join(product.taxes_id.mapped('name')) or '-',
                        ', '.join(request.env['account.tax'].browse(ids).mapped('name')) or '-'))
            if vals:
                for key in vals:
                    old = product[key]
                    if key == 'taxes_id':
                        old = old.ids
                    elif key in ('categ_id', 'uom_id'):
                        old = old.id or False
                    undo[key] = old
                product.write(vals)
                product._mart369_review_log('changed', ' · '.join(said), undo=undo)
            return self._json(self._item(product))
        return self._run(go)

    # --------------------------------------------------------------- actions

    @http.route('/369mart/admin/review/item/<int:pid>/<string:action>', **_POST)
    def item_action(self, pid, action, **kwargs):
        def go():
            if action not in ACTIONS:
                return self._fail('Unknown step.', status=404)
            product = self._product(pid)
            body = self._body()
            reasons = body.get('reasons') if isinstance(body.get('reasons'), list) else []
            note = body.get('note') or ''
            if action == 'send':
                product.mart369_review_send()
            elif action == 'put_in_shop':
                product.mart369_review_put_in_shop()
            elif action == 'ask':
                product.mart369_review_ask(reasons, note)
            elif action == 'send_back':
                product.mart369_review_send_back(reasons, note)
            elif action == 'take_back':
                product.mart369_review_take_back(body.get('reason') or '')
            else:
                product.mart369_review_info_ok(bool(body.get('ok', True)))
            return self._json(self._item(product))
        return self._run(go)

    @http.route('/369mart/admin/review/item/<int:pid>/putback/<int:log_id>', **_POST)
    def item_put_back(self, pid, log_id, **kwargs):
        def go():
            product = self._product(pid)
            product.mart369_review_put_back(log_id)
            return self._json(self._item(product))
        return self._run(go)

    @http.route('/369mart/admin/review/item/<int:pid>/photo/<int:photo_id>', **_POST)
    def item_photo(self, pid, photo_id, **kwargs):
        def go():
            product = self._product(pid)
            product.mart369_review_photo(photo_id, self._body().get('status'))
            return self._json(self._item(product))
        return self._run(go)

    # ----------------------------------------------------------------- notes

    @http.route('/369mart/admin/review/note/<int:nid>/answer', **_POST)
    def note_answer(self, nid, **kwargs):
        def go():
            note = request.env['mart369.product.review.note'].browse(nid).exists()
            if not note:
                return self._fail('That note is not there any more.', status=404)
            note.mart369_answer(self._body().get('answer') or '')
            return self._json({'ok': True, 'note': note._mart369_row(request.env.user)})
        return self._run(go)

    @http.route('/369mart/admin/review/notes', **_GET)
    def notes(self, period='week', kind='all', **kwargs):
        def go():
            me = request.env.user
            now = fields.Datetime.now()
            domain = []
            if period == 'day':
                domain.append(('create_date', '>=', self._today_start()))
            elif period == 'week':
                domain.append(('create_date', '>=', now - timedelta(days=7)))
            if period != 'all':
                domain += ['|', ('status', '!=', 'cleared'), ('cleared_at', '>=', now - timedelta(days=7))]
            if kind in ('question', 'send_back'):
                domain.append(('kind', '=', kind))
            notes = request.env['mart369.product.review.note'].search(domain, order='create_date desc')
            sections = []
            for user in sorted(notes.raised_by, key=lambda u: (u != me, u.name or '')):
                mine = notes.filtered(lambda n, u=user: n.raised_by == u)
                sections.append({
                    'userId': user.id, 'name': 'You' if user == me else user.name, 'mine': user == me,
                    'counts': {s: len(mine.filtered(lambda n, s=s: n.status == s))
                               for s in ('open', 'answered', 'cleared')},
                    'items': [n._mart369_row(me) for n in mine],
                })
            return self._json({'ok': True, 'sections': sections})
        return self._run(go)

    # ------------------------------------------------------------- dashboard

    def _counts(self, logs):
        def n(*actions):
            return len(logs.filtered(lambda l: l.action in actions))
        return {'checked': n(*CHECKED), 'putInShop': n('put_in_shop'), 'asked': n('asked'),
                'sentBack': n('sent_back'), 'priceChanges': n('changed'), 'photoBad': n('photo_bad')}

    @http.route('/369mart/admin/review/dashboard', **_GET)
    def dashboard(self, **kwargs):
        def go():
            env = request.env
            me = env.user
            Product = env['product.template']
            today = env['mart369.product.review.log'].search(
                [('create_date', '>=', self._today_start())], order='create_date asc')
            waiting = Product.search_count([('review_state', '=', 'pending')])
            done_today = len(today.filtered(lambda l: l.action in CHECKED))
            reviewers = env['mart369.product.review.notice']._mart369_reviewers()
            mine = today.filtered(lambda l: l.user_id == me)
            payload = {
                'ok': True, **self._counts(mine),
                'perHour': mine._mart369_per_hour(me),
                'avgSeconds': mine._mart369_avg_seconds(),
                'feed': [l._mart369_row(me) for l in mine.sorted(lambda l: (l.create_date, l.id), reverse=True)[:30]],
                'waiting': waiting,
                'notReady': Product.search_count([('review_state', '=', 'not_ready')]),
                'openQuestions': env['mart369.product.review.note'].search_count([('status', '=', 'open')]),
                'doneToday': done_today, 'reviewers': len(reviewers),
                'goalEach': -(-(done_today + waiting) // max(1, len(reviewers))),
            }
            if self._is_manager():
                team = []
                for user in today.user_id | reviewers:
                    logs = today.filtered(lambda l, u=user: l.user_id == u)
                    c = self._counts(logs)
                    team.append({
                        'userId': user.id, 'name': user.name, 'checked': c['checked'],
                        'putInShop': c['putInShop'], 'asked': c['asked'], 'sentBack': c['sentBack'],
                        'avgSeconds': logs._mart369_avg_seconds(),
                        'first': fields.Datetime.to_string(logs[0].create_date) if logs else '',
                        'last': fields.Datetime.to_string(logs[-1].create_date) if logs else '',
                    })
                payload['team'] = sorted(team, key=lambda r: -r['checked'])
                payload['teamPerHour'] = today._mart369_per_hour(me)
                payload['teamAvgSeconds'] = today._mart369_avg_seconds()
            return self._json(payload)
        return self._run(go)

    @http.route('/369mart/admin/review/published', **_GET)
    def published(self, hours='24', user='', **kwargs):
        def go():
            if str(hours) not in ('1', '24', '48', '168', '720'):
                return self._fail('Pick a time from the list.', 'hours')
            domain = [('review_state', '=', 'live'), ('review_published_at', '>=', self._since(hours))]
            if not self._is_manager():
                domain.append(('review_published_by', '=', request.env.user.id))
            elif user:
                domain.append(('review_published_by', '=', int(user)))
            rows = request.env['product.template'].search(domain, order='review_published_at desc', limit=300)
            return self._json({'ok': True, 'rows': rows._mart369_review_cards(live_problems=True),
                               'found': len(rows)})
        return self._run(go)

    @http.route('/369mart/admin/review/report', **_GET)
    def report(self, **kwargs):
        def go():
            if not self._is_manager():
                return self._fail('Only a manager can see this.', status=403)
            try:
                start = fields.Date.to_date(kwargs.get('from')) or fields.Date.today()
                end = fields.Date.to_date(kwargs.get('to')) or start
            except ValueError:
                return self._fail('Pick a date from the calendar.', 'from')
            # the days are the reviewer's own days, not UTC ones (5 Dec 2026)
            tz = pytz.timezone(request.env.user.tz or request.env.company.partner_id.tz or 'UTC')
            def utc(day):
                return tz.localize(datetime.combine(day, time.min)).astimezone(pytz.utc).replace(tzinfo=None)
            domain = [('create_date', '>=', utc(start)),
                      ('create_date', '<', utc(end + timedelta(days=1)))]
            if kwargs.get('user'):
                domain.append(('user_id', '=', int(kwargs['user'])))
            logs = request.env['mart369.product.review.log'].search(domain, order='create_date desc')
            people = [{'userId': u.id, 'name': u.name,
                       **self._counts(logs.filtered(lambda l, u=u: l.user_id == u))}
                      for u in logs.user_id]
            me = request.env.user
            waits = [(l.create_date - l.product_id.review_submitted_at).total_seconds()
                     for l in logs.filtered(lambda l: l.action == 'put_in_shop')
                     if l.product_id.review_submitted_at and l.product_id.review_submitted_at <= l.create_date]
            return self._json({'ok': True, 'people': sorted(people, key=lambda r: -r['checked']),
                               'avgWaitSeconds': round(sum(waits) / len(waits)) if waits else None,
                               'rows': [l._mart369_row(me) for l in logs[:500]], 'found': len(logs)})
        return self._run(go)

    # --------------------------------------------------------------- notices

    @http.route('/369mart/admin/review/notices', **_GET)
    def notices(self, **kwargs):
        def go():
            Notice = request.env['mart369.product.review.notice']
            mine = [('user_id', '=', request.env.user.id)]
            rows = Notice.search(mine, order='create_date desc', limit=50)
            return self._json({
                'ok': True, 'rows': [n._mart369_row() for n in rows],
                'unread': Notice.search_count(mine + [('read', '=', False)]),
                'waiting': request.env['product.template'].search_count([('review_state', '=', 'pending')]),
            })
        return self._run(go)

    @http.route('/369mart/admin/review/notices/read', **_POST)
    def notices_read(self, **kwargs):
        def go():
            ids = self._body().get('ids')
            domain = [('user_id', '=', request.env.user.id), ('read', '=', False)]
            if isinstance(ids, list):
                domain.append(('id', 'in', [int(i) for i in ids]))
            request.env['mart369.product.review.notice'].search(domain).write({'read': True})
            return self._json({'ok': True})
        return self._run(go)

    # -------------------------------------------------------------- settings

    @http.route('/369mart/admin/review/settings', **_GET_POST)
    def settings(self, **kwargs):
        def go():
            Config = request.env['mart369.config']
            if request.httprequest.method == 'POST':
                if not request.env.user.has_group(OWNER_GROUP):
                    return self._fail('Only the Owner can change this.', status=403)
                Config.mart369_admin_save('review', self._body())
            return self._json({'ok': True, 'settings': Config.mart369_admin_settings().get('review', {})})
        return self._run(go)

    # ------------------------------------------------------------ who am I / staff tick

    @http.route('/369mart/admin/review/me', **_GET)
    def me(self, **kwargs):
        """What the console needs to draw the review menu for this person."""
        def go():
            user = request.env.user
            config = request.env['mart369.config'].sudo()._get()
            return self._json({'ok': True, 'installed': True, 'name': user.name, 'userId': user.id,
                               'reviewer': user.has_group(REVIEWER_GROUP),
                               'manager': self._is_manager(),
                               'owner': user.has_group(OWNER_GROUP),
                               'required': bool(config.review_required),
                               'idleMinutes': config.review_idle_minutes or 5})
        return self._run(go)

    @http.route('/369mart/admin/review/staff', **_GET)
    def staff(self, **kwargs):
        """Who has the Reviewer tick (for the Staff page)."""
        def go():
            group = request.env.ref(REVIEWER_GROUP)
            users = request.env['res.users'].sudo().search([('share', '=', False)])
            return self._json({'ok': True, 'reviewers': [u.id for u in users if group in u.all_group_ids]})
        return self._run(go)

    @http.route('/369mart/admin/review/staff/<int:uid>', **_POST)
    def staff_set(self, uid, **kwargs):
        def go():
            row = request.env['res.users'].mart369_staff_set_reviewer(uid, bool(self._body().get('on')))
            return self._json({'ok': True, 'row': row})
        return self._run(go)

    # ------------------------------------------------------------- the app page

    @http.route('/369mart/review/app', **_GET)
    def review_app(self, **kwargs):
        """The Review Room page itself, shown full size inside the back office."""
        if not self._may_use():
            return request.make_response('You do not have access to this.', status=403,
                                         headers=[('Content-Type', 'text/plain; charset=utf-8')])
        with file_open('mart369_product_review/static/app/review.html', 'rb') as fh:
            body = fh.read()
        return request.make_response(body, headers=[('Content-Type', 'text/html; charset=utf-8'),
                                                    ('Cache-Control', 'no-store')])


    # ------------------------------------------------------------ old products (Owner)

    @http.route('/369mart/admin/review/old', **_GET_POST)
    def old_products(self, **kwargs):
        def go():
            Template = request.env['product.template']
            if request.httprequest.method == 'POST':
                return self._json({'ok': True, **Template.mart369_review_send_old()})
            return self._json({'ok': True, **Template.mart369_review_old_status()})
        return self._run(go)

    @http.route('/369mart/admin/review/old/undo', **_POST)
    def old_products_undo(self, **kwargs):
        def go():
            return self._json({'ok': True, **request.env['product.template'].mart369_review_undo_old()})
        return self._run(go)
