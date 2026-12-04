/**
 * Settings - the app console's Settings screen, inside 369ai.
 *
 * The twin of /admin/settings. It reads `mart369.config.mart369_admin_settings`
 * and saves one tab at a time through `mart369_admin_save`, the same two
 * methods the console calls. Each tab lands on the record that really decides
 * it - the company, 369ai's payment providers, the shared settings record - so
 * neither screen keeps a copy the other could drift from. What lives where is
 * written down in mart369/models/settings_admin.py.
 */
import { Component, onWillStart, useState } from "@odoo/owl";
import { registry } from "@web/core/registry";
import { useBus, useService } from "@web/core/utils/hooks";
import { useSetupAction } from "@web/search/action_hook";
import { _t } from "@web/core/l10n/translation";
import { Layout } from "@web/search/layout";
import { standardActionServiceProps } from "@web/webclient/actions/action_service";
import { Icon } from "@mart369/ui/icon";
import { Tabs } from "@mart369/ui/tabs";
import { Switch } from "@mart369/ui/switch";
import { Pick } from "@mart369/ui/pick";
import { Dialog } from "@web/core/dialog/dialog";
import { MAIL_BANNERS, MAIL_LINE, MESSAGE_STEPS, MESSAGE_WORDS, toCodes, toPreview, toWords } from "./message_words";

const MODEL = "mart369.config";

// The order of the tabs. Tabs added by other modules (WhatsApp, E-mail)
// take their place through insertTab().
const TAB_ORDER = [
    "store", "payments", "customers", "reviews", "loyalty",
    "whatsapp", "email", "popups", "products", "badges", "alerts",
];

const STORE_FIELDS = [
    { key: "name", label: _t("Company name (on invoices)"), wide: true },
    { key: "phone", label: _t("Phone") },
    { key: "email", label: _t("Email"), type: "email" },
    { key: "street", label: _t("Address"), wide: true, placeholder: _t("Door number and street") },
    { key: "street2", label: _t("Area") },
    { key: "city", label: _t("City") },
    { key: "zip", label: _t("PIN code") },
    { key: "gstin", label: _t("GSTIN") },
];

// Shop name and logo (4 Dec 2026): the previews of where each shows.
// The shop's own logo when none is uploaded (4 Dec 2026) - never the module icon.
const DEFAULT_LOGO = "/mart369/static/img/369mart-logo.png";
const WHITE_EDGE = "filter: drop-shadow(1.2px 0 0 #fff) drop-shadow(-1.2px 0 0 #fff) drop-shadow(0 1.2px 0 #fff) drop-shadow(0 -1.2px 0 #fff)";
const LOGO_SPOTS = [
    // label, background, dark copy with white edge, small icon
    [_t("Shop header"), "#fff", false, false],
    [_t("Sign-in panel"), "#0b6e9a", true, false],
    [_t("Footer"), "#0d2433", true, false],
    [_t("Admin side menu"), "#14233a", true, false],
    [_t("Browser tab icon"), "#eef2f5", false, true],
    [_t("Order e-mail top"), "#fff", false, false],
    [_t("Receipt and invoice"), "#fff", false, false],
    [_t("Payment and tracking pages"), "#f6f8fa", false, false],
];

const ALERTS = [
    { key: "newOrder", label: _t("New orders"), help: _t("Badge and bell when orders are waiting to be moved on") },
    { key: "lowStock", label: _t("Low stock"), help: _t("Bell when products reach the level where the app says “Only N left”") },
];

// Which products the web shop lists (mart369/models/product_listing.py).
const VISIBILITY = [
    { key: "requirePrice", icon: "money", label: _t("Show only products with a price"), help: _t("Products with no price, or a price of 0, are hidden") },
    { key: "requireImage", icon: "camera", label: _t("Show only products with a picture"), help: _t("Products with no picture are hidden") },
    { key: "requireStock", icon: "box", label: _t("Show only products in stock"), help: _t("Products with no stock left, or whose stock is not counted, are hidden") },
];

// The pills under the price on every product (mart369_product, Settings > Badges).
const BADGES = [
    { key: "returns", icon: "refresh", label: _t("Returns"), placeholder: _t("7-day replacement") },
    { key: "warranty", icon: "check", label: _t("Warranty"), placeholder: _t("Warranty as listed"),
      help: _t("A product's own “Warranty: 1 year” detail is shown instead when it has one") },
    { key: "cod", icon: "money", label: _t("Cash on delivery"), placeholder: _t("Cash on delivery") },
    { key: "secure", icon: "lock", label: _t("Secure payment"), placeholder: _t("Secure payment") },
];

const PAY_ICON ={ cod: "money", wallet: "wallet", gateway: "lock" };
const PAY_STATE = {
    enabled: [_t("On"), "green"],
    test: [_t("Test mode"), "orange"],
    disabled: [_t("Off"), "grey"],
};

function message(err) {
    return (
        err?.data?.message ||
        err?.message?.data?.message ||
        err?.message ||
        _t("We could not reach the shop.")
    );
}

function money(amount, currency) {
    const value = Number(amount) || 0;
    const decimals = currency?.decimals ?? 2;
    const shown = value.toLocaleString(currency?.locale, {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
    });
    if (!currency?.symbol) {
        return shown;
    }
    return currency.position === "after"
        ? `${shown} ${currency.symbol}`
        : `${currency.symbol}${shown}`;
}

const copy = (v) => JSON.parse(JSON.stringify(v));

// Settings > Reviews: what a customer may attach (mart369_account).
const REVIEW_PRESETS = {
    maxPhotos: { values: [1, 3, 5, 8], label: (n) => _t("%s photos", n), unit: _t("Photos") },
    photoMb: { values: [2, 5, 10], label: (n) => _t("%s MB", n), unit: _t("MB") },
    videoSeconds: { values: [15, 30, 60], label: (n) => _t("%s seconds", n), unit: _t("Seconds") },
    videoMb: { values: [10, 25, 50], label: (n) => _t("%s MB", n), unit: _t("MB") },
};

// The usual choices for "New for" and "Dormant after"; anything else is Custom.
const DAY_PRESETS = [15, 30, 45, 60, 90, 120, 150];

/** Leaving a tab with unsaved changes: Save, Discard or Stay. Save only
 *  saves the tab being left, so this is asked before the edits are lost. */
export class LeaveTabDialog extends Component {
    static template = "mart369_payment.LeaveTabDialog";
    static components = { Dialog };
    static props = {
        close: { type: Function },
        onSave: { type: Function },
        onDiscard: { type: Function },
        onStay: { type: Function, optional: true },
        leaving: { type: Boolean, optional: true },
    };

    pick(fn) {
        // The choice first, then close: closing alone means "Stay".
        fn?.();
        this.props.close();
    }
}

/** Custom number of days, asked for in a small dialog. */
export class DaysDialog extends Component {
    static template = "mart369_payment.DaysDialog";
    static components = { Dialog };
    static props = {
        close: { type: Function },
        title: { type: String },
        value: { type: Number },
        onSave: { type: Function },
        unit: { type: String, optional: true }, // "Days" (default) or "Minutes"
    };

    setup() {
        this.state = useState({ value: String(this.props.value || "") });
    }

    get unit() {
        return this.props.unit || _t("Days");
    }

    get days() {
        return Number(this.state.value);
    }

    get canSave() {
        return Number.isInteger(this.days) && this.days >= 1 && this.days <= 43200;
    }

    edit(ev) {
        this.state.value = ev.target.value.replace(/\D/g, "");
    }

    save() {
        if (!this.canSave) {
            return;
        }
        this.props.onSave(this.days);
        this.props.close();
    }
}

export class SettingsDesk extends Component {
    static template = "mart369_payment.SettingsDesk";
    static components = { Layout, Icon, Tabs, Switch, Pick };
    static props = { ...standardActionServiceProps };

    setup() {
        this.orm = useService("orm");
        this.action = useService("action");
        this.notification = useService("notification");
        this.dialog = useService("dialog");
        /* Leaving Settings with changes not saved - back, the breadcrumb,
           another menu: ask Save / Leave without saving / Stay. Closing or
           reloading the browser tab gets the browser's own "Leave site?". */
        /* Asked straight on the web client's own "anything not saved?" call
           too (back, breadcrumb, menu all send it), so the question never
           depends on the action hook alone. confirmLeave opens one pop-up
           however many times it is asked. */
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

        this.STORE_FIELDS = STORE_FIELDS;
        this.ALERTS = ALERTS;
        this.VISIBILITY = VISIBILITY;
        this.BADGES = BADGES;
        this.PAY_ICON = PAY_ICON;
        this.MESSAGE_STEPS = MESSAGE_STEPS;
        this.MESSAGE_WORDS = MESSAGE_WORDS;
        this.MAIL_BANNERS = MAIL_BANNERS;
        this.MAIL_LINE = MAIL_LINE;
        this.REFUNDS_TO = [["wallet", _t("369 Wallet")], ["original", _t("Original payment")]];

        this.state = useState({
            tab: "store",
            saved: null,
            draft: null,
            loading: true,
            busy: false,
            error: "",
        });

        onWillStart(() => this.load());
    }

    // -------------------------------------------------------------- reading

    async load() {
        this.state.loading = true;
        try {
            const settings = await this.orm.call(MODEL, "mart369_admin_settings", []);
            this.take(settings);
            this.state.error = "";
        } catch (err) {
            this.state.error = message(err);
        } finally {
            this.state.loading = false;
        }
    }

    /** What the shop answered becomes both the saved copy and the draft, so a
     *  save shows what was stored, not what was typed. */
    take(settings) {
        this.state.saved = settings;
        this.state.draft = copy(settings);
    }

    // ---------------------------------------------------------------- state

    // ------------------------------------------------- shop name and logo

    get shopName() {
        return ((this.state.draft.store || {}).shopName || "").trim() || "369 Mart";
    }

    get nameRows() {
        const n = this.shopName;
        return [
            [_t("Browser tab"), n, ""],
            [_t("Footer"), `© 2026 ${n}`, ""],
            [_t("Sign-in page"), _t("Sign in to %s with your mobile number", n), ""],
            [_t("Order e-mail"), _t("Your %s order #1042 is confirmed", n), _t("Thank you for shopping with %s.", n)],
            [_t("WhatsApp update"), _t("Your order is on its way. Thank you for shopping with %s.", n), ""],
            [_t("Sign-in code"), _t("%s: your sign-in code is 482193", n), ""],
            [_t("Receipt and invoice title"), `${n} · ${_t("Receipt")}`, ""],
            [_t("Help chat"), _t("%s help", n), ""],
            [_t("Payment and review pages"), _t("Pay %s · Review your order from %s", n, n), ""],
        ];
    }

    get logoRows() {
        const logo = (this.state.draft.store || {}).logo || "";
        const img = logo || DEFAULT_LOGO;
        // A saved logo has its dark copy; a new upload shows itself until saved.
        const dark = logo.startsWith("/369mart/logo?") ? logo.replace("/369mart/logo?", "/369mart/logo-dark?") : img;
        return LOGO_SPOTS.map(([label, bg, onDark, small]) => ({
            label, small,
            bg: `background: ${bg}`,
            src: onDark ? dark : img,
            style: onDark ? WHITE_EDGE : "",
        }));
    }

    pickLogo(ev) {
        const file = ev.target.files && ev.target.files[0];
        ev.target.value = "";
        if (!file) {
            return;
        }
        if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
            this.state.error = _t("The logo must be a PNG, JPG or WebP picture.");
            return;
        }
        if (file.size > 3 * 1024 * 1024) {
            this.state.error = _t("The logo is too big - please use one under 3 MB.");
            return;
        }
        const reader = new FileReader();
        reader.onload = () => {
            this.state.error = "";
            this.setField("store", "logo", String(reader.result));
        };
        reader.readAsDataURL(file);
    }

    get group() {
        return { payments: "pay", products: "visibility" }[this.state.tab] || this.state.tab;
    }

    /** Put a tab in its place in TAB_ORDER (used by the WhatsApp and
     *  E-mail modules too). */
    insertTab(tabs, item) {
        const rank = (key) => {
            const i = TAB_ORDER.indexOf(key);
            return i < 0 ? TAB_ORDER.length - 1 : i;
        };
        const at = tabs.findIndex((t) => rank(t[0]) > rank(item[0]));
        tabs.splice(at < 0 ? tabs.length : at, 0, item);
        return tabs;
    }

    get tabItems() {
        const tabs = [["store", _t("Store"), null]];
        if (this.state.saved?.pay) {
            tabs.push(["payments", _t("Payments"), null]);
        }
        // Added by mart369_auth: how long New lasts, when Dormant starts.
        if (this.state.saved?.customers) {
            tabs.push(["customers", _t("Customers"), null]);
        }
        // Added by mart369_order: how long a customer has to answer a replacement.
        // Orders (replacement times) moved to Store > Delivery, beside each
        // delivery (4 Dec 2026), so it shows only for Quick / Express when on.
        // Added by mart369_account: photo/video limits and blocked words.
        if (this.state.saved?.reviews) {
            tabs.push(["reviews", _t("Reviews"), null]);
        }
        // Added by mart369_loyalty: points on orders, on or off.
        if (this.state.saved?.loyalty) {
            tabs.push(["loyalty", _t("Loyalty"), null]);
        }
        // Added by mart369_account: each order step's pop-up.
        if (this.state.saved?.popups) {
            tabs.push(["popups", _t("Pop-ups"), null]);
        }
        // Empty while mart369_product_review is installed (its switches live there).
        if (this.state.saved?.visibility && this.VISIBILITY.length) {
            tabs.push(["products", _t("Products"), null]);
        }
        // Added by mart369_product: the pills under the price.
        if (this.state.saved?.badges) {
            tabs.push(["badges", _t("Badges"), null]);
        }
        tabs.push(["alerts", _t("Alerts"), null]);
        return tabs;
    }

    get dirty() {
        const { saved, draft } = this.state;
        if (!saved || !draft) {
            return false;
        }
        return JSON.stringify(saved[this.group]) !== JSON.stringify(draft[this.group])
            || (this.state.tab === "loyalty" && this.couponsChanged);
    }

    /** Coupons & rewards on/off sits on the Loyalty tab too (mart369_cart). */
    get couponsChanged() {
        const { saved, draft } = this.state;
        return !!draft?.coupons
            && JSON.stringify(saved?.coupons) !== JSON.stringify(draft.coupons);
    }

    /** true: go on leaving. false: stay here. */
    confirmLeave() {
        if (!this.dirty) {
            return true;
        }
        // Asked twice for one leave (hook + bus): the same open pop-up answers both.
        if (this._leaving) {
            return this._leaving;
        }
        this._leaving = new Promise((resolve) => {
            let answered = false;
            let chosen = false;
            const answer = (go) => {
                if (!answered) {
                    answered = true;
                    resolve(go);
                }
            };
            this.dialog.add(LeaveTabDialog, {
                leaving: true,
                onSave: async () => {
                    chosen = true;
                    await this.save();
                    // A failed save stays, with the error shown.
                    answer(!this.dirty);
                },
                onDiscard: () => {
                    chosen = true;
                    this.reset();
                    answer(true);
                },
                onStay: () => answer(false),
            }, { onClose: () => { if (!chosen) { answer(false); } } });
        });
        const leaving = this._leaving;
        leaving.finally(() => { if (this._leaving === leaving) { this._leaving = null; } });
        return leaving;
    }

    pickTab(tab) {
        if (tab === this.state.tab) {
            return;
        }
        if (!this.dirty) {
            this.state.tab = tab;
            this.state.error = "";
            return;
        }
        this.dialog.add(LeaveTabDialog, {
            onSave: async () => {
                await this.save();
                // A failed save keeps the tab and its edits, with the error shown.
                if (!this.dirty) {
                    this.state.tab = tab;
                }
            },
            onDiscard: () => {
                this.reset();
                this.state.tab = tab;
            },
        });
    }

    /** Every way of paying is switched off: the checkout can take nothing. */
    get allPayOff() {
        const providers = this.state.draft?.pay?.providers || [];
        return providers.length > 0 && providers.every((p) => p.state === "disabled");
    }

    /** "Spend ₹100 → 10 points · 10 points = ₹1 off · use from 50 points" */
    get loyaltyRule() {
        const L = this.state.draft.loyalty || {};
        const r = L.rule;
        if (!r) {
            return _t("There is no points rule yet.");
        }
        const sym = (L.currency && (L.currency.symbol || L.currency.sign)) || "";
        const n = (v) => (Math.round((Number(v) || 0) * 100) / 100).toLocaleString();
        let text = `${_t("Spend")} ${sym}${n(r.spend)} → ${n(r.earn)} ${_t("points")} · ${n(r.perRupee)} ${_t("points")} = ${sym}1 ${_t("off")} · ${_t("use from")} ${n(r.minRedeem)} ${_t("points")}`;
        if (r.maxPercent < 100) {
            text += ` · ${_t("up to")} ${n(r.maxPercent)}% ${_t("of an order")}`;
        }
        return text;
    }

    setField(group, key, value) {
        this.state.draft[group][key] = value;
    }

    /** The day choices as Pick takes them. A saved number that is not one of
     *  the usual ones is listed too, marked custom, so it shows as chosen. */
    dayOptions(key) {
        const current = this.state.draft.customers[key];
        const days = DAY_PRESETS.includes(current) || !current
            ? DAY_PRESETS
            : [...DAY_PRESETS, current].sort((a, b) => a - b);
        return [
            ...days.map((d) => [String(d), DAY_PRESETS.includes(d) ? _t("%s days", d) : _t("%s days (custom)", d)]),
            ["custom", _t("Custom…")],
        ];
    }

    /** A review limit as Pick options, a saved odd number marked custom. */
    reviewOptions(key) {
        const preset = REVIEW_PRESETS[key];
        const current = this.state.draft.reviews[key];
        const values = preset.values.includes(current) || !current
            ? preset.values
            : [...preset.values, current].sort((a, b) => a - b);
        return [
            ...values.map((v) => [String(v), preset.values.includes(v) ? preset.label(v) : _t("%s (custom)", preset.label(v))]),
            ["custom", _t("Custom…")],
        ];
    }

    reviewValue(key) {
        return String(this.state.draft.reviews[key]);
    }

    pickReview(key, value, title) {
        if (value !== "custom") {
            this.state.draft.reviews[key] = Number(value);
            return;
        }
        this.dialog.add(DaysDialog, {
            title,
            unit: REVIEW_PRESETS[key].unit,
            value: this.state.draft.reviews[key],
            onSave: (n) => {
                this.state.draft.reviews[key] = n;
            },
        });
    }

    setReviewWords(ev) {
        this.state.draft.reviews.blockedWords = ev.target.value;
    }

    /** The Pick takes strings; the setting is a number. */
    dayValue(key) {
        return String(this.state.draft.customers[key]);
    }

    pickDays(key, value, title) {
        if (value !== "custom") {
            this.state.draft.customers[key] = Number(value);
            return;
        }
        this.dialog.add(DaysDialog, {
            title,
            value: this.state.draft.customers[key],
            onSave: (days) => {
                this.state.draft.customers[key] = days;
            },
        });
    }

    setBadge(key, prop, value) {
        this.state.draft.badges[key][prop] = value;
    }

    setCod(value) {
        this.state.draft.pay.codLimit = Number(String(value).replace(/[^\d.]/g, "")) || 0;
    }

    // ---- order messages (WhatsApp and Email tabs), in plain words

    msgWords(group, kind, step) {
        return toWords((this.state.draft[group][kind] || {})[step] || "");
    }

    setMsgWords(group, kind, step, value) {
        this.state.draft[group][kind] ||= {};
        this.state.draft[group][kind][step] = toCodes(value);
    }

    /** What the customer sees, with sample values filled in. */
    msgPreview(group, kind, step) {
        return toPreview((this.state.draft[group][kind] || {})[step] || "");
    }

    isMsgDefault(group, step) {
        const draft = this.state.draft[group];
        const defaults = draft.defaults || {};
        return ["subjects", "texts"].every((kind) =>
            !defaults[kind] || ((draft[kind] || {})[step] || "") === (defaults[kind][step] || "")
        );
    }

    /** Default: the shop's own subject and wording for this step. */
    useMsgDefault(group, step) {
        const draft = this.state.draft[group];
        for (const [kind, words] of Object.entries(draft.defaults || {})) {
            draft[kind] ||= {};
            draft[kind][step] = words[step] || "";
        }
    }

    setMsgOn(group, step, value) {
        this.state.draft[group].on[step] = value;
    }

    /** "+ Tracking link" puts {tracking link} at the end of the message. */
    addMsgWord(group, step, code) {
        const texts = (this.state.draft[group].texts ||= {});
        const text = texts[step] || "";
        texts[step] = (text && !/\s$/.test(text) ? text + " " : text) + `%(${code})s`;
    }

    setWallet(key, value) {
        this.state.draft.pay.wallet[key] = key === "refundsTo" || key === "enabled"
            ? value
            : Number(String(value).replace(/[^\d.]/g, "")) || 0;
    }

    get walletOn() {
        return !!this.state.draft?.pay?.wallet?.enabled;
    }

    toggleProvider(provider, on) {
        provider.state = on ? "enabled" : "disabled";
    }

    reset() {
        this.state.draft[this.group] = copy(this.state.saved[this.group]);
        if (this.state.tab === "loyalty" && this.state.draft.coupons) {
            this.state.draft.coupons = copy(this.state.saved.coupons);
        }
        this.state.error = "";
    }

    // --------------------------------------------------------------- saving

    async save() {
        if (this.state.busy) {
            return;
        }
        const group = this.group;
        let values = this.state.draft[group];
        if (group === "pay") {
            // Only what this screen can change: the switches and the limit.
            // The wallet's own row follows the 369 Wallet switch, so it is not sent.
            values = {
                providers: Object.fromEntries(
                    values.providers
                        .filter((p) => p.kind !== "wallet")
                        .map((p) => [p.id, p.state !== "disabled"])
                ),
                codLimit: values.codLimit,
                wallet: values.wallet,
            };
        } else if (group === "loyalty") {
            // The rule, options and shop switch are shown, not saved here.
            const { enabled, redeem, earnOn, settleDays } = values;
            values = { enabled, redeem, earnOn, settleDays };
        } else if (group === "whatsapp" && values.fromWaEmail) {
            // The number is set in WhatsApp › Configuration; not sent from here.
            values = Object.fromEntries(Object.entries(values).filter(
                ([key]) => !["defaults", "sessionId", "fromWaEmail", "sessions"].includes(key)));
        } else if ("defaults" in values) {
            // Shown only for the Default button; nothing to save.
            values = Object.fromEntries(Object.entries(values).filter(([key]) => key !== "defaults"));
        } else if (group === "store" && "logo" in values
                   && values.logo === (this.state.saved.store || {}).logo) {
            // The logo is uploaded in the console; sending back the one this
            // screen loaded ("" when there was none) would wipe a newer upload.
            values = Object.fromEntries(Object.entries(values).filter(([key]) => key !== "logo"));
        }
        this.state.busy = true;
        this.state.error = "";
        try {
            if (group === "loyalty" && this.couponsChanged) {
                await this.orm.call(MODEL, "mart369_admin_save", ["coupons", { enabled: !!this.state.draft.coupons.enabled }]);
            }
            const settings = await this.orm.call(MODEL, "mart369_admin_save", [group, values]);
            this.take(settings);
            this.notification.add(_t("Settings saved"), { type: "success" });
        } catch (err) {
            this.state.error = message(err);
        } finally {
            this.state.busy = false;
        }
    }

    // --------------------------------------------------------------- moving

    /** 369ai's own providers list, where a gateway's keys are entered. */
    openProviders() {
        this.action.doAction("payment.action_payment_provider");
    }

    /** The Loyalty tab's links to the screens its hints name. */
    async openLoyalty(xmlid) {
        try {
            await this.action.doAction(xmlid);
        } catch {
            this.state.error = _t("That loyalty screen isn't installed on this database.");
        }
    }

    /** "The 369 Wallet is set on the Payments tab" - go there. */
    goPayments() {
        this.pickTab("payments");
    }

    // --------------------------------------------------------------- drawing

    payState(p) {
        return PAY_STATE[p.state] || PAY_STATE.disabled;
    }

    payHelp(p) {
        const pay = this.state.draft.pay;
        if (p.kind === "cod") {
            return _t("Allowed up to %s", money(pay.codLimit, pay.currency));
        }
        if (p.state === "disabled" && !p.canEnable) {
            return _t("Set up its keys in 369ai to switch it on");
        }
        if (p.kind === "wallet") {
            return _t("Balance, refunds and rewards");
        }
        return _t("Card and UPI payments through this gateway");
    }
}

registry.category("actions").add("mart369_payment.settings", SettingsDesk);
