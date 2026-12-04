/**
 * Help, Rules & About us - 369 Mart > Page building (4 Dec 2026).
 *
 * The plain-words screen tried out on the practice page: a list on the left,
 * the form in the middle, the customer's phone on the right updating as you
 * type. Saves through mart369.info.page (models/help_desk.py). Deleting asks
 * first and moves to a Trash kept for 30 days.
 *
 * Drawn by hand into one box (like the practice page) rather than in OWL
 * templates: the toolbar works on a contenteditable that OWL must not redraw
 * while someone types.
 */
import { Component, onMounted, useRef } from "@odoo/owl";
import { registry } from "@web/core/registry";
import { useService } from "@web/core/utils/hooks";
import { standardActionServiceProps } from "@web/webclient/actions/action_service";

const MODEL = "mart369.info.page";
const QW = /^(what|how|when|where|why|who|whom|whose|which|can|could|do|does|did|is|are|was|were|will|would|should|shall|may|might|have|has)\b/i;
const REC_SUM = "Computer parts and gear, delivered fast";
const REC_TXT = "{shop name} sells computer parts, accessories and everyday electronics from stores near you.\n\nQuick items reach you in minutes. Everything else comes through Express in 2–5 days.\n\nEvery product is genuine and comes with its brand warranty. Pay online, with your 369 Wallet, or cash on delivery.\n\nQuestions? We answer on WhatsApp and by phone, 7 days a week.";
const REC_ONE = "Order from your phone and we deliver to your door in 2–5 days.";

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const wcount = (t) => (String(t || "").trim().match(/\S+/g) || []).length;

function tidy(t, fixes) {
    let s = t || "";
    let b = s; s = s.replace(/[ \t]{2,}/g, " "); if (s !== b) { fixes.add("Double spaces removed"); }
    b = s; s = s.replace(/\b(\w+)\s+\1\b/gi, "$1"); if (s !== b) { fixes.add("Word typed twice - one removed"); }
    b = s; s = s.replace(/\bi\b/g, "I"); if (s !== b) { fixes.add('"i" → "I"'); }
    b = s; s = s.replace(/\s+([,.!?;:])/g, "$1").replace(/([,;:])(?=[^\s\d])/g, "$1 ").replace(/([.!?])(?=[A-Za-z])/g, "$1 "); if (s !== b) { fixes.add("Spaces next to commas and full stops fixed"); }
    b = s; s = s.replace(/(^|[.!?]\s+|\n\s*)([a-z])/g, (m, p, c) => p + c.toUpperCase()); if (s !== b) { fixes.add("Capital letters put at the start"); }
    return s.trim();
}
function fixQ(q, fixes) {
    let s = tidy(q, fixes);
    if (s && QW.test(s) && !/[?]$/.test(s)) { s = s.replace(/[.!]$/, "") + "?"; fixes.add('"?" put at the end of the question'); }
    return s;
}
function fixA(a, fixes) {
    let s = tidy(a, fixes);
    const b = s;
    s = s.split("\n").map((p) => (p.trim() && !/[.!?:]$/.test(p.trim()) ? p.trimEnd() + "." : p)).join("\n");
    if (s !== b) { fixes.add("Full stop put at the end of each part"); }
    return s;
}
function fmtDate(iso) {
    if (!iso) { return ""; }
    const d = new Date(iso.replace(" ", "T") + (iso.length <= 19 ? "Z" : ""));
    return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) + " at " + d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}
function daysLeft(iso, days) {
    const d = new Date(iso.replace(" ", "T") + "Z");
    return Math.max(0, days - Math.floor((Date.now() - d) / 864e5));
}

export class HelpDesk extends Component {
    static template = "mart369_pages.HelpDesk";
    static props = { ...standardActionServiceProps };

    setup() {
        this.orm = useService("orm");
        this.notification = useService("notification");
        this.root = useRef("root");
        this.s = { tab: "help", sel: null, view: null, trash: false, data: null, onYes: null };
        onMounted(() => this.load());
    }

    // ------------------------------------------------------------- server
    async call(method, args = []) {
        try {
            this.s.data = await this.orm.call(MODEL, method, args);
            return true;
        } catch (err) {
            this.toast(err?.data?.message || err?.message || "That could not be saved.", "danger");
            return false;
        }
    }
    async load() {
        await this.call("mart369_desk_get");
        // Returns and Warranty (mart369_order); without it the tabs are hidden.
        try { this.s.rw = await this.orm.call("mart369.config", "mart369_returns_desk_get", []); } catch { this.s.rw = null; }
        this.draw();
    }
    toast(text, type = "success") { this.notification.add(text, { type }); }
    $(id) { return this.root.el.querySelector("#" + id); }

    // ------------------------------------------------------------ drawing
    draw() {
        const d = this.s.data;
        if (!d) { this.root.el.innerHTML = "<p style='padding:30px'>Loading…</p>"; return; }
        this.root.el.innerHTML = `
        <div class="hd-top"><h1>Help, Shop rules and About us<small>What customers see in Account › Help, Legal information and About us.</small></h1>
          <div class="hd-tabs">${[["help", "❓ Help questions"], ["legal", "📜 Shop rules"], ["about", "🏪 About us"], ...(this.s.rw ? [["ret", "↩️ Returns"], ["war", "🛡️ Warranty"]] : [])].map(([k, l]) => `<button data-tab="${k}" aria-pressed="${this.s.tab === k}">${l}</button>`).join("")}</div></div>
        <div class="hd-wrap"><section class="hd-panel" id="hd-list"></section><section class="hd-panel" id="hd-ed"></section>
          <section class="hd-panel hd-cust"><h2>📱 How it looks on the customer's phone</h2><div class="hd-phone" id="hd-cust"></div></section></div>
        <div class="hd-modal" id="hd-modal" hidden role="dialog" aria-modal="true"><div class="hd-mbox"><h3 id="hd-mt"></h3><p id="hd-mp"></p>
          <div class="hd-foot"><button class="hd-btn" id="hd-no">No, keep it</button><button class="hd-btn red" id="hd-yes">Yes, delete</button></div></div></div>`;
        this.list(); this.editor(); this.cust(); this.bind();
    }
    rows() {
        const base = this.s.tab === "help" ? this.s.data.faqs : this.s.data.legal;
        // A new one being written (id 0) shows in the form and the phone until Save.
        return this.s.sel === 0 && this.s.blank ? [...base, this.s.blank] : base;
    }
    async rwSave(what, values) {
        try {
            this.s.rw = await this.orm.call("mart369.config", "mart369_returns_desk_save", [what, values]);
            return true;
        } catch (err) {
            this.toast(err?.data?.message || err?.message || "That could not be saved.", "danger");
            return false;
        }
    }
    rwRules() {
        const el = this.$("hd-list");
        const chip = (on, attr, label) => `<button class="hd-btn" ${attr} style="min-height:38px;padding:0 12px;font-size:13.5px;${on ? "background:#e8f2fb;border-color:var(--hd-blue);color:#0a5a85" : ""}">${label}</button>`;
        const sw = (on, attr, label) => `<button class="hd-sw" role="switch" aria-checked="${on}" ${attr} aria-label="${label}"></button>`;
        const row = (label, inner, note = "") => `<div style="padding:10px 0;border-top:1px solid var(--hd-line)"><b style="display:block;font-size:14px;margin-bottom:6px">${label}</b>${inner}${note ? `<small style="display:block;color:var(--hd-mute);font-size:12.5px;margin-top:4px">${note}</small>` : ""}</div>`;
        const tags = (list, attr) => `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:6px">${list.map((x, i) => `<span style="display:inline-flex;gap:6px;align-items:center;padding:5px 10px;border-radius:999px;background:var(--hd-soft);font-size:13px">${esc(x)}<button class="hd-link" style="padding:0" ${attr}="${i}" aria-label="Remove">✕</button></span>`).join("")}</div>`;
        if (this.s.tab === "ret") {
            const r = this.s.rw.returns;
            el.innerHTML = `<h2>Returns</h2>
            <div style="display:flex;gap:12px;align-items:center;padding:12px;border-radius:12px;background:var(--hd-soft);margin-bottom:10px"><div style="flex:1"><b>Customers can return items</b><small style="display:block;color:var(--hd-mute);font-size:12.5px">${r.on ? 'On: customers see "Return or replace" on delivered orders.' : "Off: no return button or return words anywhere in the shop."}</small></div>${sw(r.on, 'data-rw="on"', "Returns on or off")}</div>
            ${r.on ? row("How many days after delivery?", `<div style="display:flex;flex-wrap:wrap;gap:6px">${[3, 7, 10, 15, 30].map((d) => chip(r.days === d, `data-rdays="${d}"`, d + " days")).join("")}</div>`, "A product can have its own days: open the product › Returns & warranty.")
              + row("What can customers ask for?", `<div style="display:flex;gap:6px;flex-wrap:wrap">${chip(r.refund, 'data-rk="refund"', "💰 Money back")}${chip(r.replace, 'data-rk="replace"', "🔄 Same item again")}</div>`, "At least one must stay on.")
              + row("Pickup from the customer", `<div style="display:flex;gap:6px;flex-wrap:wrap">${chip(!r.pickupFee, 'data-rfee="0"', "Free pickup")}${chip(!!r.pickupFee, 'data-rfee="49"', "Customer pays " + (r.pickupFee || 49))}</div>`)
              + row("Customer must add a photo", sw(r.photo, 'data-rsw="photo"', "Photo needed"), "Helps you check damage before pickup.")
              + row("Only one return per order", sw(r.once, 'data-rsw="once"', "One return per order"))
              + row("Reasons the customer can pick", tags(r.reasons, "data-rmr") + `<div style="display:flex;gap:6px"><input class="hd-in" id="hd-newr" placeholder="e.g. Changed my mind"><button class="hd-btn" id="hd-addr">Add</button></div>`)
              + row("Things that can't be returned", tags(r.never, "data-rmn") + `<div style="display:flex;gap:6px"><input class="hd-in" id="hd-newn" placeholder="e.g. Ink cartridges"><button class="hd-btn" id="hd-addn">Add</button></div>`, "Shown on the Return policy. To stop one product being returned: open it › Returns & warranty › Can't be returned.")
              : `<p style="font-size:13px;color:var(--hd-mute);background:var(--hd-soft);border-radius:10px;padding:10px 12px">Returns are switched off. Turn the switch on to set the days, choices and reasons.</p>`}`;
        } else {
            const w = this.s.rw.warranty;
            el.innerHTML = `<h2>Warranty</h2>
            <div style="display:flex;gap:12px;align-items:center;padding:12px;border-radius:12px;background:var(--hd-soft);margin-bottom:10px"><div style="flex:1"><b>Show warranty in the shop</b><small style="display:block;color:var(--hd-mute);font-size:12.5px">${w.on ? "On: products and orders show their warranty." : "Off: no warranty lines or buttons anywhere."}</small></div>${sw(w.on, 'data-ww="on"', "Warranty on or off")}</div>
            ${w.on ? row("Usual warranty", `<div style="display:flex;flex-wrap:wrap;gap:6px">${[[0, "No warranty"], [6, "6 months"], [12, "1 year"], [24, "2 years"], [36, "3 years"]].map(([m, l]) => chip(w.months === m, `data-wm="${m}"`, l)).join("")}</div>`, "A product can have its own: open the product › Returns & warranty.")
              + row("Who gives the warranty?", `<div style="display:flex;gap:6px;flex-wrap:wrap">${chip(w.by === "brand", 'data-wby="brand"', "🏷️ The brand")}${chip(w.by === "shop", 'data-wby="shop"', "🏪 Our shop")}</div>`)
              + row('"Claim warranty" button on orders', sw(w.claim, 'data-wsw="claim"', "Claim button"), "Brand warranty: shows the brand's service number. Shop warranty: opens a chat with you.")
              + row("Brand service numbers", `${(this.wbrands || (this.wbrands = w.brands.map((b) => [...b]))).map((b, i) => `<div style="display:flex;gap:6px;margin-bottom:6px"><input class="hd-in" data-wbn="${i}" value="${esc(b[0])}" placeholder="Brand"><input class="hd-in" data-wbp="${i}" value="${esc(b[1])}" placeholder="Phone"><button class="hd-btn" data-wbrm="${i}" aria-label="Remove">✕</button></div>`).join("")}<div class="hd-foot"><button class="hd-btn" id="hd-wbadd">+ Add a brand</button><button class="hd-btn blue" id="hd-wbsave">Save numbers</button></div>`)
              : `<p style="font-size:13px;color:var(--hd-mute);background:var(--hd-soft);border-radius:10px;padding:10px 12px">Warranty is switched off. Turn the switch on to set the usual warranty and how customers claim it.</p>`}`;
        }
    }
    rwEditor() {
        const ret = this.s.tab === "ret", on = ret ? this.s.rw.returns.on : this.s.rw.warranty.on;
        const page = this.s.data.legal.find((p) => p.slug === (ret ? "return-policy" : "warranty-policy"));
        this.$("hd-ed").innerHTML = `<h2>${ret ? "Return policy page" : "Warranty policy page"}</h2>
        <div class="hd-box"><b>How it works:</b>Every change on the left is saved at once. The policy page is written like the other rules pages, with the same buttons.${on ? "" : "<br><b>It is hidden from customers while the switch is off.</b>"}</div>
        ${page ? `<button class="hd-btn blue" data-openpage="${page.id}">✏️ Write the ${ret ? "Return" : "Warranty"} policy page</button>` : "<p>The page is made when the module is upgraded.</p>"}`;
    }
    rwPhone() {
        const r = this.s.rw.returns, w = this.s.rw.warranty;
        const what = r.refund && r.replace ? "return or replacement" : r.refund ? "return" : "replacement";
        const wl = w.on && w.months ? `${w.months % 12 === 0 ? w.months / 12 + " year" + (w.months > 12 ? "s" : "") : w.months + " months"} ${w.by === "brand" ? "brand" : "shop"} warranty` : "";
        const until = new Date(); until.setMonth(until.getMonth() + (w.months || 0));
        this.$("hd-cust").innerHTML = `<div class="hd-ph">Product page</div><div style="background:#fff;border-radius:12px;padding:12px;margin-bottom:10px"><b>Logitech K380 keyboard</b>
          ${r.on ? `<div style="padding:8px 0;border-top:1px solid #eef1f4;margin-top:8px">↩️ <b>${r.days}-day ${what}</b><br><small style="color:#6a7686">${r.pickupFee ? "Pickup " + r.pickupFee : "Free pickup"}</small></div>` : ""}
          ${wl ? `<div style="padding:8px 0;border-top:1px solid #eef1f4">🛡️ <b>${esc(wl)}</b></div>` : ""}
          ${!r.on && !wl ? `<div style="font-size:12px;color:#6a7686;text-align:center;padding:8px;border:1px dashed #c9d3dd;border-radius:10px;margin-top:8px">No return or warranty lines - switched off</div>` : ""}</div>
          <div class="hd-ph">Order page (delivered)</div><div style="background:#fff;border-radius:12px;padding:12px">Logitech K380 × 1${wl ? `<br><small style="color:#6a7686">🛡️ Warranty until ${until.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })}</small>` : ""}
          ${r.on ? `<div style="text-align:center;border:1px solid #0a6e9e;color:#0a6e9e;border-radius:10px;padding:9px;font-weight:700;margin-top:8px">↩️ Return or replace · ${r.days} days left</div>` : ""}
          ${w.on && w.claim && wl ? `<div style="text-align:center;border:1px solid #0a6e9e;color:#0a6e9e;border-radius:10px;padding:9px;font-weight:700;margin-top:8px">🛡️ Claim warranty</div>` : ""}</div>`;
    }
    list() {
        if (this.s.tab === "ret" || this.s.tab === "war") { this.rwRules(); return; }
        const el = this.$("hd-list");
        if (this.s.tab === "about") {
            el.innerHTML = `<h2>About us</h2><p style="font-size:14px;color:var(--hd-mute)">About us has three parts:<br>1. <b>One short line</b> at the top<br>2. <b>Number boxes</b> (up to 4)<br>3. <b>A few lines about your shop</b><br><br>Best size:<br>• Short line: 5 to 8 words<br>• About your shop: 60 to 100 words, in 3 or 4 small parts</p>`;
            return;
        }
        const rows = this.rows();
        const tn = this.s.data.trash.filter((t) => t.kind === this.s.tab).length;
        el.innerHTML = `<h2>${this.s.tab === "help" ? "Your questions (▲▼ to move)" : "Your rules pages (▲▼ to move)"}</h2>
        ${rows.map((r, i) => `<div class="hd-item ${r.on ? "" : "off"} ${this.s.sel === r.id ? "sel" : ""}" data-id="${r.id}" tabindex="0"><span class="hd-mv"><button data-up="${i}" aria-label="Move up">▲</button><button data-dn="${i}" aria-label="Move down">▼</button></span><b>${esc(this.s.tab === "help" ? r.q : r.t)}</b><button class="hd-sw" role="switch" aria-checked="${r.on}" data-sw="${r.id}" aria-label="Show to customers"></button></div>`).join("") || "<p style='color:var(--hd-mute);font-size:14px'>Nothing here yet.</p>"}
        <button class="hd-btn blue" id="hd-add" style="width:100%">${this.s.tab === "help" ? "+ Add a question" : "+ Add a rules page"}</button>
        <div style="display:flex;justify-content:space-between;margin-top:6px"><button class="hd-link" id="hd-otrash">🗑️ Trash (${tn})</button>${rows.length ? '<button class="hd-link" id="hd-delall" style="color:var(--hd-red)">Delete all</button>' : ""}</div>`;
    }
    count(n, max, label, unit) {
        const bad = n > max;
        return `<div class="hd-count ${bad ? "bad" : ""}"><span>${bad ? `Too long – remove ${n - max} ${unit}` : label}</span><span>${n} of ${max} ${unit}</span></div><div class="hd-bar"><i style="width:${Math.min(100, (n / max) * 100)}%;background:${bad ? "var(--hd-red)" : "var(--hd-green)"}"></i></div>`;
    }
    words(n, lo, hi, max, label) {
        const bad = n > max, ok = n >= lo && n <= hi;
        return `<div class="hd-count ${bad ? "bad" : ""}"><span>${bad ? `Too long – remove ${n - max} words` : ok ? `${label}: good length ✓` : n < lo ? `${label}: a little short (aim ${lo}–${hi} words)` : `${label}: a bit long (aim ${lo}–${hi} words)`}</span><span>${n} words</span></div><div class="hd-bar"><i style="width:${Math.min(100, (n / max) * 100)}%;background:${bad ? "var(--hd-red)" : ok ? "var(--hd-green)" : "#e0a800"}"></i></div>`;
    }
    editor() {
        if (this.s.tab === "ret" || this.s.tab === "war") { this.rwEditor(); return; }
        const el = this.$("hd-ed"), d = this.s.data;
        if (this.s.trash && this.s.tab !== "about") {
            const tt = d.trash.filter((t) => t.kind === this.s.tab);
            el.innerHTML = `<h2>🗑️ Trash</h2><div class="hd-box">Deleted things stay here for <b>${d.trashDays} days</b>. Tap <b>Put back</b> to bring one back. After ${d.trashDays} days they are gone for good.</div>
            ${tt.map((t) => `<div class="hd-trow"><span>${esc(t.title)}<small>Deleted on ${fmtDate(t.at)} · gone for good in ${daysLeft(t.at, d.trashDays)} days</small></span><button class="hd-btn" data-back="${t.id}">↩ Put back</button></div>`).join("") || "<p style='color:var(--hd-mute);text-align:center;padding:20px 0'>The Trash is empty.</p>"}
            <div class="hd-foot" style="margin-top:10px"><button class="hd-btn" id="hd-ctrash">‹ Back</button>${tt.length ? '<button class="hd-btn ghost" id="hd-etrash" style="margin-left:auto">Empty the Trash now</button>' : ""}</div>`;
            return;
        }
        if (this.s.tab === "about") {
            const a = d.about || { s: "", t: "", boxes: [] };
            this.boxes = (a.boxes || []).map((b) => [...b]);
            el.innerHTML = `<h2>Change About us</h2>
            <div class="hd-box"><b>How to:</b>1. Write one short line. 2. Fill the number boxes. 3. Write a few lines about your shop - press Enter to start a new part. 4. Tap <b>Save</b>.<br>Not sure what to write? Tap <b>✨ Fill it for me</b>. Write <b>{shop name}</b> and the shop puts its own name there.</div>
            <label class="hd-l">Short line at the top<input class="hd-in" id="hd-as" value="${esc(a.s)}"></label><div id="hd-asc">${this.words(wcount(a.s), 5, 8, 10, "Short line")}</div>
            <div style="font-size:13px;font-weight:600;color:var(--hd-mute);margin:4px 0 6px">Number boxes (up to 4) – like "5,000+ | products"</div><div id="hd-bx"></div>
            <label class="hd-l">About your shop<textarea class="hd-in" id="hd-at" rows="9">${esc(a.t)}</textarea></label><div id="hd-atc">${this.words(wcount(a.t), 60, 100, 150, "About your shop")}</div>
            <div class="hd-foot" style="margin-bottom:10px"><button class="hd-btn" id="hd-rec">✨ Fill it for me</button><button class="hd-btn" id="hd-rec1">✨ Fill it for me (one delivery only)</button></div>
            <div id="hd-fx"></div>
            <div class="hd-foot"><button class="hd-btn blue" id="hd-save">Save</button><button class="hd-btn" id="hd-cancel">Cancel</button><span class="hd-ok" id="hd-ok"></span></div>`;
            this.drawBoxes();
            return;
        }
        const r = this.rows().find((x) => x.id === this.s.sel);
        if (!r) {
            el.innerHTML = `<h2>Change</h2><p style="color:var(--hd-mute);text-align:center;padding:30px 0">👈 Tap ${this.s.tab === "help" ? "a question" : "a rules page"} on the left to change it, or tap <b>+ Add</b>.</p>`;
            return;
        }
        if (this.s.tab === "help") {
            el.innerHTML = `<h2>${r.id ? "Change this question" : "New question"}</h2>
            <div style="display:flex;gap:8px;align-items:center;font-size:13px;color:var(--hd-mute);margin-bottom:12px;flex-wrap:wrap">Answers can be up to <select class="hd-in" id="hd-lim" style="width:auto">${[100, 200, 300, 500, 800].map((n) => `<option ${n === d.limit ? "selected" : ""}>${n}</option>`).join("")}</select> letters long</div>
            <div class="hd-box"><b>How to:</b>1. Type the question. 2. Type the answer. 3. Tap <b>Save</b>. Don't worry about capital letters, "?" or full stops - they are fixed for you.</div>
            <label class="hd-l">Question<input class="hd-in" id="hd-q" value="${esc(r.q)}"></label><div id="hd-qc">${this.count(r.q.length, 120, "Question", "letters")}</div>
            <label class="hd-l">Answer<textarea class="hd-in" id="hd-a" rows="6">${esc(r.a)}</textarea></label><div id="hd-ac">${this.count(r.a.length, d.limit, "Answer", "letters")}</div>
            <div id="hd-fx"></div>
            <div class="hd-foot"><button class="hd-btn blue" id="hd-save">Save</button><button class="hd-btn" id="hd-cancel">Cancel</button>${r.id ? '<button class="hd-btn ghost" id="hd-del" style="margin-left:auto">🗑️ Delete</button>' : ""}<span class="hd-ok" id="hd-ok"></span></div>`;
        } else {
            el.innerHTML = `<h2>${r.id ? "Change this rules page" : "New rules page"}</h2>
            <label class="hd-l">Page name<input class="hd-in" id="hd-t" value="${esc(r.t)}"></label>
            <label class="hd-l">Small line under the name<input class="hd-in" id="hd-s" value="${esc(r.s)}"></label>
            <div class="hd-box"><b>How to write:</b>1. Type your words in the white box. 2. To make a heading or points: select the words, then tap a button. Changed your mind? Select them and tap <b>🧽 Plain again</b>. 3. Tap <b>Save</b>.</div>
            <div style="font-size:13px;font-weight:600;color:var(--hd-mute);margin-bottom:4px">What the page says</div>
            <div class="hd-tool" role="toolbar" aria-label="Change how words look">
              <button data-c="formatBlock" data-v="H2">🔠 Big heading</button><button data-c="formatBlock" data-v="H3">🔡 Small heading</button><button data-c="formatBlock" data-v="P">📝 Normal text</button>
              <button data-c="bold"><b>B</b> Dark</button><button data-c="italic"><i>I</i> Slanted</button><button data-c="underline"><u>U</u> Line under</button>
              <button data-c="insertUnorderedList">• Points</button><button data-c="insertOrderedList">1. Numbered</button>
              <button data-c="undo">↶ Undo</button><button data-c="redo">↷ Redo</button><button data-c="plain">🧽 Plain again</button></div>
            <div class="hd-doc" id="hd-doc" contenteditable="true">${r.h || "<p></p>"}</div><div class="hd-words" id="hd-wc"></div>
            <div class="hd-foot"><button class="hd-btn blue" id="hd-save">Save</button><button class="hd-btn" id="hd-cancel">Cancel</button>${r.id ? '<button class="hd-btn ghost" id="hd-del" style="margin-left:auto">🗑️ Delete this page</button>' : ""}<span class="hd-ok" id="hd-ok"></span></div>`;
            this.wc();
        }
    }
    drawBoxes() {
        const el = this.$("hd-bx");
        if (!el) { return; }
        el.innerHTML = this.boxes.map((b, i) => `<div style="display:grid;grid-template-columns:110px 1fr auto;gap:8px;margin-bottom:6px"><input class="hd-in" data-bn="${i}" value="${esc(b[0])}" placeholder="2–5" aria-label="Number"><input class="hd-in" data-bw="${i}" value="${esc(b[1])}" placeholder="day delivery" aria-label="Words"><button class="hd-btn" data-brm="${i}" aria-label="Remove box">✕</button></div>`).join("")
            + (this.boxes.length < 4 ? '<button class="hd-link" id="hd-badd">+ Add a number box</button>' : "")
            + '<p style="font-size:12px;color:var(--hd-mute);margin:2px 0 12px">No boxes = this row is not shown. Shop without Quick and Express? Use boxes like "2–5 | day delivery".</p>';
    }
    wc() { const d = this.$("hd-doc"); if (d) { this.$("hd-wc").textContent = wcount(d.innerText) + " words"; } }
    val(id) { const el = this.$(id); return el ? (id === "hd-doc" ? el.innerHTML : el.value) : null; }
    cust() {
        if (this.s.tab === "ret" || this.s.tab === "war") { this.rwPhone(); return; }
        const d = this.s.data, el = this.$("hd-cust");
        const editing = this.val("hd-q") !== null || this.val("hd-t") !== null || this.val("hd-as") !== null;
        const tag = editing ? '<div class="hd-tag">✏️ Changing now – not saved yet</div>' : "";
        if (this.s.tab === "about") {
            const s = this.val("hd-as") ?? d.about?.s ?? "", t = (this.val("hd-at") ?? d.about?.t ?? "").replace(/\{shop name\}/g, "369 Mart");
            const boxes = (this.boxes || []).filter((b) => b[0] || b[1]);
            el.innerHTML = `${tag}<div class="hd-ph">About us</div><div style="background:#fff;border-radius:12px;overflow:hidden"><div style="background:linear-gradient(120deg,#0a6e9e,#2f97c6);color:#fff;padding:18px;text-align:center"><div style="font-weight:800;font-size:22px">369 Mart</div><div style="font-size:13px;opacity:.95;margin-top:4px">${esc(s.replace(/\{shop name\}/g, "369 Mart"))}</div></div>${boxes.length ? `<div style="display:flex;justify-content:space-around;gap:6px;padding:12px;border-bottom:1px solid #e9eef2;font-size:12px;text-align:center">${boxes.map((b) => `<span><b style="display:block;font-size:16px">${esc(b[0])}</b>${esc(b[1])}</span>`).join("")}</div>` : ""}<p style="margin:0;padding:14px;font-size:13.5px;line-height:1.6;color:#3e4d58;white-space:pre-line">${esc(t)}</p></div>`;
            return;
        }
        if (this.s.tab === "help") {
            const faqs = d.faqs.map((f) => (f.id === this.s.sel && this.val("hd-q") !== null ? { ...f, q: this.val("hd-q") || f.q, a: this.val("hd-a") ?? f.a } : f));
            if (this.s.sel === 0 && this.val("hd-q") !== null) { faqs.push({ id: 0, on: true, q: this.val("hd-q"), a: this.val("hd-a") }); }
            el.innerHTML = `${tag}<div class="hd-ph">Help</div><div style="background:#fff;border-radius:999px;padding:8px 12px;color:#8a99a8;font-size:13px;margin-bottom:10px">🔍 Search help topics</div><div class="hd-acc">${faqs.filter((f) => f.on).map((f, i) => `<details ${(this.s.sel !== null ? f.id === this.s.sel : i === 0) ? "open" : ""}><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`).join("") || "<p style='padding:14px'>No questions shown.</p>"}</div>`;
            return;
        }
        const legal = d.legal.map((r) => (r.id === this.s.sel && this.val("hd-t") !== null ? { ...r, t: this.val("hd-t") || r.t, s: this.val("hd-s") ?? r.s, h: this.val("hd-doc") ?? r.h } : r));
        if (this.s.sel === 0 && this.val("hd-t") !== null) { legal.push({ id: 0, on: true, t: this.val("hd-t"), s: this.val("hd-s"), h: this.val("hd-doc"), u: "" }); }
        const open = this.s.view !== null ? legal.find((r) => r.id === this.s.view) : null;
        if (open) {
            el.innerHTML = `${tag}<button class="hd-link" id="hd-bk">‹ Back to all rules</button><div class="hd-page"><h1>${esc(open.t)}</h1><div style="color:#6a7686;font-size:12px;margin-bottom:10px">${open.u ? "Last updated " + esc(open.u) : "Not saved yet"}</div>${open.h || ""}</div>`;
        } else {
            el.innerHTML = `${tag}<div class="hd-ph">Legal information</div><div class="hd-lg">${legal.filter((r) => r.on).map((r) => `<a data-view="${r.id}" style="${r.id === this.s.sel ? "background:#eef6fb" : ""}"><span style="font-size:18px">⚖️</span><span><b>${esc(r.t)}</b><small>${esc(r.s)}</small></span></a>`).join("")}</div><p style="font-size:12px;color:#6a7686;text-align:center">Tap a page to open it</p>`;
        }
    }
    ask(title, text, yes, fn) {
        this.$("hd-mt").textContent = title; this.$("hd-mp").textContent = text; this.$("hd-yes").textContent = yes;
        this.s.onYes = fn; this.$("hd-modal").hidden = false; this.$("hd-no").focus();
    }
    closeAsk() { this.$("hd-modal").hidden = true; this.s.onYes = null; }

    // ------------------------------------------------------------- events
    bind() {
        const root = this.root.el;
        root.onclick = (e) => this.click(e);
        root.oninput = (e) => {
            const id = e.target.id;
            if (id === "hd-q") { this.$("hd-qc").innerHTML = this.count(e.target.value.length, 120, "Question", "letters"); }
            if (id === "hd-a") { this.$("hd-ac").innerHTML = this.count(e.target.value.length, this.s.data.limit, "Answer", "letters"); }
            if (id === "hd-as") { this.$("hd-asc").innerHTML = this.words(wcount(e.target.value), 5, 8, 10, "Short line"); }
            if (id === "hd-at") { this.$("hd-atc").innerHTML = this.words(wcount(e.target.value), 60, 100, 150, "About your shop"); }
            if (e.target.dataset.wbn !== undefined) { this.wbrands[+e.target.dataset.wbn][0] = e.target.value; return; }
            if (e.target.dataset.wbp !== undefined) { this.wbrands[+e.target.dataset.wbp][1] = e.target.value; return; }
            if (e.target.dataset.bn !== undefined) { this.boxes[+e.target.dataset.bn][0] = e.target.value; }
            if (e.target.dataset.bw !== undefined) { this.boxes[+e.target.dataset.bw][1] = e.target.value; }
            if (id === "hd-doc") { this.wc(); }
            this.cust();
        };
        root.onchange = async (e) => {
            if (e.target.id === "hd-lim") {
                const keep = [this.val("hd-q"), this.val("hd-a")];
                if (await this.call("mart369_desk_set_limit", [+e.target.value])) {
                    this.editor(); this.$("hd-q").value = keep[0]; this.$("hd-a").value = keep[1];
                    this.$("hd-ac").innerHTML = this.count(keep[1].length, this.s.data.limit, "Answer", "letters");
                }
            }
        };
        root.onmousedown = (e) => { if (e.target.closest(".hd-tool button")) { e.preventDefault(); } };
        root.onkeydown = (e) => {
            if (e.key === "Escape" && !this.$("hd-modal").hidden) { this.closeAsk(); }
            if (e.key === "Enter" && e.target.classList?.contains("hd-item")) { this.pick(+e.target.dataset.id); }
        };
    }
    pick(id) { this.s.trash = false; this.s.sel = id; this.s.view = this.s.tab === "legal" ? id : null; this.list(); this.editor(); this.cust(); }
    async click(e) {
        const t = e.target, d = this.s.data, kind = this.s.tab;
        if (t.id === "hd-modal") { this.closeAsk(); return; }
        if (t.id === "hd-no") { this.closeAsk(); return; }
        if (t.id === "hd-yes") { const f = this.s.onYes; this.closeAsk(); if (f) { await f(); } return; }
        const tab = t.closest("[data-tab]");
        if (tab) { Object.assign(this.s, { tab: tab.dataset.tab, sel: null, view: null, trash: false }); this.draw(); return; }
        const tb = t.closest(".hd-tool button");
        if (tb) {
            const c = tb.dataset.c;
            if (c === "plain") {
                if (document.queryCommandState("insertUnorderedList")) { document.execCommand("insertUnorderedList"); }
                if (document.queryCommandState("insertOrderedList")) { document.execCommand("insertOrderedList"); }
                document.execCommand("formatBlock", false, "P");
                document.execCommand("removeFormat");
                ["bold", "italic", "underline"].forEach((k) => { if (document.queryCommandState(k)) { document.execCommand(k); } });
            } else { document.execCommand(c, false, tb.dataset.v || null); }
            this.wc(); this.cust(); return;
        }
        // ---- list
        if (t.dataset.up !== undefined || t.dataset.dn !== undefined) {
            const rows = [...this.rows()], i = +(t.dataset.up ?? t.dataset.dn), j = t.dataset.up !== undefined ? i - 1 : i + 1;
            if (j < 0 || j >= rows.length) { return; }
            [rows[i], rows[j]] = [rows[j], rows[i]];
            if (await this.call("mart369_desk_order", [kind, rows.filter((r) => r.id).map((r) => r.id)])) { this.list(); this.cust(); }
            return;
        }
        if (t.dataset.sw) {
            const r = this.rows().find((x) => x.id == t.dataset.sw);
            if (await this.call("mart369_desk_show", [kind, r.id, !r.on])) { this.toast(r.on ? "Hidden from customers" : "Shown to customers"); this.list(); this.cust(); }
            return;
        }
        const item = t.closest(".hd-item");
        if (item) { this.pick(+item.dataset.id); return; }
        if (t.id === "hd-add") {
            const blank = kind === "help" ? { id: 0, on: true, q: "", a: "" } : { id: 0, on: true, t: "", s: "", h: "<h2>Heading</h2><p>Write here.</p>", u: "" };
            this.s.blank = blank; this.pick(0); return;
        }
        if (t.id === "hd-otrash") { this.s.trash = true; this.s.sel = null; this.editor(); return; }
        if (t.id === "hd-delall") {
            const rows = this.rows();
            this.ask(kind === "help" ? "Delete all questions?" : "Delete all rules pages?", `All ${rows.length} go to the Trash. You can put them back within 30 days.`, "Yes, delete all", async () => {
                if (await this.call("mart369_desk_delete", [kind, rows.map((r) => r.id)])) { this.s.sel = null; this.s.view = null; this.draw(); this.toast("All moved to the Trash"); }
            });
            return;
        }
        // ---- trash
        if (t.dataset.back) { if (await this.call("mart369_desk_restore", [kind, +t.dataset.back])) { this.list(); this.editor(); this.cust(); this.toast("Put back ✓"); } return; }
        if (t.id === "hd-ctrash") { this.s.trash = false; this.editor(); return; }
        if (t.id === "hd-etrash") {
            this.ask("Empty the Trash?", "Everything in the Trash will be gone for good. This cannot be undone.", "Yes, empty it", async () => {
                if (await this.call("mart369_desk_empty", [kind])) { this.list(); this.editor(); this.toast("Trash emptied"); }
            });
            return;
        }
        // ---- preview
        const v = t.closest("[data-view]");
        if (v) { this.s.view = +v.dataset.view; this.cust(); return; }
        if (t.id === "hd-bk") { this.s.view = null; this.cust(); return; }
        // ---- returns / warranty: every change saves at once
        if (kind === "ret" || kind === "war") {
            const r = this.s.rw.returns, w = this.s.rw.warranty;
            const redraw = () => { this.rwRules(); this.rwEditor(); this.rwPhone(); };
            const save = async (what, values, msg) => { if (await this.rwSave(what, values)) { redraw(); if (msg) { this.toast(msg); } } };
            const op = t.closest("[data-openpage]");
            if (op) { Object.assign(this.s, { tab: "legal", trash: false }); this.draw(); this.pick(+op.dataset.openpage); return; }
            if (t.dataset.rw === "on") { await save("returns", { on: !r.on }, r.on ? "Returns switched off - hidden everywhere" : "Returns switched on"); return; }
            if (t.dataset.rdays) { await save("returns", { days: +t.dataset.rdays }); return; }
            if (t.dataset.rk) { await save("returns", { [t.dataset.rk]: !r[t.dataset.rk] }); return; }
            if (t.dataset.rfee !== undefined) { await save("returns", { pickupFee: +t.dataset.rfee }); return; }
            if (t.dataset.rsw) { await save("returns", { [t.dataset.rsw]: !r[t.dataset.rsw] }); return; }
            if (t.id === "hd-addr") { const v = this.$("hd-newr").value.trim(); if (v) { await save("returns", { reasons: [...r.reasons, v] }); } return; }
            if (t.id === "hd-addn") { const v = this.$("hd-newn").value.trim(); if (v) { await save("returns", { never: [...r.never, v] }); } return; }
            if (t.dataset.rmr !== undefined) { const i = +t.dataset.rmr; this.ask("Remove this reason?", `"${r.reasons[i]}" will no longer be offered.`, "Yes, remove", () => save("returns", { reasons: r.reasons.filter((_, j) => j !== i) })); return; }
            if (t.dataset.rmn !== undefined) { const i = +t.dataset.rmn; await save("returns", { never: r.never.filter((_, j) => j !== i) }); return; }
            if (t.dataset.ww === "on") { await save("warranty", { on: !w.on }, w.on ? "Warranty switched off - hidden everywhere" : "Warranty switched on"); return; }
            if (t.dataset.wm !== undefined) { await save("warranty", { months: +t.dataset.wm }); return; }
            if (t.dataset.wby) { await save("warranty", { by: t.dataset.wby }); return; }
            if (t.dataset.wsw) { await save("warranty", { claim: !w.claim }); return; }
            if (t.id === "hd-wbadd") { this.wbrands.push(["", ""]); this.rwRules(); return; }
            if (t.dataset.wbrm !== undefined) { const i = +t.dataset.wbrm; this.ask("Remove this brand?", `${this.wbrands[i][0] || "This brand"} and its number will be removed.`, "Yes, remove", async () => { this.wbrands.splice(i, 1); await save("warranty", { brands: this.wbrands }, "Removed"); }); return; }
            if (t.id === "hd-wbsave") { await save("warranty", { brands: this.wbrands.filter((b) => b[0].trim()) }, "Numbers saved"); this.wbrands = null; this.rwRules(); return; }
            return;
        }
        // ---- about
        if (kind === "about") {
            if (t.id === "hd-badd") { this.boxes.push(["", ""]); this.drawBoxes(); this.cust(); return; }
            if (t.dataset.brm !== undefined) { this.boxes.splice(+t.dataset.brm, 1); this.drawBoxes(); this.cust(); return; }
            if (t.id === "hd-rec" || t.id === "hd-rec1") {
                this.$("hd-as").value = REC_SUM;
                this.$("hd-at").value = t.id === "hd-rec" ? REC_TXT : REC_TXT.replace("Quick items reach you in minutes. Everything else comes through Express in 2–5 days.", REC_ONE);
                if (!this.boxes.length) { this.boxes = [["2–5", "day delivery"], ["100%", "genuine products"], ["7 days", "help on WhatsApp"]]; this.drawBoxes(); }
                this.$("hd-asc").innerHTML = this.words(wcount(REC_SUM), 5, 8, 10, "Short line");
                this.$("hd-atc").innerHTML = this.words(wcount(this.$("hd-at").value), 60, 100, 150, "About your shop");
                this.cust(); this.toast("Filled in for you – change anything, then tap Save"); return;
            }
            if (t.id === "hd-save") {
                const fx = new Set();
                const s = tidy(this.$("hd-as").value, fx).replace(/[.]$/, ""), tx = fixA(this.$("hd-at").value, fx);
                if (wcount(s) > 10 || wcount(tx) > 150) { this.toast("Too long - shorten it, then Save", "warning"); return; }
                if (await this.call("mart369_desk_save_about", [{ s, t: tx, boxes: this.boxes.filter((b) => b[0] || b[1]) }])) {
                    this.editor(); this.cust(); this.showFixes(fx); this.$("hd-ok").textContent = "Saved ✓"; this.toast("Saved");
                }
                return;
            }
            if (t.id === "hd-cancel") { this.editor(); this.cust(); return; }
            return;
        }
        // ---- help / legal form
        const r = this.s.sel === 0 ? { id: 0 } : this.rows().find((x) => x.id === this.s.sel);
        if (!r) { return; }
        if (t.id === "hd-save") {
            const fx = new Set();
            if (kind === "help") {
                const q = fixQ(this.$("hd-q").value, fx), a = fixA(this.$("hd-a").value, fx);
                if (!q) { this.toast("Write the question first", "warning"); return; }
                if (q.length > 120 || a.length > d.limit) { this.toast("Too long - shorten it, then Save", "warning"); return; }
                const before = d.faqs.map((f) => f.id);
                if (await this.call("mart369_desk_save_faq", [{ id: r.id || false, q, a }])) {
                    this.s.sel = r.id || (this.s.data.faqs.find((f) => !before.includes(f.id)) || {}).id || null;
                    this.list(); this.editor(); this.cust(); this.showFixes(fx); this.$("hd-ok") && (this.$("hd-ok").textContent = "Saved ✓"); this.toast("Saved");
                }
            } else {
                const tt = tidy(this.$("hd-t").value, fx), ss = tidy(this.$("hd-s").value, fx), h = this.$("hd-doc").innerHTML;
                if (!tt) { this.toast("Give the page a name", "warning"); return; }
                const before = d.legal.map((p) => p.id);
                if (await this.call("mart369_desk_save_page", [{ id: r.id || false, t: tt, s: ss, h }])) {
                    this.s.sel = r.id || (this.s.data.legal.find((p) => !before.includes(p.id)) || {}).id || null;
                    this.s.view = this.s.sel;
                    this.list(); this.editor(); this.cust(); this.$("hd-ok") && (this.$("hd-ok").textContent = 'Saved ✓ - "Last updated" is today'); this.toast("Saved");
                }
            }
            return;
        }
        if (t.id === "hd-cancel") { if (!r.id) { this.s.sel = null; this.s.view = null; } this.editor(); this.cust(); return; }
        if (t.id === "hd-del") {
            this.ask(kind === "help" ? "Delete this question?" : "Delete this rules page?", "It goes to the Trash. You can put it back within 30 days.", "Yes, delete", async () => {
                if (await this.call("mart369_desk_delete", [kind, [r.id]])) { this.s.sel = null; this.s.view = null; this.list(); this.editor(); this.cust(); this.toast("Moved to the Trash – kept for 30 days"); }
            });
        }
    }
    showFixes(fx) {
        const el = this.$("hd-fx");
        if (el && fx.size) { el.innerHTML = `<div class="hd-box fix"><b>Fixed for you:</b><ul>${[...fx].map((f) => `<li>${esc(f)}</li>`).join("")}</ul></div>`; }
    }
}

registry.category("actions").add("mart369_pages.help_desk", HelpDesk);
