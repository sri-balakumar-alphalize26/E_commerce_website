"use client";
/* ==========================================================================
   369 Mart admin — Delivery

   Three things decide what a delivery costs, when it can arrive, and whether
   we go there at all. Until now all three were editable only from the Odoo
   backend, so the people who actually run the shop could not touch any of
   them. They are one subject and one screen, three tabs deep:

     Fees          one rule per storefront — the four numbers the basket shows
     Slots         the chips the checkout offers, with their windows and caps
     Service areas which pincodes we reach, and how fast
     Branches      which branches do Quick, and how far each one reaches

   **Quick is decided per item, for the address.** An item is Quick when a
   branch with Quick on is within its reach of the customer's map pin and has
   it in stock; anything else ships Express. An address with no pin follows its
   pincode in Service areas. The shop works this out, not this screen - here
   is only where the branches' pin and reach are set.

   **Hours are stored as numbers, not as text.** 18.5 is half past six in the
   evening. The table prints "6:30 PM" beside the box so nobody has to hold
   that conversion in their head, but what gets typed and what gets sent is the
   number — the same number Odoo constrains to 0–24, so the server can refuse a
   25 without the screen having to invent its own rule about it.

   **A slot's key is not editable after it is made.** It is what the app calls
   the slot in its own state and what an order stores when somebody picks it;
   renaming it would orphan every order that already went out.

   Nothing here deletes. A fee rule, a slot and an area all get switched off
   instead, because an order placed against one still points at it.
   ========================================================================== */
import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { money } from "@/lib/money";
import { useAction, useResource } from "@/lib/useFetch";
import { Confirm, Drawer, Empty, Icon, Pill, Select, Switch, Tabs } from "./AdminUI";
import PinPicker from "@/components/home/PinPicker";

/* The three shopper feeds this screen can change under a customer's feet. A
   staff edit that leaves them cached is an edit nobody sees. */
const SHOPPER_FEEDS = ["/cart/rules", "/slots", "/serviceability", "/home"];

const TABS = [
  ["settings", "Settings"],
  ["fees", "Fees"],
  ["slots", "Slots"],
  ["areas", "Service areas"],
  ["branches", "Branches"],
];

const ON_TONE = {
  on: { label: "On", tone: "green" },
  off: { label: "Off", tone: "grey" },
};

/* The heading, detail, key and order are filled in from these by
   `slotWording` when the drawer opens: Today, 6 - 8 PM, today-18. */
const BLANK_SLOT = {
  mode: "quick", kind: "window", key: "", top: "", sub: "", label: "",
  from_hour: 18, to_hour: 20, day_offset: 0, order_before: 24,
  fee: 0, capacity: 0, sequence: "", active: true,
};

const QUICK_TONE = {
  on: { label: "On", tone: "green" },
  off: { label: "Off", tone: "grey" },
  unready: { label: "Not ready", tone: "amber" },
};

const BLANK_AREA = { pincode: "", name: "", deliver: true, eta: "30 mins", active: true };

/* What an area can promise. Picked, never typed, so every screen says it the
   same way. The Odoo desk (delivery_desk.js) keeps the same list. */
const AREA_PROMISES = ["15 mins", "30 mins", "45 mins", "1 hour", "2 hours", "Same day", "Next day"];

/* Minutes for Quick `km` away: 10 to pack, 5 a km, rounded up to the next 5.
   The same sum as quick_time_text in branch.py. */
function quickTime(km) {
  const mins = Math.ceil((10 + 5 * Math.max(0, Number(km) || 0)) / 5 - 1e-9) * 5;
  if (mins < 60) return `${mins} mins`;
  const rest = mins % 60;
  return `${Math.floor(mins / 60)} hr${rest ? ` ${rest} mins` : ""}`;
}

/* 18.5 -> "6:30 PM". The same arithmetic as `_mart369_clock` on the model,
   for the same reason it exists there: staff type a number, everyone else
   reads a time. Kept deliberately dumb — it never parses, only prints, so the
   two cannot drift over what a valid hour is. */
function clock(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return "";
  const hour = Math.floor(n) % 24;
  const minute = Math.round((n - Math.floor(n)) * 60);
  const suffix = hour < 12 ? "AM" : "PM";
  const shown = hour % 12 || 12;
  return minute ? `${shown}:${String(minute).padStart(2, "0")} ${suffix}` : `${shown} ${suffix}`;
}

/* An empty box means 0, not NaN. Typing over a number goes through "" on the
   way, and a NaN posted to the server comes back as an error about a field the
   operator is in the middle of filling in. */
const num = (v) => (v === "" || v === null || v === undefined ? 0 : Number(v));

const pad2 = (n) => String(n).padStart(2, "0");
const blank = (v) => v === "" || v === null || v === undefined;

/* "6 - 8 PM", or "11 AM - 1 PM" when the two halves of the day differ. */
function span(from, to) {
  const a = clock(from);
  const b = clock(to);
  return a.slice(-2) === b.slice(-2) ? `${a.slice(0, -3)} - ${b}` : `${a} - ${b}`;
}

/* "Thu, 18 Sep" — `_mart369_day_label` on the model. */
function dayLabel(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const weekday = d.toLocaleDateString("en-GB", { weekday: "short" });
  const month = d.toLocaleDateString("en-GB", { month: "short" });
  return `${weekday}, ${d.getDate()} ${month}`;
}

/* What a slot is called, worked out from its kind, day and time: heading,
   detail, key and place in the list. The base key is `_mart369_auto_key` on
   the model, which also adds -2, -3 when it is taken. delivery_desk.js keeps
   the same function — change both together. */
function slotWording(form) {
  const days = Math.max(0, Math.floor(num(form.day_offset)));
  const from = num(form.from_hour);
  const when = days === 0 ? "Today" : days === 1 ? "Tomorrow" : `In ${days} days`;
  if (form.kind === "now") return { top: "Now", sub: "10-20 min", key: "now", sequence: 0 };
  if (form.kind === "days") return { top: when, sub: "", key: `d${days}`, sequence: 1000 + days };
  const hour = Math.floor(from) % 24;
  const minute = Math.round((from - Math.floor(from)) * 60);
  const stem = days === 0 ? "today" : days === 1 ? "tm" : `d${days}`;
  return {
    top: when,
    sub: span(from, num(form.to_hour)),
    key: `${stem}-${pad2(hour)}${minute ? pad2(minute) : ""}`,
    sequence: 1 + days * 100 + Math.round(from * 4),
  };
}

/* The confirmation line the shop writes when that box is left empty —
   `_mart369_serialize` on the model, from what the slot says right now. */
function slotLabelPreview(form) {
  const days = Math.max(0, Math.floor(num(form.day_offset)));
  if (form.kind === "now") return `Arriving in ${form.sub || ""}`.trim();
  if (form.kind === "days") return `Arrives by ${dayLabel(days)}`;
  const window = form.sub || span(num(form.from_hour), num(form.to_hour));
  return days === 0 ? `Today, ${window}` : `${dayLabel(days)}, ${window}`;
}

const WORDING_DRIVERS = ["kind", "day_offset", "from_hour", "to_hour"];

/* A copy of `form` with `field` set and the wording moved along with it: a
   field that is empty or still says what was filled in for it follows;
   anything the operator typed stays. The key follows only on a new slot. */
function withSlotField(form, field, value, isNew) {
  const before = slotWording(form);
  const next = { ...form, [field]: value };
  if (!WORDING_DRIVERS.includes(field)) return next;
  const after = slotWording(next);
  for (const name of ["top", "sub", "sequence"]) {
    if (blank(next[name]) || String(next[name]) === String(before[name])) next[name] = after[name];
  }
  if (isNew && (blank(next.key) || next.key === before.key)) next.key = after.key;
  return next;
}

/* ============================== small pieces ============================= */
/* "10.3673, 77.9803" (or with a space instead of the comma) -> ["10.3673",
   "77.9803"]; anything else -> null, so a single number is typed as usual. */
function splitLatLng(text) {
  const m = String(text || "").match(/^\s*(-?\d+(?:\.\d+)?)\s*(?:,|\s)\s*(-?\d+(?:\.\d+)?)\s*$/);
  return m ? [m[1], m[2]] : null;
}

function Field({ label, value, onChange, placeholder, suffix, wide, decimal }) {
  return (
    <label className={"ad-field" + (wide ? " ad-span2" : "")}>
      <span>{label}</span>
      <span className="ad-field-in">
        <input
          value={value ?? ""}
          inputMode={decimal ? "decimal" : undefined}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder} />
        {suffix && <em>{suffix}</em>}
      </span>
    </label>
  );
}

/* ============================ settings page ============================= */
/* Every delivery option on one page, saved with one Save (13 Nov 2026). The
   shop asked for it after hub rules, branches, shops and settings across six
   screens "made us collapse". The same page is in Odoo (369 Mart › Store ›
   Delivery settings); both read and save `mart369.delivery.settings.page`, so
   they cannot disagree. Save is all or nothing: a wrong value comes back
   under its field and nothing is written. */
const ROUTE_NONE = "Not delivered";

const asText = (v) => (v === null || v === undefined ? "" : String(v));

function draftOf(page) {
  if (!page) return null;
  const cells = {};
  (page.routes?.cells || []).forEach((c) => { cells[`${c.from}-${c.to}`] = { ...c }; });
  return {
    mode: page.mode,
    quickOn: page.quickOn !== false,
    branches: (page.branches || []).map((b) => ({ ...b, quickKm: asText(b.quickKm), maybeKm: asText(b.maybeKm),
      quickFee: asText(b.quickFee), expressFee: asText(b.expressFee), freeAbove: asText(b.freeAbove) })),
    cells,
    fees: Object.fromEntries(Object.entries(page.fees || {}).filter(([, f]) => f).map(([k, f]) => [k,
      { ...f, fee: asText(f.fee), freeAbove: asText(f.freeAbove), minOrder: asText(f.minOrder) }])),
    slotsOn: !!page.slots?.on,
    slots: (page.slots?.rows || []).map((s) => ({ ...s, key: `s${s.id}`, dayOffset: asText(s.dayOffset),
      fromHour: asText(s.fromHour), toHour: asText(s.toHour), orderBefore: asText(s.orderBefore),
      fee: asText(s.fee), capacity: asText(s.capacity) })),
    whatsapp: page.whatsapp ? { ...page.whatsapp, quickHours: asText(page.whatsapp.quickHours),
      cutoffHour: asText(page.whatsapp.cutoffHour), expressDays: asText(page.whatsapp.expressDays) } : null,
  };
}

function Err({ errs, k }) {
  const e = errs[k];
  return e ? <small className="ds-err">{e}</small> : null;
}

const STATE_TONE = { ok: "green", wait: "blue", todo: "amber", off: "grey" };
const STATE_WORD = { ok: "Ready", wait: "Setting up", todo: "Needs you", off: "Not delivering" };

/* The slot list itself, on the settings page (17 Nov 2026: "slots in one
   place"). The list customers are offered - the website's own, or the
   WhatsApp Quick / Express one when that module runs (then a slot has one
   name and no detail line). Saved with Save all; a slot is never deleted,
   it is switched off. */
let newSlotCount = 0;
function SlotTable({ page, draft, set, errs, one = false }) {
  const sp = page.slots || {};
  const rk = (s) => s.id || s.key;
  const add = () => set((d) => {
    newSlotCount += 1;
    d.slots.push({ id: null, key: `new-${newSlotCount}`, mode: one ? "all" : "quick", kind: "window", heading: "Today",
      detail: sp.detail ? "6 - 8 PM" : "", dayOffset: "0", fromHour: "18", toHour: "20", orderBefore: "24",
      fee: "0", capacity: "0", active: true });
  });
  const upd = (i, key) => (e) => set((d) => { d.slots[i][key] = e.target.value; });
  const num = (s, i, key, label, off) => (
    <td className="ad-num"><input id={`ds-slot-${rk(s)}-${key}`} className="ds-in ds-num" value={s[key]} inputMode="decimal"
      aria-label={`${label}, ${s.heading || "slot"}`} disabled={off} onChange={upd(i, key)} />
      <Err errs={errs} k={`slots|${rk(s)}|${key}`} /></td>
  );
  return (
    <>
      <div className={"ad-table-wrap ds-slots" + (draft.slotsOn ? "" : " ds-dim")}>
        <table className="ad-table ds-table">
          <thead><tr><th>On</th><th>Delivery</th><th>Kind</th><th>Customer sees</th>{sp.detail && <th>Detail</th>}
            <th className="ad-num">Days ahead</th><th className="ad-num">From</th><th className="ad-num">To</th>
            <th className="ad-num">Order before</th><th className="ad-num">Extra fee</th><th className="ad-num">Orders per slot</th></tr></thead>
          <tbody>
            {!draft.slots.length && <tr><td colSpan={11} className="ad-hint">No slots yet. Add one below.</td></tr>}
            {draft.slots.map((s, i) => (one && s.mode === "quick") ? null : (
              <tr key={rk(s)} className={s.active ? "" : "ds-muted"}>
                <td><Switch on={s.active} label={`Slot ${s.heading || ""} on`} onChange={(v) => set((d) => { d.slots[i].active = v; })} /></td>
                <td><select className="ds-in" value={s.mode} aria-label="Delivery" onChange={upd(i, "mode")} disabled={one}>
                  {(sp.modes || []).filter((o) => !one || o.key === "all").map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}</select>
                  <Err errs={errs} k={`slots|${rk(s)}|mode`} /></td>
                <td><select className="ds-in" value={s.kind} aria-label="Kind" onChange={upd(i, "kind")}>
                  {(sp.kinds || []).map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}</select>
                  <Err errs={errs} k={`slots|${rk(s)}|kind`} /></td>
                <td><input className="ds-in ds-word" value={s.heading} placeholder="e.g. Today" aria-label="Customer sees" onChange={upd(i, "heading")} />
                  <Err errs={errs} k={`slots|${rk(s)}|heading`} /></td>
                {sp.detail && <td><input className="ds-in ds-word" value={s.detail} placeholder="e.g. 6 - 8 PM" aria-label="Detail" onChange={upd(i, "detail")} /></td>}
                {num(s, i, "dayOffset", "Days ahead", s.kind === "now")}
                {num(s, i, "fromHour", "From", s.kind !== "window")}
                {num(s, i, "toHour", "To", s.kind !== "window")}
                {num(s, i, "orderBefore", "Order before", s.kind !== "window")}
                {num(s, i, "fee", "Extra fee", false)}
                {num(s, i, "capacity", "Orders per slot", false)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="ds-slot-foot">
        <button className="ad-btn" onClick={add}><Icon n="plus" size={16} />Add a slot</button>
        <small className="ad-hint">Hours are 0-24, e.g. 18.5 is 6:30 PM. Days ahead: 0 today, 1 tomorrow. Order before: the slot is hidden after this hour that day (24 = never). Orders per slot: 0 = no limit. A slot is never deleted; switch it off.</small>
      </div>
    </>
  );
}

function SettingsPanel({ page, busy, onSave, onRun, onEditBranch, onTab, done }) {
  const [draft, setDraft] = useState(() => draftOf(page));
  const [errs, setErrs] = useState({});
  const [banner, setBanner] = useState("");
  const [saving, setSaving] = useState(false);
  const base = useMemo(() => JSON.stringify(draftOf(page)), [page]);
  useEffect(() => { setDraft(draftOf(page)); setErrs({}); setBanner(""); }, [page]);
  if (!draft) return null;
  const dirty = JSON.stringify(draft) !== base;

  const set = (fn) => setDraft((d) => { const n = JSON.parse(JSON.stringify(d)); fn(n); return n; });
  const hubs = page.routes?.hubs || [];
  const choices = page.routes?.choices || [];
  const status = page.status || { branches: [], shop: [], todo: 0 };
  const todos = [
    ...status.branches.flatMap((b) => b.checks.filter((c) => c.state === "todo").map((c) => ({ ...c, branch: b }))),
    ...status.shop.filter((c) => c.state === "todo"),
  ];

  const save = async () => {
    setSaving(true); setErrs({}); setBanner("");
    const body = {
      mode: draft.mode,
      quickOn: draft.quickOn,
      branches: draft.branches.map((b) => ({ id: b.id, pin: b.pin, quick: b.quick, quickKm: b.quickKm,
        maybeKm: b.maybeKm, ownFees: b.ownFees, quickFee: b.quickFee, expressFee: b.expressFee, freeAbove: b.freeAbove })),
      cells: Object.values(draft.cells).filter((c) => c.arrives),
      fees: draft.fees,
      slotsOn: draft.slotsOn,
      slots: draft.slots,
      ...(draft.whatsapp ? { whatsapp: draft.whatsapp } : {}),
    };
    const result = await onSave(body);
    setSaving(false);
    if (result && result.errors) {
      const map = {};
      result.errors.forEach((e) => { map[`${e.section}|${e.row}|${e.field}`] = e.message; });
      setErrs(map);
      const n = result.errors.length;
      setBanner(n ? `Nothing was saved. Fix ${n === 1 ? "the value" : `the ${n} values`} marked in red, then Save all again.`
        : "Nothing was saved.");
    }
  };
  const discard = () => { setDraft(draftOf(page)); setErrs({}); setBanner(""); };
  /* The button under the Quick and Express switch: to the part of this page
     that sets it up. */
  const goTo = (id) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });

  return (
    <div className="ds">
      {/* status */}
      <section className="ds-card ds-status">
        <div className="ds-status-row">
          <div className="ds-pills">
            {status.branches.map((b) => (
              <span key={b.id} className={"ad-pill ad-t-" + STATE_TONE[b.state]}><i />{b.name} · {STATE_WORD[b.state]}</span>
            ))}
          </div>
          <button className="ad-btn" disabled={busy || saving} onClick={onRun}>
            <Icon n="check" size={16} />Set up automatically
          </button>
        </div>
        {!!todos.length && (
          <ul className="ds-todos">
            {todos.map((c, i) => (
              <li key={i}><Icon n="info" size={14} />
                <span>{c.branch ? <b>{c.branch.name}: </b> : null}{c.text}
                  {c.fix === "riders" && <small>In Odoo: Delivery › Configuration › Riders &amp; Couriers</small>}
                  {c.fix === "shop" && <small>In Odoo: Delivery › Configuration › Shops</small>}
                </span>
                {(c.fix === "branch" || c.fix === "address") && c.branch && (
                  <button className="ad-link" onClick={() => onEditBranch(c.branch.id)}>Fix</button>)}
                {(c.fix === "fees") && <a className="ad-link" href="#ds-fees">Fix</a>}
                {(c.fix === "slots") && <a className="ad-link" href="#ds-slots">Fix</a>}
                {c.fix === "routes" && <a className="ad-link" href="#ds-routes">Fix</a>}
              </li>
            ))}
          </ul>
        )}
        {done && <p className="ds-done"><Icon n="check" size={14} /><span>{done.length ? done.join(" ") : "Nothing new to fill in: everything the shop can work out is done."}</span></p>}
      </section>

      {/* explainer */}
      <section className="ds-explain">
        <b>How delivery decides, with these settings</b>
        <ol>{(page.explain || []).map((l, i) => <li key={i}>{l}</li>)}</ol>
        {dirty && <small>Save all to see this with your changes.</small>}
      </section>

      {banner && <p className="ad-hint ad-hint-warn ds-banner"><Icon n="info" size={14} /><span>{banner}</span></p>}

      {/* Quick and Express on or off (4 Dec 2026). The button under the switch
          follows it: on, it goes to the Quick and Express setup (branches and
          their map pins, then fees and slots); off, to the one delivery's fee
          and slots. Quick-only parts are hidden while it is off. */}
      <section className="ds-card ds-qe" id="ds-qe">
        <div className="ds-box-h">
          <Switch on={draft.quickOn} label="Quick and Express" onChange={(v) => set((d) => { d.quickOn = v; })} />
          <span><b>Quick and Express</b>
            <small>{draft.quickOn
              ? "On: items near a branch come Quick, everything else Express. Each has its own fee and slots."
              : "Off: one delivery for everything. Customers never see Quick or Express. The fee and slots below are used."}</small>
          </span>
        </div>
        <button className="ad-btn ds-qe-go" onClick={() => goTo(draft.quickOn ? "ds-branches" : "ds-fees")}>
          <Icon n={draft.quickOn ? "pin" : "truck"} size={16} />
          {draft.quickOn ? "Set up Quick and Express" : "Set up delivery"}<Icon n="right" size={16} />
        </button>
        {draft.quickOn !== (page.quickOn !== false) && <small className="ad-hint">Save all to switch it {draft.quickOn ? "on" : "off"} for customers.</small>}
      </section>

      {/* how we deliver */}
      {draft.quickOn && <section className="ds-card">
        <h3>How we deliver</h3>
        <div className="ds-modes">
          {[["one", "One area", "Each branch delivers near itself. Anything farther goes Express from wherever it is, with no branch-to-branch times."],
            ["many", "Many branches", "A branch that is out of stock is covered by another branch, and Between branches says how long that takes. Missing routes are worked out from the distance."]]
            .map(([k, t, h]) => (
              <label key={k} className={"ds-mode" + (draft.mode === k ? " on" : "")}>
                <input type="radio" name="ds-mode" id={"ds-mode-" + k} checked={draft.mode === k}
                  onChange={() => set((d) => { d.mode = k; })} />
                <span><b>{t}</b><small>{h}</small></span>
              </label>
            ))}
        </div>
      </section>}

      {/* branches */}
      {draft.quickOn && <section className="ds-card" id="ds-branches">
        <h3>Branches <small>A branch is a warehouse. Its pin and Quick are kept the same on its WhatsApp delivery shop.</small></h3>
        <div className="ad-table-wrap">
          <table className="ad-table ds-table">
            <thead><tr><th>Branch</th><th>Map pin</th><th>Quick</th><th className="ad-num">Quick up to</th>
              <th className="ad-num">Quick if possible</th><th>WhatsApp shop</th><th>Riders</th><th /></tr></thead>
            <tbody>
              {draft.branches.map((b, i) => (
                <tr key={b.id} className={b.pin ? "" : "ds-muted"}>
                  <td><b>{b.name}</b><small className="ad-sub">{b.company}{b.auto ? " · sets itself up" : ""}</small></td>
                  <td><input id={`ds-pin-${b.id}`} className="ds-in ds-pin" value={b.pin} placeholder="no pin"
                    aria-label={`Map pin of ${b.name}`}
                    onChange={(e) => set((d) => { d.branches[i].pin = e.target.value; })} />
                    <Err errs={errs} k={`branches|${b.id}|pin`} /></td>
                  <td><Switch on={b.quick} label={`Quick at ${b.name}`} onChange={(v) => set((d) => { d.branches[i].quick = v; })} /></td>
                  <td className="ad-num"><input id={`ds-km-${b.id}`} className="ds-in ds-num" value={b.quickKm} inputMode="decimal"
                    aria-label={`Quick up to, ${b.name}`}
                    onChange={(e) => set((d) => { d.branches[i].quickKm = e.target.value; })} /> km
                    <Err errs={errs} k={`branches|${b.id}|quickKm`} /></td>
                  <td className="ad-num"><input id={`ds-maybe-${b.id}`} className="ds-in ds-num" value={b.maybeKm} inputMode="decimal"
                    aria-label={`Quick if possible up to, ${b.name}`}
                    onChange={(e) => set((d) => { d.branches[i].maybeKm = e.target.value; })} /> km
                    <Err errs={errs} k={`branches|${b.id}|maybeKm`} /></td>
                  <td>{b.shop === "auto" ? <span className="ad-pill ad-t-blue"><i />made automatically</span>
                    : b.shop === "yours" ? <span className="ad-pill ad-t-green"><i />yes</span>
                    : b.shop === "archived" ? <span className="ad-pill ad-t-grey"><i />archived</span> : "—"}</td>
                  <td>{b.riders === null || b.riders === undefined ? "—"
                    : b.riders ? b.riders : <span className="ad-pill ad-t-amber"><i />none</span>}</td>
                  <td><button className="ad-link" onClick={() => onEditBranch(b.id)}>{b.pin ? "Pick on map" : "Find from address"}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>}

      {/* between branches */}
      {draft.quickOn && draft.mode === "many" && (
        <section className="ds-card" id="ds-routes">
          <h3>Between branches <small>Row: where the product is. Column: the branch nearest the customer.</small></h3>
          {hubs.length < 2 ? <p className="ad-hint">Put at least two branches on the map to use this.</p> : (
            <div className="ad-table-wrap">
              <table className="ad-table ds-grid">
                <thead><tr><th />{hubs.map((h) => <th key={h.id}>{h.name}</th>)}</tr></thead>
                <tbody>
                  {hubs.map((from) => (
                    <tr key={from.id}><th>{from.name}</th>
                      {hubs.map((to) => {
                        if (from.id === to.id) return <td key={to.id} className="ds-self">—</td>;
                        const k = `${from.id}-${to.id}`;
                        const c = draft.cells[k] || { from: from.id, to: to.id, arrives: "", cargo: false, auto: false };
                        const opts = c.arrives && !choices.includes(c.arrives) ? [c.arrives, ...choices] : choices;
                        return (
                          <td key={to.id}>
                            <div className="ds-cell">
                              <select id={`ds-cell-${k}`} value={c.arrives} aria-label={`${from.name} to ${to.name}`}
                                onChange={(e) => set((d) => { d.cells[k] = { ...c, arrives: e.target.value, auto: false }; })}>
                                {!c.arrives && <option value="">Not set</option>}
                                {opts.map((o) => <option key={o}>{o}</option>)}
                              </select>
                              {c.arrives && c.arrives !== ROUTE_NONE && (
                                <label className="ds-cargo"><input type="checkbox" checked={!!c.cargo}
                                  onChange={(e) => set((d) => { d.cells[k] = { ...c, cargo: e.target.checked, auto: false }; })} />Cargo</label>)}
                              {c.auto && <span className="ds-auto">auto</span>}
                            </div>
                            <Err errs={errs} k={`routes|${k}|arrives`} />
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="ad-hint"><span className="ds-auto">auto</span> worked out from the distance. Change a cell and it is yours: setting up automatically never changes it back.</p>
        </section>
      )}

      {/* fees */}
      <section className="ds-card" id="ds-fees">
        <h3>Fees</h3>
        <div className="ds-two">
          {(draft.quickOn
            ? [["quick", "Quick delivery", "From a branch near the customer."], ["all", "Express delivery", "Everything else, including from another branch."]]
            : [["all", "Delivery", "Every order, while Quick and Express are off."]]).map(([mode, t, h]) => {
            const f = draft.fees[mode];
            if (!f) return null;
            const upd = (key) => (e) => set((d) => { d.fees[mode][key] = e.target.value; });
            return (
              <div key={mode} className="ds-box">
                <div className="ds-box-h"><Switch on={f.active} label={t} onChange={(v) => set((d) => { d.fees[mode].active = v; })} />
                  <span><b>{t}</b><small>{h}</small></span></div>
                <div className="ds-fields">
                  <label>Fee<input id={`ds-fee-${mode}`} className="ds-in ds-num" value={f.fee} inputMode="decimal" onChange={upd("fee")} /><Err errs={errs} k={`fees|${mode}|fee`} /></label>
                  <label>Free above<input id={`ds-free-${mode}`} className="ds-in ds-num" value={f.freeAbove} inputMode="decimal" onChange={upd("freeAbove")} /><Err errs={errs} k={`fees|${mode}|freeAbove`} /></label>
                  <label>Minimum order<input id={`ds-min-${mode}`} className="ds-in ds-num" value={f.minOrder} inputMode="decimal" onChange={upd("minOrder")} /><Err errs={errs} k={`fees|${mode}|minOrder`} /></label>
                  <label className="ds-wide">Words the customer reads<input id={`ds-eta-${mode}`} className="ds-in" value={f.eta} onChange={upd("eta")} /><Err errs={errs} k={`fees|${mode}|eta`} /></label>
                  <label className="ds-wide">Storefront name<input id={`ds-label-${mode}`} className="ds-in" value={f.label} onChange={upd("label")} /><Err errs={errs} k={`fees|${mode}|label`} /></label>
                </div>
                <small className="ds-note">{Number(f.freeAbove) ? `Free when the basket is above ${f.freeAbove}.` : "Free above 0 means this delivery is never free."}</small>
              </div>
            );
          })}
        </div>
      </section>

      {/* slots */}
      <section className="ds-card" id="ds-slots">
        <h3>Delivery slots</h3>
        <div className="ds-box-h">
          <Switch on={draft.slotsOn} label="Let customers pick a delivery slot" onChange={(v) => set((d) => { d.slotsOn = v; })} />
          <span><b>Let customers pick a delivery slot</b>
            <small>Optional for the customer, on the website checkout and the WhatsApp order page. Off: everyone gets the soonest delivery.</small>
          </span>
        </div>
        <SlotTable page={page} draft={draft} set={set} errs={errs} one={!draft.quickOn} />
      </section>

      {/* whatsapp */}
      {draft.whatsapp && (
        <section className="ds-card">
          <h3>WhatsApp delivery</h3>
          <div className="ds-two">
            <div className="ds-box">
              <span><b>Promise for WhatsApp orders</b><small>What the customer is told when the order is confirmed.</small></span>
              <div className="ds-fields">
                <label>Quick within (hours)<input id="ds-wa-hours" className="ds-in ds-num" value={draft.whatsapp.quickHours} inputMode="numeric"
                  onChange={(e) => set((d) => { d.whatsapp.quickHours = e.target.value; })} /><Err errs={errs} k="whatsapp||quickHours" /></label>
                <label>If ordered before (hour, 0-23)<input id="ds-wa-cut" className="ds-in ds-num" value={draft.whatsapp.cutoffHour} inputMode="numeric"
                  onChange={(e) => set((d) => { d.whatsapp.cutoffHour = e.target.value; })} /><Err errs={errs} k="whatsapp||cutoffHour" /></label>
                <label>Express in (days)<input id="ds-wa-days" className="ds-in ds-num" value={draft.whatsapp.expressDays} inputMode="numeric"
                  onChange={(e) => set((d) => { d.whatsapp.expressDays = e.target.value; })} /><Err errs={errs} k="whatsapp||expressDays" /></label>
              </div>
            </div>
            <div className="ds-box ds-stack">
              <div className="ds-box-h"><Switch on={draft.whatsapp.autoCallRider} label="Call a rider automatically when packed"
                onChange={(v) => set((d) => { d.whatsapp.autoCallRider = v; })} />
                <span><b>Call a rider automatically when packed</b><small>Off: the counter presses "Call a rider". On: the nearest free rider is asked the moment the order is packed.</small></span></div>
              {draft.whatsapp.askReview !== null && (
                <div className="ds-box-h"><Switch on={draft.whatsapp.askReview} label="Ask for a review after delivery"
                  onChange={(v) => set((d) => { d.whatsapp.askReview = v; })} />
                  <span><b>Ask for a review after delivery</b><small>One line in the customer's private Delivered message, once per order.</small></span></div>)}
              <span><b>Riders</b><small>{draft.whatsapp.riders} {draft.whatsapp.riders === 1 ? "rider" : "riders"} ({draft.whatsapp.onDuty} on duty). A rider with no branch serves every branch. Add riders in Odoo: Delivery › Configuration › Riders &amp; Couriers.</small></span>
            </div>
          </div>
        </section>
      )}

      {/* advanced */}
      <details className="ds-card ds-adv">
        <summary>Advanced</summary>
        <p className="ad-hint">Service areas are only for addresses with no map pin: {page.areas} {page.areas === 1 ? "area" : "areas"}. <button className="ad-link" onClick={() => onTab("areas")}>Service areas</button></p>
        <h4>A branch charges its own fees</h4>
        <p className="ad-hint">Only when one basket is split between branches of different companies.</p>
        <div className="ad-table-wrap">
          <table className="ad-table ds-table">
            <thead><tr><th>Branch</th><th>Own fees</th><th className="ad-num">Quick fee</th><th className="ad-num">Express fee</th><th className="ad-num">Free above</th></tr></thead>
            <tbody>
              {draft.branches.map((b, i) => (
                <tr key={b.id}><td>{b.name}</td>
                  <td><Switch on={b.ownFees} label={`Own fees at ${b.name}`} onChange={(v) => set((d) => { d.branches[i].ownFees = v; })} /></td>
                  {["quickFee", "expressFee", "freeAbove"].map((k) => (
                    <td key={k} className="ad-num"><input id={`ds-${k}-${b.id}`} className="ds-in ds-num" value={b[k]} disabled={!b.ownFees} inputMode="decimal"
                      aria-label={`${k} at ${b.name}`}
                      onChange={(e) => set((d) => { d.branches[i][k] = e.target.value; })} /><Err errs={errs} k={`branches|${b.id}|${k}`} /></td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>

      {/* save bar */}
      <div className={"ds-savebar" + (dirty ? " on" : "")}>
        <span>{dirty ? "Unsaved changes" : "All saved"}</span>
        <button className="ad-btn" disabled={!dirty || saving} onClick={discard}>Discard</button>
        <button className="ad-btn ad-primary" disabled={!dirty || saving} onClick={save}>{saving ? "Saving…" : "Save all"}</button>
      </div>
    </div>
  );
}

/* =============================== fees tab =============================== */
/* One panel per storefront. Saved on its own: the two rules are separate
   records and somebody changing the Express fee has no business also writing
   whatever is half-typed in the Quick panel. */
function RuleCard({ rule, busy, currency, onSave }) {
  const [form, setForm] = useState(() => ({
    label: rule.label, eta: rule.eta, min_order: rule.minOrder,
    free_above: rule.freeAbove, fee: rule.fee, active: rule.active,
  }));
  const [error, setError] = useState("");
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  /* The screen polls. Without this a tick landing while somebody is typing
     would leave the boxes showing the server's older numbers. */
  useEffect(() => {
    setForm({
      label: rule.label, eta: rule.eta, min_order: rule.minOrder,
      free_above: rule.freeAbove, fee: rule.fee, active: rule.active,
    });
  }, [rule.id, rule.label, rule.eta, rule.minOrder, rule.freeAbove, rule.fee, rule.active]);

  const dirty = form.label !== rule.label || form.eta !== rule.eta
    || num(form.min_order) !== rule.minOrder || num(form.free_above) !== rule.freeAbove
    || num(form.fee) !== rule.fee || form.active !== rule.active;

  const save = async () => {
    setError("");
    const message = await onSave(rule.id, {
      label: form.label, eta: form.eta, active: form.active,
      min_order: num(form.min_order), free_above: num(form.free_above), fee: num(form.fee),
    });
    if (message) setError(message);
  };

  return (
    <section className="ad-dsec ad-rule">
      <h4>
        {rule.modeLabel}
        <em>{rule.mode}</em>
        <span className="ad-rule-on">
          <Switch on={form.active} onChange={(v) => set("active", v)}
            label={`${rule.modeLabel} delivery on`} />
        </span>
      </h4>

      {error && <p className="ad-form-error" role="alert">{error}</p>}

      <div className="ad-form">
        <Field label="Shown as" value={form.label} onChange={(v) => set("label", v)}
          placeholder="Quick" />
        <Field label="Delivery promise" value={form.eta} onChange={(v) => set("eta", v)}
          placeholder="Delivery in 13 mins" />
        <Field label="Minimum order" value={form.min_order} decimal
          onChange={(v) => set("min_order", v)} placeholder="0" />
        <Field label="Free delivery above" value={form.free_above} decimal
          onChange={(v) => set("free_above", v)} placeholder="0" />
        <Field label="Delivery fee" value={form.fee} decimal
          onChange={(v) => set("fee", v)} placeholder="0" />
      </div>

      <p className="ad-hint" role="note">
        <Icon n="info" size={14} />
        {num(form.free_above) > 0
          ? `Under ${money(num(form.free_above), currency)} the basket is charged ${money(num(form.fee), currency)} — above it, nothing.`
          : `Delivery is never free here: every ${rule.modeLabel.toLowerCase()} basket is charged ${money(num(form.fee), currency)}, whatever it comes to.`}
        {num(form.min_order) > 0 ? ` Below ${money(num(form.min_order), currency)} the customer cannot pay at all.` : ""}
      </p>

      <div className="ad-rule-foot">
        <button className="ad-btn ad-primary" disabled={busy || !dirty} onClick={save}>
          Save {rule.modeLabel}
        </button>
      </div>
    </section>
  );
}

/* =============================== slot form =============================== */
function SlotDrawer({ slot, modes, kinds, onClose, onSaved }) {
  const act = useAction();
  const [form, setForm] = useState(() => (slot
    ? {
      mode: slot.mode, kind: slot.kind, key: slot.key, top: slot.top, sub: slot.sub,
      label: slot.label, from_hour: slot.fromHour, to_hour: slot.toHour,
      day_offset: slot.dayOffset, order_before: slot.orderBefore,
      fee: slot.fee, capacity: slot.capacity, sequence: slot.sequence, active: slot.active,
    }
    : { ...BLANK_SLOT, ...slotWording(BLANK_SLOT) }));
  const [error, setError] = useState("");
  const set = (k, v) => setForm((f) => withSlotField(f, k, v, !slot));
  const isWindow = form.kind === "window";

  const save = async () => {
    setError("");
    const body = {
      mode: form.mode, kind: form.kind, top: form.top, sub: form.sub, label: form.label,
      from_hour: num(form.from_hour), to_hour: num(form.to_hour),
      day_offset: num(form.day_offset), order_before: num(form.order_before),
      fee: num(form.fee), capacity: num(form.capacity), sequence: num(form.sequence),
      active: form.active,
    };
    /* The key identifies the slot to the app and to every order that booked
       one, so it is set once and never rewritten. Still the filled-in key, it
       goes empty: the server works it out again and adds -2, -3 when it is
       taken. A typed key goes as typed. */
    if (!slot) {
      const key = (form.key || "").trim();
      body.key = key === slotWording(form).key ? "" : key;
    }

    const done = await act.run(async () => {
      await api(slot ? `/admin/delivery/slots/${slot.id}` : "/admin/delivery/slots",
        { method: slot ? "PATCH" : "POST", body });
      return true;
    });
    if (done === null) {
      /* The drawer stays open with the message in it: closing it would throw
         away everything just typed. */
      setError(act.error?.message || "That could not be saved.");
      return;
    }
    onSaved(slot ? "Slot updated" : "Slot added");
  };

  return (
    <Drawer wide onClose={onClose}
      title={slot ? `Edit ${slot.top}` : "New slot"}
      sub={slot ? `${slot.modeLabel} · ${slot.key}`
        : "Pick the kind, the day and the time — the wording fills itself in"}
      foot={(close) => (
        <>
          <button className="ad-btn" onClick={close}>Cancel</button>
          <button className="ad-btn ad-primary" disabled={act.busy} onClick={save}>
            {slot ? "Save" : "Add it"}<Icon n="right" size={15} />
          </button>
        </>
      )}>

      {error && <p className="ad-form-error" role="alert">{error}</p>}

      <section className="ad-dsec">
        <h4>What the chip says</h4>
        <div className="ad-form">
          <Field label="Heading" value={form.top} onChange={(v) => set("top", v)}
            placeholder="Today" />
          <Field label="Detail" value={form.sub} onChange={(v) => set("sub", v)}
            placeholder={isWindow ? span(num(form.from_hour), num(form.to_hour)) : "10-20 min"} />
          <Field label="Confirmation line" value={form.label} wide
            onChange={(v) => set("label", v)}
            placeholder={slotLabelPreview(form)} />
        </div>
      </section>

      <section className="ad-dsec">
        <h4>Which storefront, and what kind</h4>
        <div className="ad-form">
          <div className="ad-field">
            <span>Storefront</span>
            <ChoiceRow value={form.mode} onChange={(v) => set("mode", v)} options={modes} />
          </div>
          <div className="ad-field">
            <span>Kind</span>
            <ChoiceRow value={form.kind} onChange={(v) => set("kind", v)} options={kinds} />
          </div>
          {!slot && (
            <Field label="Key" value={form.key} onChange={(v) => set("key", v)}
              placeholder="eve" />
          )}
          <Field label="Order in the list" value={form.sequence}
            onChange={(v) => set("sequence", v)} placeholder="10" />
        </div>
        {!slot && (
          <p className="ad-hint">
            <Icon n="info" size={14} />
            The key is how the app and every order refer to this slot. It is filled
            in for you — change it if you like, but it cannot be changed after
            saving. If it is already used, a number is added.
          </p>
        )}
      </section>

      <section className="ad-dsec">
        <h4>When it runs</h4>
        <div className="ad-form">
          {isWindow && (
            <>
              <Field label="From" value={form.from_hour} decimal suffix={clock(num(form.from_hour))}
                onChange={(v) => set("from_hour", v)} placeholder="18" />
              <Field label="To" value={form.to_hour} decimal suffix={clock(num(form.to_hour))}
                onChange={(v) => set("to_hour", v)} placeholder="20" />
            </>
          )}
          <Field label="Days ahead" value={form.day_offset}
            onChange={(v) => set("day_offset", v)} placeholder="0" />
          <Field label="Stop offering after" value={form.order_before} decimal
            suffix={num(form.order_before) >= 24 ? "never" : clock(num(form.order_before))}
            onChange={(v) => set("order_before", v)} placeholder="24" />
        </div>
        <p className="ad-hint">
          <Icon n="info" size={14} />
          Hours are numbers: 18.5 is 6:30 PM. 0 is today and 1 is tomorrow.
          Leave the cut-off at 24 and the slot is always offered.
        </p>
      </section>

      <section className="ad-dsec">
        <h4>What it costs, and how many it takes</h4>
        <div className="ad-form">
          <Field label="Extra fee" value={form.fee} decimal
            onChange={(v) => set("fee", v)} placeholder="0" />
          <Field label="Orders per slot" value={form.capacity}
            onChange={(v) => set("capacity", v)} placeholder="0" />
        </div>
        <p className="ad-hint">
          <Icon n="info" size={14} />
          0 orders means no limit. Once a window is full the app stops offering it
          for that day on its own.
        </p>
      </section>
    </Drawer>
  );
}

/* A row of buttons rather than a dropdown: there are two or three options and
   both matter enough to be read without opening anything. */
function ChoiceRow({ value, onChange, options }) {
  return (
    <div className="ad-choice" role="radiogroup">
      {(options || []).map((o) => (
        <button key={o.key} type="button" role="radio" aria-checked={value === o.key}
          className={value === o.key ? "ad-on" : ""} onClick={() => onChange(o.key)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/* =============================== area form =============================== */
/* The one "We deliver here" switch, as the two old fields - the same rule as
   _mart369_switch_values in service_area.py. Off: both off. On: an area that
   already delivers keeps what it had; one that did not gets both. */
function switchValues(deliver, area) {
  if (!deliver) return { quick: false, express: false };
  if (area && (area.quick || area.express)) return {};
  return { quick: true, express: true };
}

/* One pincode we already know, to tick. */
function KnownRow({ row, on, onTick }) {
  return (
    <label className="ad-known-row">
      <input type="checkbox" checked={!!on} onChange={onTick} />
      <b>{row.pincode}</b>
      <span>{row.place || "—"}</span>
      <span>{row.km !== null && row.km !== undefined
        ? `${row.km < 100 ? row.km : Math.round(row.km).toLocaleString()} km away` : ""}</span>
      <span>{row.addresses ? `${row.addresses} ${row.addresses === 1 ? "address" : "addresses"}` : "from the map"}</span>
      {row.branch && <em>nearest branch: {row.branch}</em>}
    </label>
  );
}

function AreaDrawer({ area, onClose, onSaved }) {
  const act = useAction();
  const [form, setForm] = useState(() => (area
    ? { pincode: area.pincode, name: area.name, deliver: !!(area.quick || area.express), eta: area.eta, active: area.active }
    : { ...BLANK_AREA }));
  const [error, setError] = useState("");
  const [known, setKnown] = useState(null);
  const [ticked, setTicked] = useState({});
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  /* A new area starts from the pincodes customers already use, grouped by
     the branch nearest them; the ones inside its reach come ticked. */
  useEffect(() => {
    if (area) return undefined;
    let alive = true;
    api("/admin/delivery/areas/known").then((k) => {
      if (!alive) return;
      const on = {};
      (k.groups || []).forEach((g) => g.pincodes.forEach((r) => { if (r.near) on[r.pincode] = true; }));
      setKnown(k);
      setTicked(on);
    }).catch(() => alive && setKnown({ groups: [], noPin: [], covered: [] }));
    return () => { alive = false; };
  }, [area]);

  const tick = (pin) => setTicked((t) => ({ ...t, [pin]: !t[pin] }));
  const allOn = (rows) => rows.length > 0 && rows.every((r) => ticked[r.pincode]);
  const tickAll = (rows) => setTicked((t) => {
    const on = !rows.every((r) => t[r.pincode]);
    const next = { ...t };
    rows.forEach((r) => { next[r.pincode] = on; });
    return next;
  });
  const tickedPins = Object.keys(ticked).filter((p) => ticked[p]);
  /* Where the ticks come from, for the Add button: "Ruwi 4 · Sohar 37".
     Folded groups hide their ticks, so the button says it out loud. */
  const tickedSplit = (() => {
    if (!known) return "";
    const count = (rows) => (rows || []).filter((r) => ticked[r.pincode]).length;
    const parts = [
      ...known.groups.map((g) => [g.branch.split(" ")[0], count(g.pincodes)]),
      ["far", count(known.far)], ["no pin", count(known.noPin)],
    ].filter(([, n]) => n);
    return parts.length > 1 ? parts.map(([name, n]) => `${name} ${n}`).join(" · ") : "";
  })();

  /* Each group starts folded to one line - "Near Ruwi Warehouse · 19
     pincodes within 15 km · 19 ticked" - and opens to untick any. */
  const [open, setOpen] = useState({});
  const KnownGroup = ({ id, rows, title, sub }) => (
    <div className="ad-known">
      <div className="ad-known-head">
        <b>{title}</b>
        <small>{sub} · {rows.filter((r) => ticked[r.pincode]).length} ticked</small>
        <button type="button" className="ad-btn ad-sm" onClick={() => tickAll(rows)}>
          {allOn(rows) ? "Untick all" : "Tick all"}
        </button>
        <button type="button" className="ad-btn ad-sm" onClick={() => setOpen((o) => ({ ...o, [id]: !o[id] }))}>
          {open[id] ? "Hide list" : "Show list"}
        </button>
      </div>
      {open[id] && rows.map((r) => (
        <KnownRow key={r.pincode} row={r} on={ticked[r.pincode]} onTick={() => tick(r.pincode)} />
      ))}
    </div>
  );

  /* The list, plus whatever an older area already says, so opening it never
     quietly changes its promise. */
  const promises = (form.eta && !AREA_PROMISES.includes(form.eta)
    ? [form.eta, ...AREA_PROMISES] : AREA_PROMISES).map((p) => [p, p]);

  const save = async () => {
    setError("");
    const common = { name: form.name, eta: form.eta, active: !!form.active, deliver: !!form.deliver };
    /* A new area takes several pincodes at once: the ticked ones and any typed. */
    const body = area
      ? { ...common, pincode: (form.pincode || "").trim() }
      : { ...common, pincodes: [...tickedPins, form.pincode || ""].filter((p) => p.trim()).join(", ") };
    const done = await act.run(async () =>
      api(area ? `/admin/delivery/areas/${area.id}` : "/admin/delivery/areas",
        { method: area ? "PATCH" : "POST", body }));
    if (done === null) {
      setError(act.error?.message || "That could not be saved.");
      return;
    }
    if (area) {
      onSaved("Area updated");
      return;
    }
    const added = done?.added?.length || 0;
    const skipped = done?.skipped || [];
    onSaved(`${added === 1 ? "1 area" : `${added} areas`} added`
      + (skipped.length ? `. Already there: ${skipped.join(", ")}` : ""));
  };

  return (
    <Drawer onClose={onClose}
      title={area ? `Edit ${area.pincode}` : "Add service areas"}
      sub={area ? area.name || "No name" : "Tick the pincodes you deliver to"}
      foot={(close) => (
        <>
          <button className="ad-btn" onClick={close}>Cancel</button>
          <button className="ad-btn ad-primary" disabled={act.busy} onClick={save}>
            {area ? "Save" : tickedPins.length
              ? `Add ${tickedPins.length} ticked${tickedSplit ? ` (${tickedSplit})` : ""}` : "Add"}
            <Icon n="right" size={15} />
          </button>
        </>
      )}>

      {error && <p className="ad-form-error" role="alert">{error}</p>}

      {!area && (
        <section className="ad-dsec">
          <h4>Pick pincodes</h4>
          {!known && <p className="ad-hint">Finding the pincodes your customers use…</p>}
          {known && known.groups.map((g) => (
            <KnownGroup key={g.branch} id={`b:${g.branch}`} rows={g.pincodes}
              title={`Near ${g.branch}`} sub={`${g.pincodes.length} pincodes within ${g.reach} km`} />
          ))}
          {known && known.far?.length > 0 && (
            <KnownGroup id="far" rows={known.far} title="Far from every branch"
              sub={`${known.far.length} pincodes past every branch's reach`} />
          )}
          {known && known.noPin.length > 0 && (
            <KnownGroup id="nopin" rows={known.noPin} title="No map pin yet"
              sub={`${known.noPin.length} pincodes we can't place on the map`} />
          )}
          {known && !known.groups.length && !known.noPin.length && (
            <p className="ad-hint">No new pincodes from your customers yet. Type them below.</p>
          )}
          {known && known.credit && <p className="ad-hint">{known.credit}</p>}
          {known && known.covered.length > 0 && (
            <p className="ad-hint">Already added: {known.covered.join(", ")}</p>
          )}
        </section>
      )}

      <section className="ad-dsec">
        <h4>{area ? "Where" : "Or type pincodes"}</h4>
        <div className="ad-form">
          {area ? (
            <Field label="Pincode" value={form.pincode} onChange={(v) => set("pincode", v)}
              placeholder="624001" />
          ) : (
            <label className="ad-field ad-span2">
              <span>Pincodes not in the list</span>
              <textarea className="ad-reply" rows={2} value={form.pincode}
                placeholder="624001, 624002, 624003"
                onChange={(e) => set("pincode", e.target.value)} />
            </label>
          )}
          <Field label="Area name (optional, only you see it)" value={form.name} onChange={(v) => set("name", v)}
            placeholder={area ? "Dindigul" : "Empty: each pincode uses its own place name"} />
        </div>
        <p className="ad-hint">
          <Icon n="info" size={14} />
          {area ? "" : "Commas between them, or one per line. "}
          A short number covers every pincode that starts with it: 624 covers
          624001, 624002 and the rest.
        </p>
      </section>

      <section className="ad-dsec">
        <h4>Delivery</h4>
        <div className="ad-kv-rows">
          <label className="ad-kv-row">
            <span>We deliver here<small>Quick or Express is worked out from how far the customer is from the branch</small></span>
            <Switch on={!!form.deliver} onChange={(v) => set("deliver", v)} label="We deliver here" />
          </label>
        </div>
        <div className="ad-field">
          <span>Customers are told it comes in</span>
          <Select value={form.eta} onChange={(v) => set("eta", v)} options={promises}
            label="Customers are told it comes in" />
        </div>
        <p className="ad-hint">
          <Icon n="info" size={14} />
          Switched off, customers there are told we don't deliver yet.
        </p>
      </section>
    </Drawer>
  );
}

/* ============================== branch form ============================== */
/* A branch is a warehouse, made in Odoo's Inventory. Delivery owns only its
   Quick settings and pin, so there is no "New branch" here. */
function BranchDrawer({ branch, onClose, onSaved, onChanged }) {
  const act = useAction();
  const [form, setForm] = useState({
    quick: branch.quick, quickKm: branch.quickKm ? String(branch.quickKm) : "",
    maybeKm: branch.maybeKm ? String(branch.maybeKm) : "",
    ownFees: !!branch.ownFees, quickFee: branch.quickFee ? String(branch.quickFee) : "",
    expressFee: branch.expressFee ? String(branch.expressFee) : "",
    freeAbove: branch.freeAbove ? String(branch.freeAbove) : "",
    /* 0/0 is how Odoo stores "no pin": shown as two empty boxes. */
    lat: branch.lat || branch.lng ? String(branch.lat) : "",
    lng: branch.lat || branch.lng ? String(branch.lng) : "",
  });
  const [error, setError] = useState("");
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  /* Google Maps copies both numbers at once ("10.3673, 77.9803"): pasted into
     either box, they fill both. */
  const setCoord = (k, v) => {
    const pair = splitLatLng(v);
    if (pair) setForm((f) => ({ ...f, lat: pair[0], lng: pair[1] }));
    else set(k, v);
  };

  /* Quick on with the boxes still empty fills the usual reaches. */
  const setQuick = (on) => setForm((f) => {
    const next = { ...f, quick: on };
    if (on && !Number(f.quickKm)) next.quickKm = "5";
    if (on && !Number(f.maybeKm)) next.maybeKm = String(Math.max(15, Number(next.quickKm) || 0));
    return next;
  });
  const reach = Number(form.quickKm);

  /* "Find pincodes around this branch". Every answer carries a sentence
     saying what is happening; while OpenStreetMap is still looking, ask again
     every few seconds so the count climbs on screen. */
  const [find, setFind] = useState(null);
  const findPath = `/admin/delivery/branches/${branch.id}/pincodes`;
  useEffect(() => {
    let alive = true;
    let timer = null;
    const poll = () => {
      timer = setTimeout(async () => {
        try {
          const s = await api(findPath);
          if (!alive) return;
          setFind(s);
          if (s.state === "running") poll();
        } catch { /* a missed check is not news; the button asks again */ }
      }, 4000);
    };
    if (find?.state === "running") poll();
    else if (find === null) {
      /* A lookup already under way shows its progress as the drawer opens. */
      api(findPath).then((s) => { if (alive && s.state === "running") setFind(s); }).catch(() => {});
    }
    return () => { alive = false; clearTimeout(timer); };
  }, [find?.state, find?.done, findPath]); // eslint-disable-line react-hooks/exhaustive-deps
  /* What the boxes say can be saved, or why not (shown at the top). */
  const coordsOk = () => {
    if (!form.lat.trim() !== !form.lng.trim()) {
      setError("Type both the latitude and the longitude, or leave both empty.");
      return false;
    }
    return true;
  };

  /* "Find from the address": the branch's address in Odoo, looked up on
     OpenStreetMap, fills the two boxes. Nothing is saved until Save. */
  const [locate, setLocate] = useState(null); // { state, message, name, country }
  const [picking, setPicking] = useState(false);
  /* With no address in Odoo, three boxes ask for it right here; what is
     typed is saved on the branch's contact first, then looked up. */
  const [address, setAddress] = useState(null); // { street, city, zip }
  const findFromAddress = async (typed = null) => {
    setLocate({ state: "running", message: "Looking up the branch's address…" });
    try {
      const found = await api(`/admin/delivery/branches/${branch.id}/locate`,
        { method: "POST", body: typed ? { address: typed } : {} });
      if (!found.found) {
        setAddress((a) => a || { street: "", city: "", zip: "" });
        setLocate({ state: "rough", message: found.message, name: found.name, country: found.country });
        return;
      }
      setAddress(null);
      setForm((f) => ({ ...f, lat: String(found.lat), lng: String(found.lng) }));
      setLocate({ state: found.level === "street" ? "done" : "rough", message: found.message });
    } catch (e) {
      setLocate((l) => ({ ...l, state: "failed", message: e?.message || "That didn't work." }));
    }
  };
  const setAddr = (k, v) => setAddress((a) => ({ ...a, [k]: v }));
  const picked = ({ lat, lng }) => {
    setForm((f) => ({ ...f, lat: String(lat), lng: String(lng) }));
    setPicking(false);
    setLocate({ state: "done", message: "Spot picked. Save to keep it." });
  };

  /* "Find pincodes" saves what is typed first, so the search uses this
     location and reach - no "save first" step. */
  const findPincodes = async () => {
    setError("");
    if (!coordsOk()) return;
    setFind({ state: "starting", message: "Saving, then looking…" });
    try {
      await api(`/admin/delivery/branches/${branch.id}`, { method: "PATCH", body: form });
      onChanged?.();
    } catch (e) {
      setFind(null);
      setError(e?.message || "That could not be saved.");
      return;
    }
    setFind({
      state: "starting",
      message: "Working out which country this branch is in, and getting its postcode list. The first time for a country this can take up to a minute…",
    });
    try {
      setFind(await api(findPath, { method: "POST", body: {} }));
    } catch (e) {
      setFind({ state: "failed", message: e?.message || "That didn't work." });
    }
  };
  const finding = find && (find.state === "starting" || find.state === "running");

  const save = async () => {
    setError("");
    if (!coordsOk()) return;
    const done = await act.run(async () => {
      await api(`/admin/delivery/branches/${branch.id}`, { method: "PATCH", body: form });
      return true;
    });
    if (done === null) {
      setError(act.error?.message || "That could not be saved.");
      return;
    }
    onSaved(`${branch.name} saved`);
  };

  return (
    <Drawer onClose={onClose} title={`Quick delivery from ${branch.name}`}
      sub={[branch.company, branch.code].filter(Boolean).join(" · ")}
      foot={(close) => (
        <>
          <button className="ad-btn" onClick={close}>Cancel</button>
          <button className="ad-btn ad-primary" disabled={act.busy} onClick={save}>
            Save<Icon n="right" size={15} />
          </button>
        </>
      )}>

      {error && <p className="ad-form-error" role="alert">{error}</p>}

      <section className="ad-dsec">
        <div className="ad-kv-rows">
          <label className="ad-kv-row">
            <span>Quick delivery<small>Riders from this branch deliver to customers nearby</small></span>
            <Switch on={!!form.quick} onChange={setQuick} label="Quick delivery" />
          </label>
        </div>
      </section>

      <section className="ad-dsec">
        <h4>How far riders go</h4>
        <div className="ad-form">
          <Field label="Quick, up to" value={form.quickKm} onChange={(v) => set("quickKm", v)}
            placeholder="5" suffix="km" decimal />
          <Field label="Quick when a rider is free, up to" value={form.maybeKm} onChange={(v) => set("maybeKm", v)}
            placeholder="15" suffix="km" decimal />
        </div>
        {reach > 0 && (
          <p className="ad-hint">
            <Icon n="clock" size={14} />
            Customers are told <b>{quickTime(0)} to {quickTime(reach)}</b>, depending
            on how far they are. Nobody types it: 10 minutes to pack, then 5 minutes
            for every km.
          </p>
        )}
        <p className="ad-hint">
          <Icon n="info" size={14} />
          Customers closer than the first number get Quick. Between the two numbers
          they are told Express, and it comes Quick if a rider is free. Farther away
          is Express. The km are a straight line on the map, so keep them a little
          short of the real road.
        </p>
      </section>

      <section className="ad-dsec">
        <h4>Delivery fees</h4>
        <div className="ad-kv-rows">
          <label className="ad-kv-row">
            <span>Own delivery fees<small>Off: this branch charges the shop's usual fees</small></span>
            <Switch on={!!form.ownFees} onChange={(v) => set("ownFees", v)} label="Own delivery fees" />
          </label>
        </div>
        {form.ownFees && (
          <div className="ad-form">
            <Field label="Quick fee" value={form.quickFee} onChange={(v) => set("quickFee", v)} placeholder="0.500" decimal />
            <Field label="Express fee" value={form.expressFee} onChange={(v) => set("expressFee", v)} placeholder="1.000" decimal />
            <Field label="Free delivery above" value={form.freeAbove} onChange={(v) => set("freeAbove", v)} placeholder="10.000" decimal />
          </div>
        )}
        <p className="ad-hint">
          <Icon n="info" size={14} />
          Amounts are in the shop's money. "Free delivery above 10" means a customer
          buying more than 10 from this branch pays no delivery. If a basket comes
          from two branches, each branch charges its own fee for its own items.
        </p>
      </section>

      <section className="ad-dsec">
        <h4>Where the branch is</h4>
        <div className="ad-form">
          <Field label="Latitude" value={form.lat} onChange={(v) => setCoord("lat", v)}
            placeholder="10.3673" />
          <Field label="Longitude" value={form.lng} onChange={(v) => setCoord("lng", v)}
            placeholder="77.9803" />
        </div>
        <div className="ad-locate">
          <button type="button" className="ad-btn" disabled={locate?.state === "running"}
            onClick={() => findFromAddress()}>
            <Icon n="search" size={15} />Find from the address
          </button>
          {!picking && (
            <button type="button" className="ad-btn" onClick={() => setPicking(true)}>
              <Icon n="pin" size={15} />Pick on map
            </button>
          )}
        </div>
        {locate?.message && (
          <p className={`ad-find-msg ad-find-${locate.state}`} role="status">
            {locate.state === "running" && <span className="ad-find-spin" />}
            {locate.message}
          </p>
        )}
        {address && (
          <div className="ad-address">
            <div className="ad-form">
              <Field label="Street" value={address.street} onChange={(v) => setAddr("street", v)}
                placeholder="12 Fort Road" wide />
              <Field label="Town" value={address.city} onChange={(v) => setAddr("city", v)} placeholder="Dubai" />
              <Field label="Pincode" value={address.zip} onChange={(v) => setAddr("zip", v)} placeholder="Optional" />
            </div>
            <div className="ad-locate">
              <button type="button" className="ad-btn ad-primary" disabled={locate?.state === "running"}
                onClick={() => findFromAddress(address)}>Save address and find</button>
              <button type="button" className="ad-btn" onClick={() => { setAddress(null); setLocate(null); }}>
                Cancel
              </button>
            </div>
            <p className="ad-hint">
              <Icon n="info" size={14} />
              Saved on {locate?.name || "the branch"} in Odoo's Contacts
              {locate?.country ? ` (${locate.country})` : ""}, so invoices and the next look have it too.
            </p>
          </div>
        )}
        {picking && (
          <div className="ad-locate-map">
            <PinPicker start={form.lat && form.lng ? { lat: Number(form.lat), lng: Number(form.lng) } : null}
              help={<><b>Put the pin on the branch.</b> Drag the map; the pin stays in the middle.</>}
              hereLabel="Where I am now"
              onPick={picked} onCancel={() => setPicking(false)} />
          </div>
        )}
        <p className="ad-hint">
          <Icon n="info" size={14} />
          Find from the address looks up the branch's address in Odoo. Pick on map
          lets you drag the map until the pin is on the branch. Or paste the two
          numbers Google Maps copies (right-click the branch) into either box and
          both fill in.
        </p>
      </section>

      <section className="ad-dsec">
        <h4>Pincodes around this branch</h4>
        <button type="button" className="ad-btn" disabled={finding} onClick={findPincodes}>
          <Icon n="search" size={15} />
          {find?.state === "failed" ? "Try again" : "Find pincodes around this branch"}
        </button>
        {find?.message && (
          <p className={`ad-find-msg ad-find-${find.state}`} role="status">
            {finding && <span className="ad-find-spin" />}
            {find.message}
          </p>
        )}
        {find?.state === "running" && find.total > 0 && (
          <div className="ad-find-bar" aria-hidden="true">
            <i style={{ width: `${Math.round((100 * find.done) / find.total)}%` }} />
          </div>
        )}
        <p className="ad-hint">
          <Icon n="info" size={14} />
          Saves what you typed above first, then looks around the location as far
          as the farthest km. You can still type pincodes yourself in Service
          areas. Postcodes from GeoNames and © OpenStreetMap contributors.
        </p>
      </section>
    </Drawer>
  );
}

/* ================================ the page ============================== */
export function DeliverySection({ flash }) {
  const [tab, setTab] = useState("settings");
  const [setupDone, setSetupDone] = useState(null);
  const [slotEdit, setSlotEdit] = useState(null); // a slot, or {} for a new one
  const [areaEdit, setAreaEdit] = useState(null);
  const [branchEdit, setBranchEdit] = useState(null);
  const [drop, setDrop] = useState(null); // {kind, row}

  const { data, loading, error, reload } = useResource("/admin/delivery",
    { pollMs: 60000, keepLast: true });
  const setupRes = useResource("/admin/delivery/settings", { keepLast: true });
  const setup = setupRes.data?.status;
  const act = useAction();

  const rules = data?.rules || [];
  /* Which money these amounts are in, travelling with them - the house rule
     for every console screen that prints a price. */
  const currency = data?.currency;
  const slots = data?.slots || [];
  const areas = data?.areas || [];
  const branches = data?.branches || [];
  const modes = data?.modes || [];
  const kinds = data?.kinds || [];

  const counts = useMemo(() => ({
    fees: rules.filter((r) => r.active).length,
    slots: slots.filter((s) => s.active).length,
    areas: areas.filter((a) => a.active).length,
    branches: branches.filter((b) => b.quick).length,
    settings: setup ? setup.todo || null : null,
  }), [rules, slots, areas, branches, setup]);
  const unready = branches.filter((b) => b.unready);

  /* Read-after-write, like every live section. Two caches have to be dropped,
     not one: the console's own list, and whichever shopper feed this edit
     changed — a fee the customer's basket has already cached is a fee the edit
     did not reach. */
  const refresh = () => {
    api.invalidate("/admin/delivery");
    SHOPPER_FEEDS.forEach((feed) => api.invalidate(feed));
    setupRes.reload();
  };

  /* "Set up automatically now": the hourly job at once. What it filled in
     shows above the checklist. */
  const runSetup = () =>
    act.run(async () => {
      const out = await api("/admin/delivery/setup/run", { method: "POST", body: {} });
      setSetupDone(out?.done || []);
      refresh();
      await reload();
      return true;
    }).then((r) => {
      if (r === null) flash?.(act.error?.message || "That did not work.", "bad");
      else flash?.("Delivery set up");
    });

  /* Fix / Pick on map: the branch drawer, which has the map. */
  const editBranch = (id) => {
    const row = branches.find((b) => b.id === id);
    if (row) setBranchEdit(row);
  };

  /* Save all: one request. Wrong values come back as `errors` and nothing
     is written; the page puts each one under its field. */
  const saveSettings = async (body) => {
    try {
      await api("/admin/delivery/settings", { method: "POST", body });
    } catch (e) {
      if (e?.data?.errors) return { errors: e.data.errors };
      flash?.(e?.message || "That could not be saved.", "bad");
      return { errors: [] };
    }
    refresh();
    await reload();
    flash?.("Delivery settings saved");
    return { ok: true };
  };

  const run = (fn, ok) =>
    act.run(async () => {
      await fn();
      refresh();
      await reload();
      if (ok) flash?.(ok);
      return true;
    }).then((r) => {
      if (r === null) flash?.(act.error?.message || "That did not work.", "bad");
      return r;
    });

  /* The fee panels keep their own error, under the panel the server named,
     rather than flashing it away over a form somebody is still in. */
  const saveRule = async (id, body) => {
    const done = await act.run(async () => {
      await api(`/admin/delivery/rules/${id}`, { method: "PATCH", body });
      return true;
    });
    if (done === null) return act.error?.message || "That could not be saved.";
    refresh();
    await reload();
    flash?.("Delivery fees saved");
    return "";
  };

  /* Delivery slots on or off for this company (13 Nov 2026): off, customers
     get no slot choice at the checkout or on the WhatsApp order page. */
  const slotsOn = data?.slotsOn !== false;
  const toggleSlotsOn = () =>
    run(() => api("/admin/delivery/slots-on", { method: "POST", body: { on: !slotsOn } }),
      slotsOn ? "Delivery slots switched off" : "Delivery slots switched on");

  const retireSlot = (slot, retired) =>
    run(() => api(`/admin/delivery/slots/${slot.id}`, { method: "PATCH", body: { active: !retired } }),
      retired ? "Slot switched off" : "Slot back on");

  const retireArea = (area, retired) =>
    run(() => api(`/admin/delivery/areas/${area.id}`, { method: "PATCH", body: { active: !retired } }),
      retired ? "Area switched off" : "Area back on");

  const toggleBranch = (branch) =>
    run(() => api(`/admin/delivery/branches/${branch.id}`, { method: "PATCH", body: { quick: !branch.quick } }),
      branch.quick ? `Quick switched off at ${branch.name}` : `Quick switched on at ${branch.name}`);

  const saved = (setter) => async (msg) => {
    setter(null);
    refresh();
    await reload();
    flash?.(msg);
  };

  const errorState = error && (
    <Empty icon="info" title="We could not reach the shop"
      text={error.message} action="Try again" onAction={reload} />
  );
  const loadingState = loading && !data && !error && (
    <Empty icon="box" title="Loading…" text="Fetching delivery settings." />
  );

  return (
    <div className="ad-stack">
      <section className="ad-mini-stats">
        <span><small>Storefronts</small><b>{counts.fees}</b></span>
        <span><small>Slots offered</small><b>{counts.slots}</b></span>
        <span><small>Areas covered</small><b>{counts.areas}</b></span>
        <span className={areas.length && !counts.areas ? "ad-bad" : ""}>
          <small>Switched off</small>
          <b>{(slots.length - counts.slots) + (areas.length - counts.areas)}</b>
        </span>
      </section>

      <section className="ad-card">
        <div className="ad-toolbar">
          <Tabs value={tab} onChange={setTab}
            tabs={TABS.map(([k, label]) => [k, label, counts[k] ?? null])} />
          <div className="ad-toolbar-right">
            {tab === "slots" && (
              <>
                <button className={"ad-btn" + (slotsOn ? "" : " ad-primary")} onClick={toggleSlotsOn}
                  title={slotsOn ? "Customers can pick a slot. Click to stop offering slots." : "Customers get no slot choice. Click to offer slots."}>
                  <Icon n="clock" size={16} />{slotsOn ? "Slots on · switch off" : "Slots off · switch on"}
                </button>
                <button className="ad-btn ad-primary" onClick={() => setSlotEdit({})}>
                  <Icon n="plus" size={16} />New slot
                </button>
              </>
            )}
            {tab === "areas" && (
              <button className="ad-btn ad-primary" onClick={() => setAreaEdit({})}>
                <Icon n="plus" size={16} />New area
              </button>
            )}
          </div>
        </div>

        {errorState}
        {loadingState}

        {!!unready.length && (
          <p className="ad-hint ad-hint-warn">
            <Icon n="info" size={14} />
            <span>
              Quick is on at {unready.map((b) => b.name).join(", ")} but it has no map pin
              or no reach, so it delivers Quick to nobody.
              {unready.map((b) => (
                <span key={b.id}>
                  {" "}
                  <button className="ad-link" disabled={act.busy}
                    onClick={() => setBranchEdit(b)}>Add pin and reach at {b.name}</button>
                </span>
              ))}
            </span>
          </p>
        )}

        {/* ------------------------------------------------------ setup */}
        {tab === "settings" && setupRes.error && (
          <Empty icon="info" title="We could not reach the shop"
            text={setupRes.error.message} action="Try again" onAction={setupRes.reload} />
        )}
        {tab === "settings" && !setupRes.data && !setupRes.error && (
          <Empty icon="box" title="Loading…" text="Fetching every delivery setting." />
        )}
        {tab === "settings" && setupRes.data && (
          <SettingsPanel page={setupRes.data} busy={act.busy} onSave={saveSettings} onRun={runSetup}
            onEditBranch={editBranch} onTab={setTab} done={setupDone} />
        )}

        {/* ------------------------------------------------------- fees */}
        {tab === "fees" && !error && !!rules.length && (
          <div className="ad-rules">
            {rules.map((r, i) => (
              <div key={r.id} style={{ "--i": i }}>
                <RuleCard rule={r} busy={act.busy} currency={currency} onSave={saveRule} />
              </div>
            ))}
          </div>
        )}
        {tab === "fees" && !loading && !rules.length && !error && (
          <Empty icon="box" title="No delivery rules"
            text="Neither storefront has a rule, so the basket has no fee to show. They are seeded with the module — reinstall it, or add them in Odoo." />
        )}

        {/* ------------------------------------------------------ slots */}
        {tab === "slots" && !error && !slotsOn && (
          <p className="ad-hint ad-gap-note"><Icon n="info" size={14} /><span>Delivery slots are switched off for this company: customers get no slot choice at the checkout or on the WhatsApp order page. The slots below are kept for when you switch them back on.</span></p>
        )}
        {tab === "slots" && !error && !!slots.length && (
          <div className="ad-table-wrap">
            <table className="ad-table">
              <thead>
                <tr>
                  <th>Chip</th><th>Storefront</th><th>Kind</th><th>When</th>
                  <th className="ad-num">Fee</th><th className="ad-num">Cap</th>
                  <th>State</th><th />
                </tr>
              </thead>
              <tbody>
                {slots.map((s, i) => (
                  <tr key={s.id} style={{ "--i": i }} className={s.active ? "" : "ad-row-warn"}>
                    <td>
                      <b>{s.top}</b>
                      <small className="ad-sub">{s.sub || "—"} · {s.key}</small>
                    </td>
                    <td>{s.modeLabel}</td>
                    <td>{s.kindLabel}</td>
                    <td>
                      {s.kind === "window" ? `${clock(s.fromHour)} – ${clock(s.toHour)}` : "—"}
                      <small className="ad-sub">
                        {s.dayOffset === 0 ? "Today" : s.dayOffset === 1 ? "Tomorrow" : `In ${s.dayOffset} days`}
                        {s.orderBefore < 24 ? ` · until ${clock(s.orderBefore)}` : ""}
                      </small>
                    </td>
                    <td className="ad-num">{s.fee ? money(s.fee, currency) : "Free"}</td>
                    <td className="ad-num">{s.capacity || "∞"}</td>
                    <td><Pill s={s.active ? "on" : "off"} map={ON_TONE} /></td>
                    <td className="ad-row-act">
                      <button className="ad-btn ad-sm" disabled={act.busy}
                        onClick={() => setSlotEdit(s)}>Edit</button>
                      {s.active
                        ? <button className="ad-btn ad-sm" disabled={act.busy}
                          onClick={() => setDrop({ kind: "slot", row: s })}>Switch off</button>
                        : <button className="ad-btn ad-sm" disabled={act.busy}
                          onClick={() => retireSlot(s, false)}>Put back</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {tab === "slots" && !loading && !slots.length && !error && (
          <Empty icon="clock" title="No slots"
            text="The checkout has no window to offer. Add one and it appears on the slot step." />
        )}

        {/* ------------------------------------------------------ areas */}
        {tab === "areas" && !error && !!areas.length && (
          <div className="ad-table-wrap">
            <table className="ad-table">
              <thead>
                <tr>
                  <th>Pincode</th><th>Area</th><th>We deliver</th>
                  <th>Promise</th><th>State</th><th />
                </tr>
              </thead>
              <tbody>
                {areas.map((a, i) => (
                  <tr key={a.id} style={{ "--i": i }} className={a.active ? "" : "ad-row-warn"}>
                    <td><b>{a.pincode}</b>
                      {a.pincode.length < 6 && <small className="ad-sub">and everything under it</small>}
                    </td>
                    <td>{a.name || <span className="ad-sub">—</span>}</td>
                    <td><Pill s={a.quick || a.express ? "on" : "off"} map={ON_TONE} /></td>
                    <td>{a.eta || "—"}</td>
                    <td><Pill s={a.active ? "on" : "off"} map={ON_TONE} /></td>
                    <td className="ad-row-act">
                      <button className="ad-btn ad-sm" disabled={act.busy}
                        onClick={() => setAreaEdit(a)}>Edit</button>
                      {a.active
                        ? <button className="ad-btn ad-sm" disabled={act.busy}
                          onClick={() => setDrop({ kind: "area", row: a })}>Switch off</button>
                        : <button className="ad-btn ad-sm" disabled={act.busy}
                          onClick={() => retireArea(a, false)}>Put back</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {tab === "areas" && !loading && !areas.length && !error && (
          <Empty icon="pin" title="Nowhere is covered"
            text="With no area on the list every pincode is told we do not deliver there. Add the ones you reach." />
        )}

        {/* --------------------------------------------------- branches */}
        {tab === "branches" && !error && !!branches.length && (
          <div className="ad-table-wrap">
            <p className="ad-hint ad-branch-hint">
              <Icon n="info" size={14} />
              An item is Quick when a branch with Quick on is within its reach of the
              customer's map pin and has the item in stock. Otherwise it ships Express.
              An address with no map pin follows its pincode in Service areas.
            </p>
            <table className="ad-table">
              <thead>
                <tr>
                  <th>Branch</th><th>Company</th><th>Map pin</th><th>Quick</th>
                  <th className="ad-num">Reach</th><th />
                </tr>
              </thead>
              <tbody>
                {branches.map((b, i) => (
                  <tr key={b.id} style={{ "--i": i }} className={b.unready ? "ad-row-warn" : ""}>
                    <td><b>{b.name}</b><small className="ad-sub">{b.code}</small></td>
                    <td>{b.company || "—"}</td>
                    <td>{b.lat !== null
                      ? `${b.lat.toFixed(4)}, ${b.lng.toFixed(4)}`
                      : <span className="ad-sub">No pin</span>}</td>
                    <td><Pill s={b.unready ? "unready" : b.quick ? "on" : "off"} map={QUICK_TONE} /></td>
                    <td className="ad-num">{b.quickKm ? `${b.quickKm} km` : "—"}</td>
                    <td className="ad-row-act">
                      <button className="ad-btn ad-sm" disabled={act.busy}
                        onClick={() => setBranchEdit(b)}>Edit</button>
                      <button className="ad-btn ad-sm" disabled={act.busy}
                        onClick={() => toggleBranch(b)}>{b.quick ? "Quick off" : "Quick on"}</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {tab === "branches" && !loading && !branches.length && !error && (
          <Empty icon="store" title="No branches yet"
            text="A branch is a warehouse. Add one in Odoo's Inventory, then set its Quick reach here." />
        )}
      </section>

      {slotEdit && (
        <SlotDrawer slot={slotEdit.id ? slotEdit : null} modes={modes} kinds={kinds}
          onClose={() => setSlotEdit(null)} onSaved={saved(setSlotEdit)} />
      )}

      {areaEdit && (
        <AreaDrawer area={areaEdit.id ? areaEdit : null}
          onClose={() => setAreaEdit(null)} onSaved={saved(setAreaEdit)} />
      )}

      {branchEdit && (
        <BranchDrawer branch={branchEdit}
          onClose={() => setBranchEdit(null)} onSaved={saved(setBranchEdit)}
          onChanged={() => { refresh(); reload(); }} />
      )}

      {drop && (
        <Confirm danger confirmLabel="Switch it off"
          title={drop.kind === "slot" ? "Switch this slot off?" : "Stop delivering here?"}
          text={drop.kind === "slot"
            ? `“${drop.row.top}” stops being offered at checkout. Orders already booked into it keep their slot — this only closes it to new ones.`
            : `Customers in ${drop.row.pincode} will be told we do not deliver there yet. Orders already placed are unaffected.`}
          onCancel={() => setDrop(null)}
          onConfirm={() => {
            const { kind, row } = drop;
            setDrop(null);
            if (kind === "slot") retireSlot(row, true); else retireArea(row, true);
          }} />
      )}
    </div>
  );
}
