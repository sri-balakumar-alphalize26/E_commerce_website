"""A more accurate support bot (4 Dec 2026), without any outside service.

1. Spelling mistakes and other words: "refnd", "retun", "cancle", "money back"
   are read as refund / return / cancel before the rules look at the message.
2. The shop's own Help questions (369 Mart > Page building > Help, Rules &
   About us) answer anything no rule caught: the best-matching question's
   answer is given.
3. "Did you mean...?": when nothing is a clear match, up to three likely Help
   questions come back as buttons instead of a guess.

The rules (bot_rules.xml) still go first - they know the customer's orders.
"""

import difflib
import re

from odoo import api, models
from odoo.tools import html2plaintext

# Whole phrases first, then single words: what customers type -> the word the
# rules know.
PHRASES = [
    (r'\bmoney\s+back\b', ' refund '), (r'\bget\s+my\s+money\b', ' refund '),
    (r'\bsend\s+(it\s+)?back\b', ' return '), (r'\bgive\s+(it\s+)?back\b', ' return '),
    (r'\bwhere\s+is\s+my\b', ' track order '), (r'\bnot\s+(yet\s+)?(arrived|received|come)\b', ' track order '),
    (r'\bstop\s+(my\s+)?order\b', ' cancel '), (r'\bdon\'?t\s+want\b', ' cancel '),
    (r'\bbroken\b|\bnot\s+working\b', ' damaged '), (r'\bwrong\s+(thing|product)\b', ' wrong item '),
    (r'\bcash\s+on\s+delivery\b|\bcod\b', ' payment cash '), (r'\bupi\b|\bcard\b', ' payment '),
    (r'\bhow\s+long\b|\bwhen\s+will\b', ' delivery time '), (r'\bguarantee\b', ' warranty '),
    (r'\bpromo\b|\bvoucher\b|\bdiscount\s+code\b', ' coupon '), (r'\bhuman\b|\bperson\b|\bcall\s+me\b', ' agent '),
]
# The words the rules are written with: a misspelt word close to one of these
# is read as it ("refnd" -> refund).
VOCAB = ['refund', 'return', 'replace', 'cancel', 'cancelled', 'order', 'orders', 'track', 'tracking',
         'delivery', 'deliver', 'delivered', 'payment', 'paid', 'wallet', 'coupon', 'coupons', 'offer',
         'damaged', 'missing', 'wrong', 'warranty', 'invoice', 'address', 'agent', 'status', 'rider',
         'late', 'delay', 'money', 'charge', 'charged', 'exchange', 'help', 'account', 'login', 'password']
STOP = {'a', 'an', 'the', 'i', 'my', 'me', 'is', 'are', 'to', 'of', 'for', 'and', 'or', 'it', 'in',
        'on', 'do', 'does', 'can', 'how', 'what', 'when', 'where', 'why', 'will', 'you', 'your', 'we',
        'our', 'be', 'with', 'this', 'that', 'there', 'please', 'pls', 'plz', 'hi', 'hello'}


def _words(text):
    return [w for w in re.findall(r'[a-z0-9]+', (text or '').lower()) if w not in STOP and len(w) > 1]


class Mart369Bot(models.AbstractModel):
    _inherit = 'mart369.bot'

    # ------------------------------------------------- 2. spelling + words
    @api.model
    def _mart369_normalise(self, typed):
        """The message with phrases and misspelt words read the shop's way.
        The original words stay, the readings are added, so nothing that
        matched before stops matching."""
        typed = (typed or '').lower()
        extra = []
        for pattern, word in PHRASES:
            if re.search(pattern, typed):
                extra.append(word.strip())
        for w in re.findall(r'[a-z]+', typed):
            if len(w) >= 4 and w not in VOCAB:
                close = difflib.get_close_matches(w, VOCAB, n=1, cutoff=0.8)
                if close:
                    extra.append(close[0])
        return (typed + ' ' + ' '.join(extra)).strip() if extra else typed

    @api.model
    def _mart369_rule_reply(self, partner, typed, guest=False):
        return super()._mart369_rule_reply(partner, self._mart369_normalise(typed), guest=guest)

    # -------------------------------------------- 1. the shop's Help answers
    @api.model
    def _mart369_faqs(self):
        if 'mart369.info.faq' not in self.env:
            return []
        faqs = self.env['mart369.info.faq'].sudo().search([])
        return [(f.question or '', html2plaintext(f.answer or '').strip()) for f in faqs if f.question]

    @api.model
    def _mart369_faq_scores(self, typed):
        """[(score 0..1, question, answer)] best first."""
        mine = set(_words(self._mart369_normalise(typed)))
        if not mine:
            return []
        out = []
        for q, a in self._mart369_faqs():
            theirs = set(_words(q))
            if not theirs:
                continue
            hits = len(mine & theirs)
            # A little credit for words that are nearly the same.
            near = sum(1 for w in mine - theirs
                       if difflib.get_close_matches(w, list(theirs), n=1, cutoff=0.85))
            score = (hits + 0.5 * near) / max(len(theirs), 1)
            if hits or near:
                out.append((score, q, a))
        out.sort(key=lambda x: -x[0])
        return out

    # ------------------------------------------------ 3. "did you mean...?"
    @api.model
    def _mart369_reply(self, partner, text, guest=False):
        typed = (text or '').strip().lower()
        if not typed:
            return super()._mart369_reply(partner, text, guest=guest)
        # A Help question tapped as a button, or typed word for word.
        for q, a in self._mart369_faqs():
            if typed.rstrip('?.! ') == q.lower().rstrip('?.! '):
                return {'text': a}
        rule, reply = self._mart369_rule_reply(partner, typed, guest)
        if reply:
            return reply
        scores = self._mart369_faq_scores(typed)
        if scores and scores[0][0] >= 0.5 and (len(scores) == 1 or scores[0][0] - scores[1][0] >= 0.15):
            return {'text': scores[0][2]}
        if scores:
            return {'text': 'Did you mean one of these? Tap one, or ask me another way.',
                    'chips': [q for _s, q, _a in scores[:3]] + ['Talk to an agent']}
        return self._mart369_fallback()


# ---------------------------------------------------------------- switches
# Whatever the shop has switched off is never spoken of (4 Dec 2026): the 369
# Wallet, loyalty points, coupons, returns and warranty. A sentence, button or
# topic chip about an "off" thing is dropped; if nothing is left, a plain line
# says so.
OFF_WORDS = {
    'wallet': re.compile(r'\bwallet\b', re.I),
    'points': re.compile(r'\bloyalty\b|\bpoints?\b', re.I),
    'coupons': re.compile(r'\bcoupons?\b|\bpromo\b|\bscratch\b|\brewards?\b', re.I),
    'returns': re.compile(r'\breturns?\b|\breplace(ment)?\b|\bexchange\b', re.I),
    'warranty': re.compile(r'\bwarranty\b', re.I),
}
OFF_TEXT = {
    'wallet': "We don't have a 369 Wallet at the moment.",
    'points': "We don't have loyalty points at the moment.",
    'coupons': 'There are no coupon offers at the moment.',
    'returns': "We don't take returns at the moment. If an item arrived damaged or wrong, tell me here and we will help.",
    'warranty': 'For warranty questions, tell me here and our team will help.',
}
KIND_FEATURE = {'wallet': 'wallet', 'coupons': 'coupons', 'return': 'returns', 'points': 'points', 'loyalty': 'points'}


class Mart369BotSwitches(models.AbstractModel):
    _inherit = 'mart369.bot'

    @api.model
    def _mart369_off_features(self):
        """The features switched off right now."""
        off = set()
        if 'loyalty.card' in self.env:
            Card = self.env['loyalty.card'].sudo()
            if hasattr(Card, '_mart369_wallet_on') and not Card._mart369_wallet_on():
                off.add('wallet')
        Config = self.env['mart369.config'].sudo()
        config = Config._get()
        if 'coupons_enabled' in config._fields and not config.coupons_enabled:
            off.add('coupons')
        if 'loyalty_enabled' in config._fields and not config.loyalty_enabled:
            off.add('points')
        if hasattr(Config, '_mart369_returns_rules'):
            if not Config._mart369_returns_rules()['on']:
                off.add('returns')
            if not Config._mart369_warranty_rules()['on']:
                off.add('warranty')
        return off

    @api.model
    def _mart369_scrub(self, reply, off, kind=None):
        """`reply` without anything about the features in `off`."""
        if not off or not isinstance(reply, dict):
            return reply
        words = [OFF_WORDS[f] for f in off]
        bad = lambda s: any(w.search(s or '') for w in words)  # noqa: E731
        feature = KIND_FEATURE.get(kind or '')
        if feature in off:
            return {'text': OFF_TEXT[feature], 'chips': [c for c in START_CHIPS_SAFE if not bad(c)]}
        text = reply.get('text') or ''
        if bad(text):
            sentences = re.split(r'(?<=[.!?])\s+', text)
            kept = [s for s in sentences if not bad(s)]
            text = ' '.join(kept).strip()
            if not text:
                hit = next(f for f in off if OFF_WORDS[f].search(reply.get('text') or ''))
                text = OFF_TEXT[hit]
        out = dict(reply, text=text)
        if out.get('actions'):
            out['actions'] = [a for a in out['actions']
                              if not bad(a.get('label')) and not bad(' '.join(str(x) for x in a.get('go') or []))]
        if out.get('chips'):
            out['chips'] = [c for c in out['chips'] if not bad(c)]
        return {k: v for k, v in out.items() if v not in (None, [], '')}

    @api.model
    def _mart369_answer(self, rule, ctx):
        return self._mart369_scrub(super()._mart369_answer(rule, ctx),
                                   self._mart369_off_features(), kind=rule.kind)

    @api.model
    def _mart369_reply(self, partner, text, guest=False):
        return self._mart369_scrub(super()._mart369_reply(partner, text, guest=guest),
                                   self._mart369_off_features())

    @api.model
    def _mart369_greeting(self, partner):
        return self._mart369_scrub(super()._mart369_greeting(partner), self._mart369_off_features())

    @api.model
    def _mart369_fallback(self):
        return self._mart369_scrub(super()._mart369_fallback(), self._mart369_off_features())


START_CHIPS_SAFE = ['Track my order', 'Cancel an order', 'Payment issue', 'Delivery charges', 'Talk to an agent']
