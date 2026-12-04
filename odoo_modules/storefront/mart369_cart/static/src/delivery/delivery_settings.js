/**
 * Delivery settings - 369 Mart > Store > Delivery settings (13 Nov 2026).
 *
 * Every delivery option on one page, saved with one Save: how we deliver
 * (one area / many branches), the branches, the Between-branches grid that
 * replaces the hub rules list, fees, the delivery slots (on/off and the list
 * itself, 17 Nov 2026), the WhatsApp delivery
 * section and, folded away, service areas and per-branch own fees.
 *
 * The twin of the console's Delivery > Settings. Both read
 * `mart369_settings_get` and save through `mart369_settings_save` on
 * `mart369.delivery.settings.page`, so the two screens cannot disagree.
 * Save is all or nothing: a wrong value comes back under its field and
 * nothing is written.
 */
import { Component, markup, onWillStart, useState } from "@odoo/owl";
import { registry } from "@web/core/registry";
import { useBus, useService } from "@web/core/utils/hooks";
import { useSetupAction } from "@web/search/action_hook";
import { Dialog } from "@web/core/dialog/dialog";
import { _t } from "@web/core/l10n/translation";
import { Layout } from "@web/search/layout";
import { standardActionServiceProps } from "@web/webclient/actions/action_service";
import { Switch } from "@mart369/ui/switch";
import { Icon } from "@mart369/ui/icon";

const PAGE = "mart369.delivery.settings.page";
const NONE = "Not delivered";

export const STATE_TONE = { ok: "green", wait: "blue", todo: "amber", off: "grey" };
export const STATE_WORD = { ok: _t("Ready"), wait: _t("Setting up"), todo: _t("Needs you"), off: _t("Not delivering") };

const str = (v) => (v === null || v === undefined ? "" : String(v));

/** What the page edits, as strings where people type numbers. */
export function draftOf(page) {
    const cells = {};
    for (const c of page.routes?.cells || []) {
        cells[`${c.from}-${c.to}`] = { ...c };
    }
    const fees = {};
    for (const [k, f] of Object.entries(page.fees || {})) {
        if (f) {
            fees[k] = { ...f, fee: str(f.fee), freeAbove: str(f.freeAbove), minOrder: str(f.minOrder) };
        }
    }
    return {
        mode: page.mode,
        quickOn: page.quickOn !== false,
        branches: (page.branches || []).map((b) => ({
            ...b, quickKm: str(b.quickKm), maybeKm: str(b.maybeKm),
            quickFee: str(b.quickFee), expressFee: str(b.expressFee), freeAbove: str(b.freeAbove),
        })),
        cells,
        fees,
        slotsOn: !!page.slots?.on,
        slots: (page.slots?.rows || []).map((s) => ({
            ...s, key: `s${s.id}`, dayOffset: str(s.dayOffset), fromHour: str(s.fromHour), toHour: str(s.toHour),
            orderBefore: str(s.orderBefore), fee: str(s.fee), capacity: str(s.capacity),
            confirm: s.confirm || "", sequence: str(s.sequence),
        })),
        // "Answer a replacement within" (minutes per delivery): it was never
        // copied here, so the boxes never showed and could not be saved.
        replace: page.replace ? { ...page.replace } : null,
        whatsapp: page.whatsapp ? {
            ...page.whatsapp, quickHours: str(page.whatsapp.quickHours),
            cutoffHour: str(page.whatsapp.cutoffHour), expressDays: str(page.whatsapp.expressDays),
        } : null,
    };
}

/** Leaving with changes not saved: Save, Leave without saving, or Stay. */
export class LeaveDeliveryDialog extends Component {
    static template = "mart369_cart.LeaveDeliveryDialog";
    static components = { Dialog };
    static props = {
        close: { type: Function },
        onSave: { type: Function },
        onDiscard: { type: Function },
        onStay: { type: Function, optional: true },
    };

    pick(fn) {
        // The choice first, then close: closing alone means "Stay".
        fn?.();
        this.props.close();
    }
}

export class DeliverySettings extends Component {
    static template = "mart369_cart.DeliverySettings";
    static components = { Layout, Switch, Icon };
    static props = { ...standardActionServiceProps };

    setup() {
        this.orm = useService("orm");
        this.action = useService("action");
        this.notification = useService("notification");
        this.dialog = useService("dialog");
        /* Leaving with changes not saved (4 Dec 2026) - back, the breadcrumb,
           another menu: ask Save / Leave without saving / Stay. Asked on the
           action hook and on the web client's own "anything not saved?" call;
           confirmLeave opens one pop-up however often it is asked. Closing or
           reloading the browser tab gets the browser's own "Leave site?". */
        useBus(this.env.bus, "CLEAR-UNCOMMITTED-CHANGES", (ev) => {
            if (Array.isArray(ev.detail)) {
                ev.detail.push(() => this.confirmLeave());
            }
        });
        useSetupAction({
            beforeLeave: () => this.confirmLeave(),
            beforeUnload: (ev) => {
                if (this.dirty) {
                    ev.preventDefault();
                    ev.returnValue = "";
                }
            },
        });
        this.NONE = NONE;
        this.STATE_TONE = STATE_TONE;
        this.STATE_WORD = STATE_WORD;
        this.state = useState({
            page: null, draft: null, base: "", errs: {}, banner: "", done: null,
            loading: true, busy: false, error: "",
            slotNow: Math.min(23.5, Math.max(6, new Date().getHours() + (new Date().getMinutes() >= 30 ? 0.5 : 0))),
        });
        onWillStart(() => this.load());
    }

    async load() {
        this.state.loading = true;
        try {
            this.show(await this.orm.call(PAGE, "mart369_settings_get", []));
            this.state.error = "";
        } catch (err) {
            this.state.error = err?.data?.message || err?.message || _t("We could not read the delivery settings.");
        } finally {
            this.state.loading = false;
        }
    }

    show(page) {
        this.state.page = page;
        this.state.draft = draftOf(page);
        this.state.base = JSON.stringify(this.state.draft);
        this.state.errs = {};
        this.state.banner = "";
    }

    get dirty() {
        return !!this.state.draft && JSON.stringify(this.state.draft) !== this.state.base;
    }

    /** true: go on leaving. false: stay here. */
    confirmLeave() {
        if (!this.dirty) {
            return true;
        }
        if (this._leaving) {
            return this._leaving;
        }
        const leaving = new Promise((resolve) => {
            let answered = false;
            let chosen = false;
            const answer = (go) => {
                if (!answered) {
                    answered = true;
                    resolve(go);
                }
            };
            this.dialog.add(LeaveDeliveryDialog, {
                onSave: async () => {
                    chosen = true;
                    await this.save();
                    // A failed save stays, with the error shown.
                    answer(!this.dirty);
                },
                onDiscard: () => {
                    chosen = true;
                    this.discard();
                    answer(true);
                },
                onStay: () => answer(false),
            }, { onClose: () => { if (!chosen) { answer(false); } } });
        });
        this._leaving = leaving;
        leaving.finally(() => { if (this._leaving === leaving) { this._leaving = null; } });
        return leaving;
    }

    get todos() {
        const status = this.state.page?.status || { branches: [], shop: [] };
        const out = [];
        for (const b of status.branches) {
            for (const c of b.checks) {
                if (c.state === "todo") {
                    out.push({ ...c, branch: b });
                }
            }
        }
        for (const c of status.shop) {
            if (c.state === "todo") {
                out.push(c);
            }
        }
        return out;
    }

    setVal(obj, key, value) {
        obj[key] = value;
    }

    isFree(fee) {
        return Number(fee.freeAbove) > 0;
    }

    err(section, row, field) {
        return this.state.errs[`${section}|${row}|${field}`] || "";
    }

    // ------------------------------------------------------------- the grid

    cell(from, to) {
        const k = `${from}-${to}`;
        return this.state.draft.cells[k] || { from, to, arrives: "", cargo: false, auto: false };
    }

    options(c) {
        const choices = this.state.page.routes?.choices || [];
        return c.arrives && !choices.includes(c.arrives) ? [c.arrives, ...choices] : choices;
    }

    setCell(from, to, key, value) {
        const k = `${from}-${to}`;
        const c = { ...this.cell(from, to), [key]: value, auto: false };
        this.state.draft.cells[k] = c;
    }

    // ------------------------------------------------------------- the slots

    /** A new slot row: Quick, today 6 - 8 PM, on - saved with Save all. */
    addSlot() {
        this.newSlots = (this.newSlots || 0) + 1;
        this.state.draft.slots.push({
            id: null, key: `new-${this.newSlots}`, mode: this.state.draft.quickOn ? "quick" : "all", kind: "window",
            heading: _t("Today"), detail: this.state.page.slots?.detail ? "6 - 8 PM" : "",
            dayOffset: "0", fromHour: "18", toHour: "20", orderBefore: "24",
            fee: "0", capacity: "0", active: true, confirm: "", sequence: "10",
        });
    }

    slotRowKey(s) {
        return s.id || s.key;
    }

    // ------------------------------------------- easy slots (4 Dec 2026)
    /** 18.5 -> "6:30 PM". */
    slotHourText(h) {
        h = Number(h);
        if (!(h >= 0)) { return ""; }
        if (h >= 24) { return _t("midnight"); }
        const H = Math.floor(h), M = Math.round((h - H) * 60);
        return `${((H + 11) % 12) + 1}${M ? ":" + String(M).padStart(2, "0") : ""} ${H >= 12 ? "PM" : "AM"}`;
    }
    /** [[value, words]] every half hour 6 AM - midnight, plus the saved value. */
    slotHours(current) {
        const out = [];
        for (let h = 6; h <= 24; h += 0.5) { out.push([String(h), this.slotHourText(h)]); }
        if (current !== undefined && current !== "" && !out.some((o) => o[0] === String(Number(current)))) {
            out.push([String(current), this.slotHourText(current)]);
        }
        return out;
    }
    slotDays(current) {
        const out = [["0", _t("Today")], ["1", _t("Tomorrow")], ["2", _t("In 2 days")], ["3", _t("In 3 days")], ["5", _t("In 5 days")], ["7", _t("In 7 days")]];
        if (current !== undefined && current !== "" && !out.some((o) => o[0] === String(current))) {
            out.push([String(current), _t("In %s days", current)]);
        }
        return out;
    }
    slotDayText(n) {
        n = Number(n) || 0;
        return n === 0 ? _t("today") : n === 1 ? _t("tomorrow") : _t("in %s days", n);
    }
    slotWhen(s) {
        if (s.kind === "now") { return _t("As soon as possible"); }
        const day = this.slotDayText(s.dayOffset);
        const cap = day.charAt(0).toUpperCase() + day.slice(1);
        return s.kind === "window" ? `${cap}, ${this.slotHourText(s.fromHour)} - ${this.slotHourText(s.toHour)}` : cap;
    }
    /** The card as one sentence. */
    slotSentence(s) {
        const e = (v) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
        const fee = Number(s.fee) || 0, cap = Number(s.capacity) || 0, cut = Number(s.orderBefore);
        let txt = _t("Customer sees") + ` <b>"${e(s.heading || "...")}"</b> - ` + _t("delivered") + ` <b>${e(this.slotWhen(s).toLowerCase())}</b>, `
            + (fee ? `<b>${_t("costs")} ${e(fee)}</b>` : `<b>${_t("free")}</b>`);
        if (s.kind === "window" && cut < 24) { txt += `, ${_t("can be picked until")} <b>${this.slotHourText(cut)}</b>`; }
        if (cap) { txt += `, <b>${_t("up to %s orders", cap)}</b>`; }
        if (!s.active) { txt += ` <i>(${_t("switched off")})</i>`; }
        return markup(txt + ".");
    }
    slotPresets() {
        return [
            { key: "standard", name: _t("📦 Standard + Fast"), text: _t("Free in 3 days, or tomorrow for a fee") },
            { key: "evening", name: _t("🌆 Same-day evening"), text: _t("Order by 2 PM, get it today 6 - 8 PM") },
            { key: "windows", name: _t("🕘 Morning / Evening"), text: _t("A 2-hour window tomorrow") },
            { key: "asap", name: _t("⚡ Soonest only"), text: _t("No choice - everyone gets the soonest") },
        ];
    }
    /** An example: switches the current times off and adds the example's. */
    usePreset(key) {
        const d = this.state.draft;
        const mode = d.quickOn ? "all" : "all";
        const sets = {
            standard: [["Standard", "days", 3, 0, 0, 24, 0], ["Tomorrow", "days", 1, 0, 0, 24, 49]],
            evening: [["This evening", "window", 0, 18, 20, 14, 29], ["Tomorrow", "days", 1, 0, 0, 24, 0]],
            windows: [["Tomorrow morning", "window", 1, 9, 11, 24, 0], ["Tomorrow evening", "window", 1, 18, 20, 24, 0]],
            asap: [],
        };
        d.slots.forEach((s) => { s.active = false; });
        if (key === "asap") { d.slotsOn = false; this.notification.add(_t("Done: customers get the soonest delivery. Save all to keep it."), { type: "info" }); return; }
        d.slotsOn = true;
        (sets[key] || []).forEach(([heading, kind, day, from, to, before, fee], i) => {
            this.newSlots = (this.newSlots || 0) + 1;
            d.slots.push({ id: null, key: `new-${this.newSlots}`, mode, kind, heading: _t(heading), detail: "",
                dayOffset: String(day), fromHour: String(from || 18), toHour: String(to || 20), orderBefore: String(before),
                fee: String(fee), capacity: "0", active: true, confirm: "", sequence: String((i + 1) * 10) });
        });
        this.notification.add(_t("Example added - change anything, then Save all."), { type: "info" });
    }
    /** What the phone shows at the pretend time. */
    slotPreview() {
        const d = this.state.draft, now = this.state.slotNow;
        const live = d.slotsOn ? d.slots.filter((s) => s.active && (d.quickOn || s.mode !== "quick")) : [];
        const late = (s) => s.kind === "window" && Number(s.dayOffset) === 0 && Number(s.orderBefore) < 24 && now >= Number(s.orderBefore);
        return { shown: live.filter((s) => !late(s)).sort((a, b) => Number(a.sequence) - Number(b.sequence)), hidden: live.filter(late) };
    }

    /** The button under the Quick and Express switch: to the part of this
     *  page that sets it up - branches when on, the one fee when off. */
    goSetUp() {
        const id = this.state.draft.quickOn ? "dz-branches" : "dz-fees";
        document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }

    // -------------------------------------------------------------- actions

    /** "Answer a replacement within": the choices, plus the saved value. */
    replaceChoices(minutes) {
        const base = [5, 10, 15, 30, 60, 120, 240, 480, 1440];
        const all = base.includes(minutes) || !minutes ? base : [...base, minutes].sort((a, b) => a - b);
        return all.map((m) => [m, m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`]);
    }

    async save() {
        const d = this.state.draft;
        const body = {
            mode: d.mode,
            quickOn: d.quickOn,
            branches: d.branches.map((b) => ({
                id: b.id, pin: b.pin, quick: b.quick, quickKm: b.quickKm, maybeKm: b.maybeKm,
                ownFees: b.ownFees, quickFee: b.quickFee, expressFee: b.expressFee, freeAbove: b.freeAbove,
            })),
            cells: Object.values(d.cells).filter((c) => c.arrives),
            fees: d.fees,
            slotsOn: d.slotsOn,
            slots: d.slots,
        };
        if (d.replace) {
            body.replace = d.replace;
        }
        if (d.whatsapp) {
            // "Ask for a review" is saved on Settings > Reviews now: never
            // send an old copy from here that could undo it (4 Dec 2026).
            const { askReview, ...wa } = d.whatsapp;
            body.whatsapp = wa;
        }
        this.state.busy = true;
        try {
            const result = await this.orm.call(PAGE, "mart369_settings_save", [body]);
            if (!result.ok) {
                const map = {};
                for (const e of result.errors || []) {
                    map[`${e.section}|${e.row}|${e.field}`] = e.message;
                }
                this.state.errs = map;
                const n = (result.errors || []).length;
                this.state.banner = n === 1
                    ? _t("Nothing was saved. Fix the value marked in red, then Save all again.")
                    : _t("Nothing was saved. Fix the %s values marked in red, then Save all again.", n);
                if (n && !Object.keys(map).some((k) => k.split("|")[2])) {
                    this.state.banner = result.errors[0].message;
                }
                return;
            }
            this.show(result.page);
            this.notification.add(_t("Delivery settings saved"), { type: "success" });
        } catch (err) {
            this.notification.add(err?.data?.message || err?.message || _t("That could not be saved."), { type: "danger" });
        } finally {
            this.state.busy = false;
        }
    }

    discard() {
        this.state.draft = JSON.parse(this.state.base);
        this.state.errs = {};
        this.state.banner = "";
    }

    async runSetup() {
        this.state.busy = true;
        try {
            const out = await this.orm.call("stock.warehouse", "mart369_setup_run", []);
            this.state.done = out.done || [];
            await this.load();
        } finally {
            this.state.busy = false;
        }
    }

    open(xmlid) {
        this.action.doAction(xmlid).catch(() =>
            this.notification.add(_t("That screen is not installed here."), { type: "warning" }));
    }

    async fix(c) {
        const where = {
            branch: "mart369_cart.action_mart369_delivery_desk",
            address: "mart369_cart.action_mart369_delivery_desk",
            fees: null, slots: null, routes: null,
            riders: "sales_automation_delivery.action_sa_delivery_partner",
            shop: "sales_automation_delivery.action_sa_delivery_shop",
        }[c.fix];
        if (c.fix === "address" && c.branch) {
            this.action.doAction(await this.orm.call("stock.warehouse", "action_mart369_fix", [[c.branch.id]]));
            return;
        }
        if (where) {
            this.open(where);
            return;
        }
        document.getElementById(`dz-${c.fix}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
}

registry.category("actions").add("mart369_cart.delivery_settings", DeliverySettings);
