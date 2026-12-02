/**
 * Product review desk - the website console's Product review section
 * (components/admin/review/AdminReview.jsx + ReviewRoom.jsx), inside the back
 * office. It reads and writes through the same /369mart/admin/review routes
 * (controllers/review_api.py) with the signed-in session, so both screens
 * always show the same thing.
 *
 * Plain shop words for sales staff, the "Fresh green" look (review_desk.scss),
 * our own dropdowns and modals - never the browser's confirm.
 */
import { Component, onMounted, onWillStart, onWillUnmount, useRef, useState } from "@odoo/owl";
import { registry } from "@web/core/registry";
import { useService } from "@web/core/utils/hooks";
import { Layout } from "@web/search/layout";
import { standardActionServiceProps } from "@web/webclient/actions/action_service";
import { Icon } from "@mart369/ui/icon";
import { Switch } from "@mart369/ui/switch";
import { Search } from "@mart369/ui/search";
import { Avatar } from "@mart369/ui/avatar";

const BASE = "/369mart/admin/review";
const POLL_MS = 60000;

/* ------------------------------------------------------------ small helpers */

async function api(path, body) {
    const opts = { credentials: "same-origin", headers: { "Content-Type": "application/json" } };
    if (body !== undefined) {
        opts.method = "POST";
        opts.body = JSON.stringify(body);
    }
    let res;
    try {
        res = await fetch(BASE + path, opts);
    } catch {
        throw new Error("We could not reach the shop.");
    }
    let data = null;
    try {
        data = await res.json();
    } catch {
        data = null;
    }
    if (!res.ok || !data || data.ok === false) {
        const err = new Error((data && data.error) || "We could not reach the shop. Try again in a moment.");
        err.status = res.status;
        err.field = data && data.field;
        throw err;
    }
    return data;
}

/* The server sends "YYYY-MM-DD HH:MM:SS" in UTC. */
const ts = (s) => (s ? Date.parse(String(s).replace(" ", "T") + "Z") : 0);
function ago(s) {
    if (!s) {
        return "";
    }
    const min = Math.round((Date.now() - ts(s)) / 60000);
    if (min < 1) {
        return "just now";
    }
    if (min < 60) {
        return `${min} min ago`;
    }
    const h = Math.round(min / 60);
    if (h < 24) {
        return `${h} h ago`;
    }
    const d = Math.round(h / 24);
    return d === 1 ? "yesterday" : `${d} days ago`;
}
const at = (s) => (s ? new Date(ts(s)).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" }) : "");
const dateShort = (s) => (s ? new Date(ts(s)).toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : "");
const when = (s) => {
    if (!s) {
        return "";
    }
    const d = new Date(ts(s));
    return isNaN(d) ? s : d.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
};
const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const rupees = (n) =>
    n === null || n === undefined || n === "" ? "-" : "₹" + Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 });
const isoDay = (t) => new Date(t + 5.5 * 3600000).toISOString().slice(0, 10);
const isTyping = (el) => el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName));

const STATE_LABEL = {
    pending: "To check", not_ready: "Missing info", doubt: "Question asked",
    rejected: "Sent back", live: "In shop", draft: "Not sent yet",
};

/** Shared bits every page template uses. */
class Page extends Component {
    static props = ["*"];
    setup() {
        this.STATE_LABEL = STATE_LABEL;
        this.ago = ago;
        this.at = at;
        this.when = when;
        this.plural = plural;
        this.rupees = rupees;
        this.dateShort = dateShort;
        this.notification = useService("notification");
    }
    flash(text, type = "success") {
        this.notification.add(text, { type });
    }
    delay(i) {
        return `animation-delay: ${Math.min(i * 35, 300)}ms`;
    }
}

/** Load a path, keep the last answer while reloading, optional polling. */
function useRead(comp, pathFn, { pollMs = 0 } = {}) {
    const s = useState({ data: null, error: null, loading: true });
    let timer = null;
    let alive = true;
    let lastPath = null;
    const go = async () => {
        const path = pathFn();
        if (!path) {
            return;
        }
        lastPath = path;
        s.loading = true;
        try {
            const data = await api(path);
            if (alive && path === lastPath) {
                s.data = data;
                s.error = null;
            }
        } catch (error) {
            if (alive) {
                s.error = error;
            }
        }
        if (alive) {
            s.loading = false;
        }
    };
    s.reload = go;
    onWillStart(() => {
        go();
    });
    onMounted(() => {
        if (pollMs) {
            timer = setInterval(go, pollMs);
        }
    });
    onWillUnmount(() => {
        alive = false;
        clearInterval(timer);
    });
    return s;
}

/* ------------------------------------------------------------ own controls */

/** Our own dropdown, never the browser's. options: [[value, label], ...] */
class Drop extends Component {
    static template = "mart369_product_review.Drop";
    static props = { value: { optional: true }, options: Array, onChange: Function, label: { type: String, optional: true } };
    setup() {
        this.state = useState({ open: false });
        this.root = useRef("root");
        const off = (e) => {
            if (this.state.open && !this.root.el?.contains(e.target)) {
                this.state.open = false;
            }
        };
        const esc = (e) => {
            if (e.key === "Escape") {
                this.state.open = false;
            }
        };
        onMounted(() => {
            document.addEventListener("mousedown", off);
            document.addEventListener("keydown", esc);
        });
        onWillUnmount(() => {
            document.removeEventListener("mousedown", off);
            document.removeEventListener("keydown", esc);
        });
    }
    get current() {
        const v = String(this.props.value ?? "");
        return (this.props.options.find((o) => String(o[0]) === v) || this.props.options[0] || [])[1];
    }
    isOn(v) {
        return String(v) === String(this.props.value ?? "");
    }
    pick(v) {
        this.state.open = false;
        this.props.onChange(v);
    }
}

/** Segmented buttons. */
class Seg extends Component {
    static template = "mart369_product_review.Seg";
    static props = { value: { optional: true }, options: Array, onChange: Function };
    isOn(v) {
        return String(v) === String(this.props.value ?? "");
    }
}

/** Our own modal, never window.confirm. Escape and a click outside close it. */
class Modal extends Component {
    static template = "mart369_product_review.Modal";
    static props = { title: { type: String, optional: true }, onClose: Function, wide: { type: Boolean, optional: true }, slots: { optional: true } };
    setup() {
        const esc = (e) => {
            if (e.key === "Escape") {
                e.stopPropagation();
                this.props.onClose();
            }
        };
        onMounted(() => document.addEventListener("keydown", esc, true));
        onWillUnmount(() => document.removeEventListener("keydown", esc, true));
    }
    outside(ev) {
        if (ev.target === ev.currentTarget) {
            this.props.onClose();
        }
    }
}

/** Dropdown with search, opened as a fixed card so it is never cut off. options: [{id, name}] */
class Picker extends Component {
    static template = "mart369_product_review.Picker";
    static props = { value: { optional: true }, options: Array, onChange: Function, placeholder: { type: String, optional: true }, err: { optional: true } };
    setup() {
        this.state = useState({ open: false, q: "", hi: 0, pos: null });
        this.btn = useRef("btn");
        this.pop = useRef("pop");
        const away = (e) => {
            if (this.state.open && !this.pop.el?.contains(e.target) && !this.btn.el?.contains(e.target)) {
                this.state.open = false;
            }
        };
        const re = () => this.state.open && this.place();
        onMounted(() => {
            document.addEventListener("mousedown", away);
            window.addEventListener("resize", re);
            window.addEventListener("scroll", re, true);
        });
        onWillUnmount(() => {
            document.removeEventListener("mousedown", away);
            window.removeEventListener("resize", re);
            window.removeEventListener("scroll", re, true);
        });
    }
    get list() {
        const s = this.state.q.trim().toLowerCase();
        return s ? this.props.options.filter((o) => o.name.toLowerCase().includes(s)) : this.props.options;
    }
    get current() {
        const o = this.props.options.find((x) => x.id === this.props.value);
        return o ? o.name : this.props.placeholder || "Pick one";
    }
    get popStyle() {
        const p = this.state.pos;
        if (!p) {
            return "";
        }
        return `left:${p.left}px;width:${p.width}px;` + (p.top !== undefined ? `top:${p.top}px;` : `bottom:${p.bottom}px;`);
    }
    place() {
        const r = this.btn.el.getBoundingClientRect();
        const below = innerHeight - r.bottom - 12;
        const above = r.top - 12;
        const up = below < 220 && above > below;
        const room = Math.max(120, (up ? above : below) - 50);
        const w = Math.max(r.width, 220);
        this.state.pos = {
            left: Math.max(8, Math.min(r.left, innerWidth - w - 8)), width: w, h: Math.min(260, room),
            top: up ? undefined : r.bottom + 4, bottom: up ? innerHeight - r.top + 4 : undefined,
        };
    }
    toggle() {
        if (!this.state.open) {
            this.place();
            this.state.q = "";
            this.state.hi = 0;
        }
        this.state.open = !this.state.open;
    }
    onFind(ev) {
        this.state.q = ev.target.value;
        this.state.hi = 0;
    }
    pick(o) {
        this.state.open = false;
        this.props.onChange(o.id);
        this.btn.el?.focus();
    }
    onKey(e) {
        const list = this.list;
        if (e.key === "ArrowDown") {
            e.preventDefault();
            this.state.hi = Math.min(list.length - 1, this.state.hi + 1);
        } else if (e.key === "ArrowUp") {
            e.preventDefault();
            this.state.hi = Math.max(0, this.state.hi - 1);
        } else if (e.key === "Enter") {
            e.preventDefault();
            if (list[this.state.hi]) {
                this.pick(list[this.state.hi]);
            }
        } else if (e.key === "Escape") {
            e.stopPropagation();
            this.state.open = false;
            this.btn.el?.focus();
        }
    }
}

/** Empty / problem / loading cards. */
class Note extends Component {
    static template = "mart369_product_review.Note";
    static props = { title: { type: String, optional: true }, text: { type: String, optional: true }, loading: { type: Boolean, optional: true }, onRetry: { type: Function, optional: true } };
}

/* ---------------------------------------------------------------- dashboard */

class Dashboard extends Page {
    static template = "mart369_product_review.Dashboard";
    static components = { Seg, Note, Avatar };
    setup() {
        super.setup();
        this.read = useRead(this, () => "/dashboard", { pollMs: POLL_MS });
        this.state = useState({ view: this.props.me.manager ? "team" : "mine" });
    }
    get d() {
        return this.read.data;
    }
    get goal() {
        return this.d.goalEach || 0;
    }
    get pct() {
        return this.goal ? Math.min(100, Math.round((this.d.checked / this.goal) * 100)) : 100;
    }
    barFor(t) {
        return `width: ${this.goal ? Math.min(100, (t.checked / this.goal) * 100) : 0}%`;
    }
}

/* ---------------------------------------------------------------- items */

const STATE_FILTERS = [["pending", "To check"], ["not_ready", "Missing info"], ["doubt", "Question asked"], ["rejected", "Sent back"], ["live", "In shop"], ["all", "All"]];
const TIME_FILTERS = [["", "Any time"], ["1", "Last hour"], ["24", "Today"], ["168", "This week"]];

class Items extends Page {
    static template = "mart369_product_review.Items";
    static components = { Seg, Note, Search, Avatar };
    setup() {
        super.setup();
        this.STATE_FILTERS = STATE_FILTERS;
        this.TIME_FILTERS = TIME_FILTERS;
        this.state = useState({ st: "pending", hours: "", term: "", q: "" });
        this.read = useRead(this, () =>
            `/queue?state=${this.state.st}&q=${encodeURIComponent(this.state.q)}&hours=${this.state.hours}`);
        this.t = null;
        onWillUnmount(() => clearTimeout(this.t));
    }
    get rows() {
        return this.read.data?.rows || [];
    }
    get counts() {
        return this.read.data?.counts || {};
    }
    countOf(k) {
        return this.counts[k] ?? "·";
    }
    get found() {
        return this.read.data?.found ?? this.rows.length;
    }
    setSt(k) {
        this.state.st = k;
        this.read.reload();
    }
    setHours(h) {
        this.state.hours = h;
        this.read.reload();
    }
    setTerm(v) {
        this.state.term = v;
        clearTimeout(this.t);
        this.t = setTimeout(() => {
            this.state.q = v.trim();
            this.read.reload();
        }, 300);
    }
    get emptyText() {
        return this.state.q ? "Try another name." : this.state.st === "pending" ? "Every product has been checked. Nice work." : "No products in this list.";
    }
}

/* ---------------------------------------------------------------- doubts */

const NOTE_COLS = [
    ["open", "Open", "Waiting for the uploader", "var(--rv-warn)"],
    ["answered", "Answered", "Uploader replied · re-check", "var(--rv-acc)"],
    ["cleared", "Cleared", "Done · kept 7 days", "var(--rv-mut)"],
];

class Doubts extends Page {
    static template = "mart369_product_review.Doubts";
    static components = { Seg, Drop, Note, Avatar };
    setup() {
        super.setup();
        this.NOTE_COLS = NOTE_COLS;
        this.state = useState({ period: "week", kind: "all" });
        this.read = useRead(this, () => `/notes?period=${this.state.period}&kind=${this.state.kind}`, { pollMs: POLL_MS });
    }
    set(k, v) {
        this.state[k] = v;
        this.read.reload();
    }
    get sections() {
        return this.read.data?.sections || [];
    }
    of(s, st) {
        return s.items.filter((n) => n.status === st);
    }
    clearedText(n) {
        const who = n.fixedItself && n.mine ? "You fixed it yourself" : n.clearedBy === "You" ? "Cleared by you" : "Cleared by " + (n.clearedBy || "");
        return "✅ " + who + (n.clearedAt ? " · " + at(n.clearedAt) : "");
    }
}

/* ---------------------------------------------------------- published · undo */

const PUB_TIMES = [["1", "Last hour"], ["24", "Today"], ["48", "Last day"], ["168", "Last week"], ["720", "Last month"]];

class Published extends Page {
    static template = "mart369_product_review.Published";
    static components = { Seg, Drop, Note, Search, Avatar, Modal };
    setup() {
        super.setup();
        this.PUB_TIMES = PUB_TIMES;
        this.state = useState({ hours: "24", user: "", term: "", take: null, reason: "", err: "", busy: false });
        this.read = useRead(this, () => `/published?hours=${this.state.hours}&user=${this.state.user}`);
        this.dash = useRead(this, () => (this.props.me.manager ? "/dashboard" : null));
    }
    set(k, v) {
        this.state[k] = v;
        this.read.reload();
    }
    get people() {
        return [["", "Everyone"], ...(this.dash.data?.team || []).map((t) => [String(t.userId), t.name])];
    }
    get rows() {
        const term = this.state.term.toLowerCase();
        return (this.read.data?.rows || []).filter((r) => !term || r.name.toLowerCase().includes(term));
    }
    onReason(ev) {
        this.state.reason = ev.target.value;
        this.state.err = "";
    }
    openTake(r) {
        Object.assign(this.state, { take: r, reason: "", err: "", busy: false });
    }
    closeTake() {
        if (!this.state.busy) {
            this.state.take = null;
        }
    }
    async takeBack() {
        const reason = this.state.reason.trim();
        if (!reason) {
            this.state.err = "Say why, so the reviewer knows what to fix.";
            return;
        }
        this.state.busy = true;
        this.state.err = "";
        const row = this.state.take;
        try {
            await api(`/item/${row.id}/take_back`, { reason });
            this.state.busy = false;
            this.state.take = null;
            this.flash(`"${row.name}" taken out of the shop`);
            this.read.reload();
        } catch (e) {
            this.state.err = e.message || "That did not work.";
            this.state.busy = false;
        }
    }
}

/* ---------------------------------------------------------------- report */

class Report extends Page {
    static template = "mart369_product_review.Report";
    static components = { Drop, Note, Avatar };
    setup() {
        super.setup();
        this.today = isoDay(Date.now());
        this.quick = [["Today", 0], ["Last 7 days", 6], ["Last 30 days", 29]].map(([l, n]) => [l, isoDay(Date.now() - n * 86400000)]);
        this.state = useState({ from: this.today, to: this.today, user: "" });
        this.read = useRead(this, () => `/report?from=${this.state.from}&to=${this.state.to}&user=${this.state.user}`);
    }
    set(patch) {
        Object.assign(this.state, patch);
        this.read.reload();
    }
    get people() {
        return this.read.data?.people || [];
    }
    get peopleOptions() {
        return [["", "Everyone"], ...this.people.map((p) => [String(p.userId), p.name])];
    }
}

/* ---------------------------------------------------------------- settings */

const SWITCHES = [
    ["requirePrice", "Price check", "Price must be more than 0, and MRP (if set) higher than the price.", "₹"],
    ["requireImage", "Photo check", "At least 1 photo that is not taken out, and no more than the most allowed.", "🖼"],
    ["requireStock", "Stock check", "Must be in stock. Services and items with no stock count are skipped.", "📦"],
];

class Settings extends Page {
    static template = "mart369_product_review.Settings";
    static components = { Switch, Note, Modal };
    setup() {
        super.setup();
        this.SWITCHES = SWITCHES;
        this.state = useState({ s: null, ask: null, busy: false, error: null });
        onWillStart(() => this.load());
    }
    async load() {
        try {
            const d = await api("/settings");
            this.state.s = d.settings || {};
            this.state.error = null;
        } catch (e) {
            this.state.error = e;
        }
    }
    askRequired() {
        const on = !this.state.s.required;
        this.state.ask = {
            title: on ? "Turn on product review?" : "Turn off product review?",
            text: on ? "New products go in the shop only after a reviewer presses Put in shop. Products already in the shop stay there."
                : "New products go in the shop at once, as before. Nobody checks them first.",
            label: on ? "Turn on" : "Turn off", patch: { required: on },
            msg: on ? "Product review is on" : "Product review is off",
        };
    }
    askSwitch(w) {
        const [k, t] = w;
        const on = !this.state.s[k];
        this.state.ask = {
            title: `Turn ${t} ${on ? "on" : "off"}?`,
            text: on ? "Products waiting that fail this check go back to the uploader. Products already in the shop stay there."
                : "Products held only by this check go to the reviewers.",
            label: `Turn ${on ? "on" : "off"}`, patch: { [k]: on }, msg: `${t} ${on ? "on" : "off"}`,
        };
    }
    closeAsk() {
        if (!this.state.busy) {
            this.state.ask = null;
        }
    }
    async save() {
        const ask = this.state.ask;
        this.state.busy = true;
        try {
            const r = await api("/settings", ask.patch);
            this.state.s = r.settings || { ...this.state.s, ...ask.patch };
            this.flash(ask.msg);
            this.state.ask = null;
        } catch (e) {
            this.flash(e.message || "That did not save.", "danger");
        }
        this.state.busy = false;
    }
}

/* ---------------------------------------------------------------- review room */

const KINDS = [
    { id: "consu", name: "Item we keep in stock" },
    { id: "service", name: "Service (no item)" },
    { id: "combo", name: "Combo pack" },
];
const ASK_REASONS = ["Is the price right?", "Which size is it?", "Please add a clearer photo", "Is this the right item?", "How many in one pack?"];
const BACK_REASONS = ["Photo is blurry", "Wrong photo", "Need more photos", "Price is wrong", "Selling below buying price", "Wrong category", "Barcode is wrong", "Name is wrong", "Already in the shop"];
const QUICK_ANSWERS = ["Yes, it is right", "Fixed it now", "I added a new photo", "Please check again"];
const ZOOM = 2.5;
const PANE_W = 330;

class Room extends Page {
    static template = "mart369_product_review.Room";
    static components = { Picker, Modal };
    setup() {
        super.setup();
        this.KINDS = KINDS;
        this.QUICK_ANSWERS = QUICK_ANSWERS;
        this.ZOOM = ZOOM;
        this.state = useState({
            rows: [], counts: {}, q: "", curId: this.props.startId || null, item: null, loadErr: "",
            idx: 0, tab: "d", tip: true, form: {}, errs: {}, modal: null, answer: "", busy: false, zoom: null,
            reasons: [], reasonNote: "", modalBusy: false,
        });
        this.bodyRef = useRef("body");
        this.bigRef = useRef("big");
        this.qT = null;
        onWillStart(async () => {
            const list = await this.loadQueue();
            if (!this.state.curId && list.length) {
                this.state.curId = list[0].id;
            }
            if (this.state.curId) {
                await this.loadItem(this.state.curId);
            }
        });
        const keys = (e) => this.onKey(e);
        onMounted(() => window.addEventListener("keydown", keys));
        onWillUnmount(() => {
            window.removeEventListener("keydown", keys);
            clearTimeout(this.qT);
        });
    }

    say(text) {
        this.notification.add(text, { type: "info" });
    }

    /* ---- data */
    async loadQueue() {
        try {
            const d = await api(`/queue?state=all&q=${encodeURIComponent(this.state.q)}`);
            /* items still to check come first, then doubts, then the rest */
            const rank = { pending: 0, doubt: 1, not_ready: 2 };
            this.state.rows = (d.rows || []).slice().sort((a, b) => (rank[a.state] ?? 9) - (rank[b.state] ?? 9));
            this.state.counts = d.counts || {};
            return this.state.rows;
        } catch (e) {
            this.say(e.message);
            return [];
        }
    }
    fillForm(d) {
        const f = d.fields || {};
        this.state.form = {
            price: f.price ?? "", cost: f.cost ?? "", categId: f.categId, type: f.type, ref: f.ref || "",
            barcode: f.barcode || "", uomId: f.uomId, taxIds: f.taxIds || [],
        };
        this.state.errs = {};
    }
    async loadItem(id, keepIdx) {
        if (!id) {
            return null;
        }
        try {
            const d = await api(`/item/${id}`);
            if (id !== this.state.curId) {
                return null;
            }
            this.state.item = d;
            this.state.loadErr = "";
            this.fillForm(d);
            if (!keepIdx) {
                this.state.idx = 0;
            }
            return d;
        } catch (e) {
            this.state.loadErr = e.message;
            this.state.item = null;
            return null;
        }
    }
    setQ(v) {
        this.state.q = v;
        clearTimeout(this.qT);
        this.qT = setTimeout(() => this.loadQueue(), 250);
    }
    open(id) {
        if (id === this.state.curId) {
            return;
        }
        this.state.curId = id;
        this.state.tab = "d";
        this.state.answer = "";
        this.state.item = null;
        this.loadItem(id);
    }
    async after(keepIdx = true) {
        const fresh = await this.loadItem(this.state.curId, keepIdx);
        this.loadQueue();
        return fresh;
    }

    /* ---- what we know about the open item */
    get card() {
        const it = this.state.item;
        return it ? { ...it, ...(it.card || {}) } : null;
    }
    get newPhoto() {
        return !!this.card?.newPhoto;
    }
    get photos() {
        const it = this.state.item;
        if (!it) {
            return [];
        }
        const np = this.newPhoto;
        const list = [{ key: "main", id: null, url: it.mainPhoto, status: "good", main: true, locked: true, name: "Main photo" }];
        (it.photos || []).forEach((p) => list.push({ ...p, key: p.id, locked: np && p.status === "good" && p.active }));
        return list;
    }
    get photo() {
        const ps = this.photos;
        return ps[Math.min(this.state.idx, ps.length - 1)];
    }
    get stats() {
        const ps = this.photos;
        const todo = ps.filter((p) => p.status === "todo").length;
        const checkable = ps.filter((p) => !p.main && !p.locked).length;
        const photosDone = todo === 0;
        const infoDone = !!this.state.item?.infoOk || this.newPhoto;
        return {
            todo, checkable, photosDone, infoDone, ready: photosDone && infoDone,
            kept: ps.filter((p) => p.status === "good").length,
            removed: ps.filter((p) => p.status === "bad").length,
            step: !photosDone ? 1 : !infoDone ? 2 : 3,
            live: this.card?.state === "live",
            bar: `width: ${checkable ? ((checkable - todo) / checkable) * 100 : 100}%`,
        };
    }
    get note() {
        return (this.state.item?.notes || []).find((n) => n.id === this.props.noteId);
    }
    get here() {
        return this.state.curId === this.props.startId;
    }
    get answering() {
        const n = this.note;
        return !!(this.here && this.props.startMode === "answer" && n && n.status === "open");
    }
    get fixMine() {
        return this.answering && this.note.mine;
    }
    get recheck() {
        return !!(this.here && this.props.startMode === "recheck" && this.note);
    }
    get pos() {
        return this.state.rows.findIndex((r) => r.id === this.state.curId);
    }
    get navText() {
        const n = this.state.rows.length;
        return this.pos >= 0 ? `Item ${this.pos + 1} of ${n}` : n ? `${n} items` : "";
    }
    get nWaiting() {
        return this.state.counts.pending ?? this.state.rows.filter((r) => r.state === "pending").length;
    }
    get lists() {
        return this.state.item?.lists || { categories: [], uoms: [], taxes: [] };
    }
    get instruction() {
        const s = this.stats;
        if (this.answering) {
            return this.fixMine ? "Fix what you asked about, then tap ✓ Done, it is fixed." : `Read ${this.note.raisedBy}'s question, then write your answer below.`;
        }
        if (s.live && !this.newPhoto) {
            return "This item is already in the shop.";
        }
        if (s.step === 1) {
            return this.newPhoto ? "Look at the new photos. Tap 👍 Good photo or 👎 Bad photo." : "Look at each photo. Tap 👍 Good photo or 👎 Bad photo.";
        }
        if (s.step === 2) {
            return "Check the info below. Fix anything wrong, then tap Info looks right 👍.";
        }
        return this.newPhoto ? "All set. Tap ✓ Update shop." : "All set. Tap ✓ Put in shop.";
    }
    get steps() {
        const step = this.stats.step;
        return ["Photos", "Info", this.newPhoto ? "Update" : "Put in shop"].map((t, i) => ({
            t, last: i === 2, cls: step > i + 1 ? "done" : step === i + 1 ? "now" : "", n: step > i + 1 ? "✓" : i + 1,
        }));
    }
    get mainLabel() {
        const s = this.stats;
        if (s.live && !this.newPhoto) {
            return "✓ In shop";
        }
        if (s.ready) {
            return this.newPhoto ? "✓ Update shop" : "✓ Put in shop";
        }
        return !s.photosDone ? "Look at the photos first" : "Check the info first";
    }
    get photoTag() {
        const p = this.photo;
        let t = `Photo ${this.state.idx + 1} of ${this.photos.length}${p.main ? " · main" : ""}`;
        if (p.locked && !p.main) {
            t += " · 🔒 in shop";
        } else if (p.status === "bad") {
            t += " · 👎 bad";
        } else if (p.status === "good" && !p.main) {
            t += " · 👍 good";
        } else if (p.status === "todo") {
            t += " · to check";
        }
        return t;
    }
    get inStock() {
        return this.state.item?.fields?.inStock ?? "-";
    }
    get recheckAsked() {
        const n = this.note;
        return n ? [...(n.reasons || []), n.note].filter(Boolean).join(" · ") : "";
    }
    chipOf(row) {
        return row.newPhoto ? "live" : row.state;
    }
    taxOn(id) {
        return (this.state.form.taxIds || []).includes(id);
    }

    /* ---- actions */
    go(d) {
        const n = this.pos + d;
        if (n >= 0 && n < this.state.rows.length) {
            this.open(this.state.rows[n].id);
        }
    }
    setIdx(i) {
        this.state.idx = Math.max(0, Math.min(this.photos.length - 1, i));
        this.state.zoom = null;
    }
    set(k, v) {
        this.state.form[k] = v;
        this.state.errs[k] = undefined;
    }
    flipTax(id) {
        const ids = this.state.form.taxIds || [];
        this.set("taxIds", ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);
    }
    async mark(status, photo = this.photo, idxOverride = null) {
        if (!photo || this.state.busy) {
            return;
        }
        if (photo.main) {
            this.say(status === "bad" ? "The main photo always shows. Tap ★ Show first on another photo to swap it." : "The main photo is already shown first");
            return;
        }
        if (photo.locked) {
            this.say("🔒 This photo is already in the shop");
            return;
        }
        const idx = idxOverride ?? this.state.idx;
        this.state.busy = true;
        try {
            await api(`/item/${this.state.curId}/photo/${photo.id}`, { status });
            const d = await this.after();
            if (d && status !== "first" && status !== "back") {
                const list = [null, ...(d.photos || [])];
                let next = -1;
                for (let k = 1; k <= list.length; k++) {
                    const j = (idx + k) % list.length;
                    if (list[j] && list[j].status === "todo") {
                        next = j;
                        break;
                    }
                }
                if (next >= 0) {
                    this.state.idx = next;
                } else {
                    this.say("✓ Photos done · now check the info");
                }
            }
            if (status === "first") {
                this.state.idx = 0;
                this.say("★ This photo now shows first");
            }
            if (status === "back") {
                this.say("↩ Photo is back in use");
            }
        } catch (e) {
            this.say(e.message);
        }
        this.state.busy = false;
    }
    thumbX(ev, p, i) {
        ev.stopPropagation();
        this.state.idx = i;
        this.mark(p.status === "bad" ? "back" : "bad", p, i);
    }
    async sendInfo() {
        this.state.busy = true;
        this.state.errs = {};
        const f = this.state.form;
        try {
            const body = { ...f, price: f.price === "" ? null : Number(f.price), cost: f.cost === "" ? 0 : Number(f.cost) };
            await api(`/item/${this.state.curId}/fields`, body);
            await api(`/item/${this.state.curId}/info_ok`, { ok: true });
            await this.after();
            this.say("👍 Info checked · now tap Put in shop");
        } catch (e) {
            if (e.field) {
                this.state.errs = { [e.field]: e.message };
            } else {
                this.say(e.message);
            }
        }
        this.state.busy = false;
    }
    infoOk() {
        const old = Number(this.state.item.fields?.price) || 0;
        const price = Number(this.state.form.price);
        const cost = Number(this.state.form.cost) || 0;
        const checks = [];
        if (old > 0 && price > 0 && Math.abs(price - old) / old > 0.3) {
            checks.push({ title: "Big price change", text: `The selling price goes from ${rupees(old)} to ${rupees(price)}. Is that right?`, yes: "Yes, it is right" });
        }
        if (price > 0 && cost > 0 && price < cost) {
            checks.push({ title: "Selling below buying price", text: `You sell at ${rupees(price)} but buy at ${rupees(cost)}. The shop loses money on each one. Keep it?`, yes: "Yes, keep it", tone: "rv-warn" });
        }
        const run = (i) => {
            if (i >= checks.length) {
                this.sendInfo();
                return;
            }
            this.state.modal = { kind: "confirm", ...checks[i], no: "Let me fix it", onYes: () => run(i + 1) };
        };
        run(0);
    }
    async action(name, body = {}) {
        try {
            await api(`/item/${this.state.curId}/${name}`, body);
            await this.after();
            return true;
        } catch (e) {
            this.say(e.message);
            return false;
        }
    }
    putInShop() {
        const s = this.stats;
        if (!s.ready) {
            this.say(!s.photosDone ? "Look at the photos first" : "Check the info first");
            return;
        }
        const card = this.card;
        const np = this.newPhoto;
        const curId = this.state.curId;
        this.state.modal = {
            kind: "confirm",
            title: np ? "Update the shop?" : "Put this in the shop?",
            text: `Customers will see ${card.name} with ${plural(s.kept, "good photo")}. Bad photos stay hidden.`,
            yes: np ? "✓ Update shop" : "✓ Put in shop",
            onYes: async () => {
                const rows = this.state.rows.slice();
                if (await this.action("put_in_shop")) {
                    this.say(np ? "✓ Shop updated" : `✓ ${card.name} is in the shop`);
                    const i = rows.findIndex((r) => r.id === curId);
                    const next = rows.slice(i + 1).find((r) => r.state === "pending") || rows.find((r) => r.state === "pending" && r.id !== curId);
                    if (next) {
                        this.open(next.id);
                    }
                }
            },
        };
    }
    async confirmYes() {
        const m = this.state.modal;
        this.state.modalBusy = true;
        this.state.modal = null;
        try {
            await m.onYes();
        } finally {
            this.state.modalBusy = false;
        }
    }
    closeModal() {
        if (!this.state.modalBusy) {
            this.state.modal = null;
        }
    }
    openReason(kind) {
        Object.assign(this.state, { modal: { kind }, reasons: [], reasonNote: "" });
    }
    get reasonList() {
        return this.state.modal?.kind === "ask" ? ASK_REASONS : BACK_REASONS;
    }
    flipReason(r) {
        const on = this.state.reasons;
        this.state.reasons = on.includes(r) ? on.filter((x) => x !== r) : [...on, r];
    }
    get said() {
        return [...this.state.reasons, this.state.reasonNote.trim()].filter(Boolean).join(" · ");
    }
    async sendReason() {
        const ask = this.state.modal.kind === "ask";
        this.state.modalBusy = true;
        const ok = await this.action(ask ? "ask" : "send_back", { reasons: this.state.reasons, note: this.state.reasonNote.trim() });
        this.state.modalBusy = false;
        if (ok) {
            this.say(ask ? "❓ Question sent" : "↩ Sent back");
            this.state.modal = null;
        }
    }
    async sendAnswer() {
        const fixMine = this.fixMine;
        if (!fixMine && !this.state.answer.trim()) {
            this.say("Write your answer first");
            return;
        }
        this.state.busy = true;
        try {
            await api(`/note/${this.note.id}/answer`, { answer: fixMine ? "" : this.state.answer.trim() });
            await this.after();
            this.state.answer = "";
            this.say(fixMine ? "✓ Marked as fixed" : "💬 Answer sent");
        } catch (e) {
            this.say(e.message);
        }
        this.state.busy = false;
    }

    /* ---- keys: ← → items, ↑ ↓ photos, A good, R bad */
    onKey(e) {
        if (this.state.modal || isTyping(e.target) || e.ctrlKey || e.metaKey || e.altKey) {
            return;
        }
        if (e.key === "ArrowLeft") {
            e.preventDefault();
            this.go(-1);
        } else if (e.key === "ArrowRight") {
            e.preventDefault();
            this.go(1);
        } else if (e.key === "ArrowUp") {
            e.preventDefault();
            this.setIdx(this.state.idx - 1);
        } else if (e.key === "ArrowDown") {
            e.preventDefault();
            this.setIdx(this.state.idx + 1);
        } else if (e.key === "a" || e.key === "A") {
            this.mark("good");
        } else if (e.key === "r" || e.key === "R") {
            this.mark(this.photo?.status === "bad" ? "back" : "bad");
        }
    }

    /* ---- hover zoom like the shop's product page */
    onZoom(e) {
        if (!matchMedia("(hover: hover) and (pointer: fine)").matches || matchMedia("(max-width: 980px)").matches) {
            return;
        }
        const img = e.currentTarget;
        const r = img.getBoundingClientRect();
        const br = this.bigRef.el.getBoundingClientRect();
        const paneH = this.bodyRef.el?.clientHeight || 400;
        const lw = Math.min(1, PANE_W / ZOOM / r.width);
        const lh = Math.min(1, paneH / ZOOM / r.height);
        const x = (e.clientX - r.left) / r.width;
        const y = (e.clientY - r.top) / r.height;
        const lx = Math.min(1 - lw, Math.max(0, x - lw / 2));
        const ly = Math.min(1 - lh, Math.max(0, y - lh / 2));
        this.state.zoom = {
            lens: `left:${r.left - br.left + lx * r.width}px;top:${r.top - br.top + ly * r.height}px;width:${lw * r.width}px;height:${lh * r.height}px`,
            bg: `background-image:url("${img.currentSrc || img.src}");background-size:${r.width * ZOOM}px ${r.height * ZOOM}px;background-position:${-lx * r.width * ZOOM}px ${-ly * r.height * ZOOM}px`,
        };
    }
}

/* ---------------------------------------------------------------- welcome card */

class Welcome extends Page {
    static template = "mart369_product_review.Welcome";
    static components = { Avatar };
    setup() {
        super.setup();
        this.read = useRead(this, () => "/dashboard");
        this.card = useRef("card");
        this.state = useState({ fly: "" });
    }
    get items() {
        const d = this.read.data || {};
        const me = this.props.me;
        const team = d.team || [];
        return [
            { icon: "⏳", title: plural(d.waiting ?? 0, "product") + " waiting" + (me.manager ? "" : " for you"), sub: "To check", go: "room" },
            ...(d.openQuestions ? [{ icon: "❓", title: plural(d.openQuestions, "question") + " still open", sub: "Waiting for the uploader", go: "doubts" }] : []),
            ...(d.notReady ? [{ icon: "🧩", title: plural(d.notReady, "product") + " missing info", sub: "Back with the uploader", go: "products" }] : []),
            ...(me.manager && d.team ? [{
                icon: "👥", title: plural(team.filter((t) => t.checked).length, "reviewer") + " working today",
                sub: team.filter((t) => t.first).map((t) => `${t.name} since ${at(t.first)}`).join(" · ") || "Nobody has started yet", go: "dashboard",
            }] : []),
            { icon: "🎯", title: `Goal today: ${d.goalEach ?? 0} products`, sub: `${d.checked ?? 0} done so far · ${(d.doneToday ?? 0) + (d.waiting ?? 0)} today ÷ ${d.reviewers || 1} reviewers`, go: "dashboard" },
        ];
    }
    get firstName() {
        const n = this.props.me.name || "";
        return n ? ", " + n.split(" ")[0] : "";
    }
    later() {
        const bell = this.props.bellEl();
        const card = this.card.el;
        if (card && bell) {
            const r = card.getBoundingClientRect();
            const b = bell.getBoundingClientRect();
            this.state.fly = `transform: translate(${b.left + b.width / 2 - (r.left + r.width / 2)}px,${b.top + b.height / 2 - (r.top + r.height / 2)}px) scale(.05); opacity: 0;`;
        }
        this.props.onLater(this.items);
    }
}

/* ---------------------------------------------------------------- the desk */

const TABS = [
    ["dashboard", "Dashboard"], ["products", "Items"], ["room", "Review room"],
    ["doubts", "Doubts"], ["published", "Published · undo"], ["report", "Report", "manager"], ["settings", "Settings", "owner"],
];

export class ReviewDesk extends Page {
    static template = "mart369_product_review.ReviewDesk";
    static components = { Layout, Icon, Note, Dashboard, Items, Room, Doubts, Published, Report, Settings, Welcome };
    static props = { ...standardActionServiceProps };

    setup() {
        super.setup();
        this.state = useState({
            me: null, tab: "dashboard", room: {}, roomKey: 0, welcome: false, flying: false, bellOpen: false,
            saved: [], pops: [], shake: false, notices: null,
        });
        this.bellRef = useRef("bell");
        this.bellBox = useRef("bellbox");
        this.seen = null;
        this.timers = [];
        onWillStart(() => this.loadMe());

        const reset = () => this.resetIdle();
        const off = (e) => {
            if (this.state.bellOpen && !this.bellBox.el?.contains(e.target)) {
                this.state.bellOpen = false;
            }
        };
        const evs = ["mousemove", "keydown", "touchstart", "scroll"];
        onMounted(() => {
            evs.forEach((e) => window.addEventListener(e, reset, { passive: true }));
            document.addEventListener("mousedown", off);
            this.poll = setInterval(() => {
                this.loadMe();
                this.loadNotices();
            }, POLL_MS);
            this.resetIdle();
        });
        onWillUnmount(() => {
            evs.forEach((e) => window.removeEventListener(e, reset));
            document.removeEventListener("mousedown", off);
            clearInterval(this.poll);
            clearTimeout(this.idleT);
            this.timers.forEach(clearTimeout);
        });
    }

    async loadMe() {
        try {
            const me = await api("/me");
            const first = !this.state.me;
            this.state.me = me;
            if (first) {
                this.state.welcome = true;
                this.loadNotices();
            }
        } catch (e) {
            if (!this.state.me && (e.status === 403 || e.status === 404)) {
                this.state.me = false;
            } else if (!this.state.me) {
                this.state.me = false;
            }
        }
    }

    async loadNotices() {
        if (!this.state.me) {
            return;
        }
        let d;
        try {
            d = await api("/notices");
        } catch {
            return; /* shown next poll */
        }
        const rows = d.rows || [];
        if (this.seen) {
            const fresh = rows.filter((r) => !r.read && !this.seen.has(r.id)).slice(0, 3);
            if (fresh.length) {
                this.state.pops = [...fresh.map((r) => ({ key: "n" + r.id, ...r })), ...this.state.pops].slice(0, 4);
                fresh.forEach((r) => this.later(() => this.dropPop("n" + r.id), 6000));
                this.bump();
            }
        }
        this.seen = new Set(rows.map((r) => r.id));
        this.state.notices = d;
    }

    later(fn, ms) {
        this.timers.push(setTimeout(fn, ms));
    }
    bump() {
        this.state.shake = false;
        this.later(() => (this.state.shake = true), 20);
    }
    dropPop(key) {
        this.state.pops = this.state.pops.filter((p) => p.key !== key);
    }

    resetIdle() {
        clearTimeout(this.idleT);
        const me = this.state.me;
        if (!me) {
            return;
        }
        this.idleT = setTimeout(() => {
            if (!this.state.welcome) {
                this.state.welcome = "idle";
            }
        }, (me.idleMinutes || 5) * 60000);
    }

    get rows() {
        return this.state.notices?.rows || [];
    }
    get unread() {
        return (this.state.notices?.unread || 0) + this.state.saved.length;
    }
    get tabs() {
        const me = this.state.me;
        return TABS.filter(([, , need]) => !need || me[need]);
    }
    get idleMin() {
        return this.state.me?.idleMinutes || 5;
    }

    setTab(k) {
        this.state.tab = k;
        this.state.bellOpen = false;
    }
    openRoom(args = {}) {
        this.state.room = args;
        this.state.roomKey++;
        this.state.tab = "room";
        this.state.bellOpen = false;
    }
    goTo(k) {
        if (k === "room") {
            this.openRoom({});
        } else {
            this.setTab(k);
        }
    }
    onWelcomeGo(k) {
        this.state.welcome = false;
        this.goTo(k);
    }
    onWelcomeLater(items) {
        this.state.flying = true;
        this.later(() => {
            this.state.welcome = false;
            this.state.flying = false;
            const s = this.state.saved;
            this.state.saved = [...items.filter((i) => !s.some((x) => x.title === i.title)), ...s];
            this.bump();
            this.flash("Saved in 🔔 for later", "info");
        }, 450);
    }
    openSaved(i) {
        const s = this.state.saved[i];
        this.state.saved = this.state.saved.filter((_, j) => j !== i);
        this.state.bellOpen = false;
        if (s.go) {
            this.goTo(s.go);
        }
    }
    openNotice(r) {
        this.state.bellOpen = false;
        if (r.productId) {
            this.openRoom({ startId: r.productId });
        }
    }
    openPop(p) {
        this.dropPop(p.key);
        if (p.productId) {
            this.openRoom({ startId: p.productId });
        }
    }
    async markRead() {
        this.state.saved = [];
        if (!this.state.notices?.unread) {
            return;
        }
        try {
            await api("/notices/read", {});
            this.loadNotices();
        } catch {
            /* shown next poll */
        }
    }
}

registry.category("actions").add("mart369_product_review.desk", ReviewDesk);
