/**
 * The deals desk - 369 Mart > Deals.
 *
 * The twin of the app's console screen, and deliberately the same one: staff
 * who work in 369ai should not get a different answer to "what is on offer"
 * than staff who work in the console. Both read `mart369_admin_list` on the
 * model, so the tiles and the cards cannot drift apart.
 *
 * What the list and form next door cannot say, and this does:
 *
 *  - **on now** is not the same as **switched on**. A deal can be on and
 *    waiting for Friday, or on and finished. Three different situations that
 *    a single checkbox renders identically, and each means something else to
 *    somebody asking why a price has not moved.
 *  - what a shopper will actually pay. The card shows the old price struck
 *    through and the new one beside it, worked out from the same numbers the
 *    storefront prices with - so nobody has to do the arithmetic to check.
 *
 * Editing happens in a dialog rather than a side panel. A deal is a short
 * form that is opened, changed and closed, not something you sit beside the
 * list and tinker with; and a dialog leaves the cards their full width, which
 * is what they need to show three prices without truncating product names.
 *
 * Nothing is written to the products. The lower price is computed whenever a
 * card, a basket or an order is priced, which is why switching a deal off
 * puts every price back with no cleanup.
 */
import { Component, onWillStart, useEffect, useState } from "@odoo/owl";
import { registry } from "@web/core/registry";
import { useService } from "@web/core/utils/hooks";
import { useDebounced } from "@web/core/utils/timing";
import { _t } from "@web/core/l10n/translation";
import { Confirm } from "@mart369/ui/confirm";
import { Dialog } from "@web/core/dialog/dialog";
import { Layout } from "@web/search/layout";
import { standardActionServiceProps } from "@web/webclient/actions/action_service";
import { Pick } from "@mart369/ui/pick";
import { Search } from "@mart369/ui/search";
import { Icon } from "@mart369/ui/icon";

const M = { deal: "mart369.deal", product: "product.template" };

/* Tile -> which deals it shows. `all` is the default, because a deal that is
   not running yet is exactly what somebody comes here to check on. */
export const TILES = [
    { key: "all", label: _t("All deals"), icon: "ticket" },
    { key: "live", label: _t("On right now"), icon: "bolt" },
    { key: "scheduled", label: _t("Starting later"), icon: "clock" },
    { key: "off", label: _t("Switched off"), icon: "pause" },
];

/** Money, in whatever the shop quotes in. Shared by both components. */
function format(amount, currency) {
    const n = Number(amount) || 0;
    const shown = n.toLocaleString(currency?.locale || undefined, {
        minimumFractionDigits: currency ? currency.decimals : 2,
        maximumFractionDigits: currency ? currency.decimals : 2,
    });
    if (!currency?.symbol) {
        return shown;
    }
    return currency.position === "after"
        ? `${shown} ${currency.symbol}`
        : `${currency.symbol}${shown}`;
}

/** A date from an input ("YYYY-MM-DDTHH:MM", local) or as stored
 *  ("YYYY-MM-DD HH:MM:SS", UTC) -> the stored UTC form, or false. */
function toUtc(value) {
    if (!value) {
        return false;
    }
    if (!value.includes("T")) {
        return value.slice(0, 19);
    }
    return new Date(value).toISOString().slice(0, 19).replace("T", " ");
}

/**
 * The editor, in a dialog.
 *
 * Holds its own draft so that typing never rewrites the card behind it, and
 * nothing reaches the shop until Save. Closing throws the draft away, which
 * is what somebody pressing Cancel means.
 */
export class DealDialog extends Component {
    static template = "mart369_cart.DealDialog";
    static components = { Dialog, Pick, Search, Icon };
    static props = {
        deal: { type: [Object, { value: null }], optional: true },
        currency: { type: [Object, { value: null }], optional: true },
        onSaved: Function,
        close: Function,
    };

    setup() {
        this.orm = useService("orm");
        this.notification = useService("notification");

        const deal = this.props.deal;
        this.state = useState({ pv: 0,
            draft: deal
                ? {
                    id: deal.id, name: deal.name, note: deal.note, kind: deal.kind,
                    value: deal.value, floor: deal.floor,
                    startsOn: deal.startsOn || "", endsOn: deal.endsOn || "",
                    products: [...(deal.pickedProducts || deal.products)],
                    categories: [...(deal.categories || [])],
                }
                : {
                    id: null, name: "", note: "", kind: "percent", value: 10,
                    floor: 0, startsOn: "", endsOn: "", products: [], categories: [],
                },
            q: "",
            results: [],
            busy: false,
            error: "",
            // The checkbox popup (4 Dec 2026): products or categories.
            picker: { open: false, tab: "products", q: "", items: [], loading: false },
            restore: null,
        });

        this.search = useDebounced(this._search, 300);
        this.pickerSearch = useDebounced(this._pickerLoad, 250);

        /* Auto-save the draft in this browser as it changes, so a cut-off
           (power, network, a closed tab) loses nothing. The shop itself only
           changes on Save. */
        this.draftKey = `369mart.dealDraft.${deal?.id || "new"}`;
        try {
            const kept = JSON.parse(window.localStorage.getItem(this.draftKey) || "null");
            if (kept && JSON.stringify(kept.draft) !== JSON.stringify(this.state.draft)) {
                this.state.restore = kept;
            }
        } catch { /* private window: no auto-save */ }
        useEffect(
            (json) => {
                if (this.state.restore) { return; }
                try { window.localStorage.setItem(this.draftKey, JSON.stringify({ at: Date.now(), draft: JSON.parse(json) })); } catch { /* full or blocked */ }
            },
            () => [JSON.stringify(this.state.draft)]
        );
    }

    restoreDraft(yes) {
        if (yes && this.state.restore) {
            Object.assign(this.state.draft, this.state.restore.draft);
            this.notification.add(_t("Back where you left off."), { type: "info" });
        }
        this.state.restore = null;
    }

    keptAt() {
        const at = this.state.restore?.at;
        return at ? new Date(at).toLocaleString() : "";
    }

    forgetDraft() {
        try { window.localStorage.removeItem(this.draftKey); } catch { /* nothing */ }
    }

    // --------------------------------------------- the checkbox popup
    openPicker(tab = "products") {
        Object.assign(this.state.picker, { open: true, tab, q: "", items: [] });
        this._pickerLoad();
    }

    pickerTab(tab) {
        Object.assign(this.state.picker, { tab, q: "", items: [] });
        this._pickerLoad();
    }

    onPickerSearch(ev) {
        this.state.picker.q = ev.target.value;
        this.pickerSearch();
    }

    async _pickerLoad() {
        const p = this.state.picker, q = (p.q || "").trim();
        const ask = (this._ask = (this._ask || 0) + 1);   // only the latest answer counts
        p.loading = true;
        try {
            if (p.tab === "products") {
                const domain = [["is_published", "=", true]];
                if (q) { domain.push(["name", "ilike", q]); }
                const rows = (await this.orm.searchRead(M.product, domain, ["id", "name", "list_price"], { limit: 80, order: "name" }))
                    .map((r) => ({ id: r.id, name: r.name, price: r.list_price }));
                if (ask === this._ask && p.tab === "products") { p.items = rows; }
            } else {
                const domain = q ? [["name", "ilike", q]] : [];
                const rows = (await this.orm.searchRead("product.public.category", domain, ["id", "display_name"], { limit: 200, order: "sequence, name" }))
                    .map((r) => ({ id: r.id, name: r.display_name }));
                if (ask === this._ask && p.tab === "categories") { p.items = rows; }
            }
        } catch (err) {
            if (ask === this._ask) {
                p.items = [];
                this.notification.add(err?.data?.message || _t("Could not load the list."), { type: "danger" });
            }
        } finally {
            if (ask === this._ask) { p.loading = false; }
        }
    }

    isPicked(item) {
        const list = this.state.picker.tab === "products" ? this.state.draft.products : this.state.draft.categories;
        return list.some((x) => x.id === item.id);
    }

    /** Ticking a box changes the draft at once (and so it is auto-saved). */
    togglePick(item) {
        const key = this.state.picker.tab === "products" ? "products" : "categories";
        const list = this.state.draft[key];
        this.state.draft[key] = list.some((x) => x.id === item.id)
            ? list.filter((x) => x.id !== item.id)
            : [...list, { ...item }];
    }

    pickAllShown(on) {
        const key = this.state.picker.tab === "products" ? "products" : "categories";
        const shown = this.state.picker.items;
        const rest = this.state.draft[key].filter((x) => !shown.some((s) => s.id === x.id));
        this.state.draft[key] = on ? [...rest, ...shown.map((s) => ({ ...s }))] : rest;
    }

    /** "6 products · 1 category - A, B, C and 3 more" */
    pickedSummary() {
        const d = this.state.draft;
        const parts = [];
        if (d.products.length) { parts.push(d.products.length === 1 ? _t("1 product") : _t("%s products", d.products.length)); }
        if (d.categories.length) { parts.push(d.categories.length === 1 ? _t("1 category") : _t("%s categories", d.categories.length)); }
        const names = [...d.categories, ...d.products].map((x) => x.name);
        const shown = names.slice(0, 3).join(", ");
        return parts.join(" · ") + " – " + shown + (names.length > 3 ? " " + _t("and %s more", names.length - 3) : "");
    }

    clearPicked(key) {
        if (!key || key === "products") { this.state.draft.products = []; }
        if (!key || key === "categories") { this.state.draft.categories = []; }
    }

    dropCategory(id) {
        this.state.draft.categories = this.state.draft.categories.filter((c) => c.id !== id);
    }

    edit(field, ev) {
        this.set(field, ev.target.value);
    }

    /** The same write as `edit`, given the value rather than the event an input
     *  carried it in - which is what a component hands back. */
    set(field, value) {
        this.state.draft[field] =
            field === "value" || field === "floor" ? parseFloat(value || 0) : value;
    }

    /** What the discount is, in the shop's words rather than the field's. */
    get kindOptions() {
        return [
            ["percent", _t("Percentage off")],
            ["amount", _t("Amount off")],
        ];
    }

    async _search() {
        const q = (this.state.q || "").trim();
        if (!q) {
            this.state.results = [];
            return;
        }
        try {
            this.state.results = await this.orm.searchRead(
                M.product,
                [["is_published", "=", true], ["name", "ilike", q]],
                ["id", "name", "list_price"],
                { limit: 12 }
            );
        } catch {
            this.state.results = [];
        }
    }

    onSearch(q) {
        this.state.q = q;
        this.search();
    }

    add(product) {
        const draft = this.state.draft;
        if (draft.products.some((p) => p.id === product.id)) {
            return;
        }
        draft.products.push({
            id: product.id, name: product.name, price: product.list_price,
        });
        this.state.q = "";
        this.state.results = [];
    }

    drop(id) {
        this.state.draft.products = this.state.draft.products.filter((p) => p.id !== id);
    }

    /* What this draft would charge for something at `price`. Mirrors
       `_mart369_apply` on the model so the dialog can show the new price
       while it is being typed - the server still decides on save. */
    preview(price) {
        const d = this.state.draft;
        if (!d || !price) {
            return price;
        }
        const cut = d.kind === "percent" ? (price * (d.value || 0)) / 100 : d.value || 0;
        let out = price - cut;
        if (d.floor) {
            out = Math.max(out, d.floor);
        }
        return Math.max(out, 0.01);
    }

    money(amount) {
        return format(amount, this.props.currency);
    }

    /* the store preview on the right (5 Dec 2026) */
    pvItem() {
        const list = this.state.draft.products || [];
        return list.length ? list[Math.min(this.state.pv || 0, list.length - 1)] : null;
    }
    pvMove(step) {
        const n = (this.state.draft.products || []).length;
        this.state.pv = n ? (((this.state.pv || 0) + step) % n + n) % n : 0;
    }
    /** The biggest % off among the picked products, as the store's badge rounds it. */
    pvOff() {
        let best = 0;
        for (const p of this.state.draft.products || []) {
            if (p.price > 0) {
                best = Math.max(best, Math.round((1 - this.preview(p.price) / p.price) * 100));
            }
        }
        return best;
    }

    /** Stored UTC -> the input's local time (5 Dec 2026: was shown as UTC). */
    forInput(value) {
        if (!value || value.includes("T")) {
            return value || "";
        }
        return DealDesk.prototype.forInput(value);
    }

    get canSave() {
        const d = this.state.draft;
        return d.name.trim().length > 1 && (d.products.length > 0 || d.categories.length > 0) && d.value > 0;
    }

    async save() {
        if (!this.canSave || this.state.busy) {
            return;
        }
        const d = this.state.draft;
        const values = {
            name: d.name.trim(),
            note: d.note || false,
            kind: d.kind,
            value: d.value || 0,
            floor: d.floor || 0,
            starts_on: toUtc(d.startsOn),
            ends_on: toUtc(d.endsOn),
            product_ids: [[6, 0, d.products.map((p) => p.id)]],
            categ_ids: [[6, 0, d.categories.map((c) => c.id)]],
        };
        this.state.busy = true;
        try {
            if (d.id) {
                await this.orm.write(M.deal, [d.id], values);
            } else {
                await this.orm.create(M.deal, [values]);
            }
            this.forgetDraft();
            this.props.close();
            await this.props.onSaved(
                d.id ? _t('"%s" saved.', values.name) : _t('"%s" created.', values.name)
            );
        } catch (err) {
            /* The dialog stays open with the message in it. The model refuses
               a percentage over 90 in its own words, and closing would throw
               away everything just typed. */
            this.state.error =
                err?.data?.message || err?.message?.data?.message || err?.message ||
                _t("That could not be saved.");
        } finally {
            this.state.busy = false;
        }
    }
}

export class DealDesk extends Component {
    static template = "mart369_cart.DealDesk";
    static components = { Layout, Icon };
    static props = { ...standardActionServiceProps };

    setup() {
        this.orm = useService("orm");
        this.action = useService("action");
        this.notification = useService("notification");
        this.dialog = useService("dialog");

        this.TILES = TILES;

        this.state = useState({
            deals: [],
            trash: [],
            trashDays: 30,
            trashOpen: false,
            counts: {},
            onOffer: 0,
            currency: null,
            tab: "all",
            loading: true,
            busy: false,
            error: "",
        });

        onWillStart(() => this.load());
    }

    // ------------------------------------------------------------- reading

    async load() {
        this.state.loading = true;
        try {
            const data = await this.orm.call(M.deal, "mart369_admin_list", []);
            this.state.deals = data.deals;
            this.state.trash = data.trash || [];
            this.state.trashDays = data.trashDays;
            this.state.counts = data.counts;
            this.state.onOffer = data.onOffer;
            this.state.currency = data.currency;
            this.state.error = "";
        } catch (err) {
            this.state.error = this.message(err);
        } finally {
            this.state.loading = false;
        }
    }

    message(err) {
        return (
            err?.data?.message || err?.message?.data?.message || err?.message ||
            _t("We could not reach the shop.")
        );
    }

    /* Read-after-write, like every other screen in the suite. `live` and the
       tile numbers are the server's, and guessing them is how a panel starts
       lying about what shoppers can see. */
    async run(fn, ok) {
        if (this.state.busy) {
            return false;
        }
        this.state.busy = true;
        try {
            await fn();
            await this.load();
            if (ok) {
                this.notification.add(ok, { type: "success" });
            }
            return true;
        } catch (err) {
            this.notification.add(this.message(err), { type: "danger" });
            return false;
        } finally {
            this.state.busy = false;
        }
    }

    get shown() {
        const tab = this.state.tab;
        return this.state.deals.filter((d) => {
            if (tab === "live") return d.live;
            if (tab === "scheduled") return d.active && !d.live && d.startsOn;
            if (tab === "off") return !d.active;
            return true;
        });
    }

    tileCount(tile) {
        return this.state.counts?.[tile.key] ?? 0;
    }

    pick(tab) {
        this.state.tab = tab;
    }

    // ------------------------------------------------------------- writing

    /** Tapping a card opens it for editing. */
    open(deal) {
        this.dialog.add(DealDialog, {
            deal: deal || null,
            currency: this.state.currency,
            onSaved: async (message) => {
                await this.load();
                this.notification.add(message, { type: "success" });
            },
        });
    }

    toggle(deal) {
        // switching off asks first (5 Dec 2026): it takes the lower price off the store at once
        if (deal.active) {
            this.dialog.add(Confirm, {
                title: _t('Switch off "%s"?', deal.name),
                body: _t("Its products go back to their normal price in the store straight away. " +
                         "You can switch it on again later."),
                confirmLabel: _t("Switch off"),
                confirmClass: "btn-danger",
                confirm: () => this._toggle(deal),
            });
            return;
        }
        return this._toggle(deal);
    }

    _toggle(deal) {
        return this.run(
            () => this.orm.write(M.deal, [deal.id], { active: !deal.active }),
            deal.active
                ? _t('"%s" switched off. Every price it touched is back.', deal.name)
                : _t('"%s" switched on.', deal.name)
        );
    }

    // ------------------------------------- dates on the card (5 Dec 2026)

    /** "YYYY-MM-DD HH:MM:SS" in UTC, the way the server stores it. */
    _utc(date) {
        return date.toISOString().slice(0, 19).replace("T", " ");
    }

    /** The stored UTC time as the input's local "YYYY-MM-DDTHH:MM". */
    forInput(value) {
        if (!value) {
            return "";
        }
        const d = new Date(value.replace(" ", "T") + "Z");
        const pad = (n) => String(n).padStart(2, "0");
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    }

    /** A date typed on the card: From or To. Empty means "straight away" /
     *  "no end". */
    setDate(deal, field, ev) {
        const raw = ev.target.value;
        const value = raw ? this._utc(new Date(raw)) : false;
        return this.run(() => this.orm.write(M.deal, [deal.id], { [field]: value }),
                        _t('"%s" dates saved.', deal.name));
    }

    /** The quick To buttons: 1 day, 3 days, 1 week from now, or no end. */
    endIn(deal, days) {
        const value = days ? this._utc(new Date(Date.now() + days * 86400000)) : false;
        return this.run(() => this.orm.write(M.deal, [deal.id], { ends_on: value }),
                        days ? _t('"%s" now ends in %s day(s).', deal.name, days)
                             : _t('"%s" now runs until you switch it off.', deal.name));
    }

    /** A finished deal starts again today, for as long as it ran before. */
    runAgain(deal) {
        return this.run(() => this.orm.call(M.deal, "action_run_again", [[deal.id]]),
                        _t('"%s" is running again.', deal.name));
    }

    finished(deal) {
        return Boolean(deal.endsOn && new Date(deal.endsOn.replace(" ", "T") + "Z") < new Date());
    }

    remove(deal) {
        this.dialog.add(Confirm, {
            title: _t('Remove "%s"?', deal.name),
            body: this.state.trashDays
                ? _t(
                    "It stops discounting straight away and waits in the Trash " +
                        "for %s days, where you can put it back.",
                    this.state.trashDays
                )
                : _t(
                    "It stops discounting straight away and waits in the Trash, " +
                        "where you can put it back."
                ),
            confirmLabel: _t("Remove deal"),
            confirmClass: "btn-danger",
            confirm: () =>
                this.run(() => this.orm.call(M.deal, "action_trash", [[deal.id]]),
                         _t("Moved to the Trash.")),
            cancel: () => {},
        });
    }

    // -------------------------------------------------------------- the Trash

    openTrash() {
        this.state.trashOpen = !this.state.trashOpen;
    }

    restore(deal) {
        return this.run(
            () => this.orm.call(M.deal, "action_restore", [[deal.id]]),
            _t('"%s" is back.', deal.name)
        );
    }

    /* Gone now rather than in thirty days. Only offered from the Trash, so
       nothing is destroyed without having been visible there first. */
    forget(deal) {
        this.dialog.add(Confirm, {
            title: _t("Delete for good?"),
            body: _t(
                '"%s" goes now. Orders already placed keep what they were ' +
                    "charged - the price was frozen onto the line at the time - " +
                    "so only this record goes.",
                deal.name
            ),
            confirmLabel: _t("Delete for good"),
            confirmClass: "btn-danger",
            confirm: () =>
                this.run(() => this.orm.unlink(M.deal, [deal.id]), _t("Deleted.")),
            cancel: () => {},
        });
    }

    /* The list and the form are still there for grouping, export and
       everything this screen deliberately does not do. */
    allViews() {
        this.action.doAction("mart369_cart.action_mart369_deals");
    }

    // ------------------------------------------------------------ printing

    money(amount) {
        return format(amount, this.state.currency);
    }

    /** "Tue 8 Dec, 10:11 AM", in the viewer's own time (5 Dec 2026: was the
     *  stored UTC "2026-12-08 · 04:41"). */
    when(value) {
        if (!value) {
            return "";
        }
        const d = new Date(value.replace(" ", "T") + "Z");
        const day = d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
        const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
        return `${day}, ${time}`;
    }

    /* Why a deal is not running, in the words somebody would use asking. */
    why(deal) {
        if (!deal.active) return _t("Switched off");
        if (deal.live) {
            return deal.endsOn ? _t("On now, until %s", this.when(deal.endsOn)) : _t("On now");
        }
        if (deal.startsOn) return _t("Starts %s", this.when(deal.startsOn));
        return _t("Finished");
    }

    worth(deal) {
        // One per cent sign: JS _t does no printf unescaping, so "%%" would
        // reach the screen as two characters.
        return deal.kind === "percent"
            ? _t("%s% off", deal.value)
            : _t("%s off", this.money(deal.value));
    }
}

registry.category("actions").add("mart369_cart.deals", DealDesk);
