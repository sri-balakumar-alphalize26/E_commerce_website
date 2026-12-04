"use client";
/* ==========================================================================
   369 Mart admin — shared UI pieces (.ad-*)
   Icon set (admin extras + storefront icons), status pill, drawer, confirm,
   toolbar bits, switch, avatar, empty state, toast.
   ========================================================================== */
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useDialog } from "@/lib/useDialog";
import { Icon as HomeIcon } from "../home/shared";
import { STATUS, initials } from "./adminData";

const EXTRA = {
  dash: <><rect x="3.5" y="3.5" width="7" height="9" rx="2" /><rect x="13.5" y="3.5" width="7" height="5" rx="2" /><rect x="3.5" y="15.5" width="7" height="5" rx="2" /><rect x="13.5" y="11.5" width="7" height="9" rx="2" /></>,
  users: <><circle cx="9" cy="8" r="3.4" /><path d="M3 20a6 6 0 0 1 12 0" /><path d="M16 5.2a3.4 3.4 0 0 1 0 6.6M17 14.4A6 6 0 0 1 21 20" /></>,
  gear: <><circle cx="12" cy="12" r="3.2" /><path d="M12 3.5v2.2M12 18.3v2.2M4.9 7.8l1.9 1.1M17.2 15.1l1.9 1.1M4.9 16.2l1.9-1.1M17.2 8.9l1.9-1.1" /></>,
  menu: <><path d="M4 7h16M4 12h16M4 17h16" /></>,
  download: <><path d="M12 4v11M8 11.5l4 4 4-4" /><path d="M5 20h14" /></>,
  dots: <><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></>,
  up: <><path d="M12 19V6M6.5 11.5 12 6l5.5 5.5" /></>,
  down: <><path d="M12 5v13M6.5 12.5 12 18l5.5-5.5" /></>,
  store: <><path d="M4 9.5 5.6 5h12.8L20 9.5" /><path d="M4 9.5a2.4 2.4 0 0 0 4 1.6 2.4 2.4 0 0 0 4 0 2.4 2.4 0 0 0 4 0 2.4 2.4 0 0 0 4-1.6" /><path d="M5.5 11.6V20h13v-8.4" /><path d="M10 20v-5h4v5" /></>,
  layers: <><path d="m12 3 9 5-9 5-9-5z" /><path d="m3 13 9 5 9-5" /></>,
  live: <><circle cx="12" cy="12" r="3" /><path d="M7.5 7.5a6.4 6.4 0 0 0 0 9M16.5 16.5a6.4 6.4 0 0 0 0-9M4.5 4.5a10.6 10.6 0 0 0 0 15M19.5 19.5a10.6 10.6 0 0 0 0-15" /></>,
  sort: <><path d="M7 4v15M3.5 15.5 7 19l3.5-3.5" /><path d="M17 20V5M13.5 8.5 17 5l3.5 3.5" /></>,
  camera: <><path d="M4 8h3l2-2.5h6L17 8h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></>,
};

export const Icon = ({ n, size = 20, className = "" }) =>
  EXTRA[n] ? (
    <svg className={"hm-ic " + className} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{EXTRA[n]}</svg>
  ) : <HomeIcon n={n} size={size} className={className} />;

/* `map` so a screen can bring its own vocabulary. Orders runs on the shop's
   own states (placed / packed / shipped / ...), which are not the sample
   file's; without this the pill falls through to the raw key in grey. */
export const Pill = ({ s, map = STATUS }) => {
  const m = map[s] || { label: s, tone: "grey" };
  return <span className={"ad-pill ad-t-" + m.tone}><i />{m.label}</span>;
};

export const Avatar = ({ name, tone = "", size = 38 }) => (
  <span className={"ad-avatar " + tone} style={{ width: size, height: size, fontSize: Math.round(size * 0.36) }}>{initials(name)}</span>
);

export function Switch({ on, onChange, label }) {
  return (
    <label className={"ad-switch" + (on ? " ad-on" : "")}>
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} aria-label={label} />
      <i aria-hidden="true" />
    </label>
  );
}

export function Search({ value, onChange, placeholder = "Search", wide }) {
  return (
    <label className={"ad-search" + (wide ? " ad-wide" : "")}>
      <Icon n="search" size={17} />
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
      {value && <button onClick={() => onChange("")} aria-label="Clear"><Icon n="x" size={13} /></button>}
    </label>
  );
}

export function Tabs({ tabs, value, onChange }) {
  return (
    <div className="ad-tabs" role="tablist">
      {tabs.map(([k, label, count]) => (
        <button key={k} role="tab" aria-selected={value === k} className={value === k ? "ad-on" : ""} onClick={() => onChange(k)}>
          {label}{count != null && <em>{count}</em>}
        </button>
      ))}
    </div>
  );
}

/* Ours, not the browser's. A native <select> draws its menu with the operating
   system, so the same control is a grey Windows list here, a rounded sheet on a
   Mac and a full-screen roller on a phone - three looks the rest of the console
   does not have, and none of them can show which option is the current one
   beyond a highlight. The API is unchanged, so every caller upgrades at once.

   Same API as before: options are [value, label] pairs. */
/* `iconOf` draws each option's own icon in place of the tick, for a list of
   icons: the name alone does not say what "Grid" looks like. */
export function Select({ value, onChange, options, label, iconOf }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef(null);
  const current = options.find(([v]) => v === value);
  /* Open upward when there is no room below (the last box on a page), and
     scroll inside when even the bigger side is short. */
  const [place, setPlace] = useState({ up: false, max: 320 });
  const toggle = () => {
    if (!open && wrap.current) {
      const r = wrap.current.getBoundingClientRect();
      const need = Math.min(options.length * 37 + 12, 320);
      const below = window.innerHeight - r.bottom - 12;
      const above = r.top - 12;
      const up = below < need && above > below;
      setPlace({ up, max: Math.max(Math.min(up ? above : below, 320) - 6, 120) });
    }
    setOpen((v) => !v);
  };

  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (!wrap.current?.contains(e.target)) setOpen(false); };
    const key = (e) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      wrap.current?.querySelector(".ad-select-btn")?.focus();
    };
    /* mousedown, not click: a click that lands on another dropdown's toggle
       should close this one and open that one, not be swallowed closing this. */
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", key);
    };
  }, [open]);

  const choose = (v) => {
    setOpen(false);
    if (v !== value) onChange(v);
  };

  /* Type to select, like a native <select>: "c" picks cm, "kg" typed quickly
     narrows to kg, and the same letter again steps to the next option with it. */
  const typed = useRef({ text: "", at: 0 });
  const onKey = (e) => {
    if (e.key.length !== 1 || e.key === " " || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = typed.current;
    const now = Date.now();
    t.text = (now - t.at > 700 ? "" : t.text) + e.key.toLowerCase();
    t.at = now;
    const starts = (q) => options.filter(([, l]) => String(l).toLowerCase().startsWith(q));
    let hit;
    if ([...t.text].every((c) => c === t.text[0])) {
      const list = starts(t.text[0]);
      if (list.length) hit = list[(list.findIndex(([v]) => v === value) + 1) % list.length];
    } else {
      hit = starts(t.text)[0];
    }
    if (!hit) return;
    e.preventDefault();
    if (hit[0] !== value) onChange(hit[0]);
  };

  return (
    <div className={"ad-select" + (open ? " ad-select-open" : "")} ref={wrap} onKeyDown={onKey}>
      <button type="button" className="ad-select-btn" aria-label={label}
        aria-haspopup="listbox" aria-expanded={open}
        onClick={toggle}>
        {iconOf && value ? iconOf(value) : null}
        <span>{current ? current[1] : ""}</span>
        <Icon n="chev" size={15} />
      </button>
      {open && (
        <ul className={"ad-select-menu" + (place.up ? " ad-select-up" : "")} style={{ maxHeight: place.max }} role="listbox" aria-label={label}>
          {options.map(([v, l]) => (
            <li key={v}>
              <button type="button" role="option" aria-selected={v === value}
                className={v === value ? "ad-select-on" : ""}
                onClick={() => choose(v)}>
                {iconOf ? iconOf(v) : <Icon n="check" size={14} />}
                {l}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* Sort order behind one icon. The options are the same [value, label] pairs
   Select takes; the first one is the default, and the button wears a dot
   whenever the list is sorted some other way, so a changed order is never
   invisible. */
export function SortMenu({ value, onChange, options, label = "Sort" }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (!wrap.current?.contains(e.target)) setOpen(false); };
    const key = (e) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      wrap.current?.querySelector(".ad-sort-btn")?.focus();
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", key);
    };
  }, [open]);

  const current = options.find(([v]) => v === value);
  const moved = value !== options[0]?.[0];
  return (
    <div className={"ad-select ad-sort" + (open ? " ad-select-open" : "")} ref={wrap}>
      <button type="button" className={"ad-sort-btn" + (moved ? " ad-sort-moved" : "")}
        aria-label={current ? `${label}: ${current[1]}` : label} title={current ? current[1] : label}
        aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Icon n="sort" size={17} />
      </button>
      {open && (
        <ul className="ad-select-menu" role="listbox" aria-label={label}>
          {options.map(([v, l]) => (
            <li key={v}>
              <button type="button" role="option" aria-selected={v === value}
                className={v === value ? "ad-select-on" : ""}
                onClick={() => { setOpen(false); if (v !== value) onChange(v); }}>
                <Icon n="check" size={14} />
                {l}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function Empty({ icon = "box", title, text, action, onAction }) {
  return (
    <div className="ad-empty">
      <span><Icon n={icon} size={26} /></span>
      <b>{title}</b><p>{text}</p>
      {action && <button className="ad-btn ad-primary" onClick={onAction}>{action}</button>}
    </div>
  );
}

/* The admin page's own scroll lock, counted: closing one of two open layers
   keeps the page locked until the last one closes. */
let adLocks = 0;
export function lockAdmin() {
  if (typeof document === "undefined") return () => {};
  adLocks += 1;
  document.documentElement.classList.add("ad-lock");
  let done = false;
  return () => {
    if (done) return;
    done = true;
    adLocks = Math.max(0, adLocks - 1);
    if (!adLocks) document.documentElement.classList.remove("ad-lock");
  };
}

/* right-side drawer (bottom sheet on phones) */
/* `lead` is drawn before the title - an avatar, say - and `sub` may be a node,
   for a header that needs more than one line under the name. */
export function Drawer({ title, sub, lead, onClose, children, foot, wide }) {
  const [out, setOut] = useState(false);
  /* 240ms, because that is how long the exit actually takes: `.ad-out
     .ad-drawer` and `.ad-out .ad-scrim` both run their keyframe in reverse
     over 240ms. Unmounting at 220 tore the drawer out with the last frame
     still to play. */
  const close = () => { setOut(true); setTimeout(onClose, 240); };
  /* Focus inside, Tab kept inside, Escape closes (only the top layer: a
     Confirm over the drawer closes alone), focus goes back after. */
  const box = useDialog(true, close, { lock: false });
  useEffect(() => lockAdmin(), []);
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className={"ad-drawer-wrap" + (out ? " ad-out" : "")} onClick={close}>
      <section ref={box} className={"ad-drawer" + (wide ? " ad-drawer-wide" : "")} role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <header>
          {lead}
          <div className="ad-drawer-title"><h3>{title}</h3>{sub && <small>{sub}</small>}</div>
          <button className="ad-icon-btn" onClick={close} aria-label="Close"><Icon n="x" size={17} /></button>
        </header>
        <div className="ad-drawer-body">{children}</div>
        {foot && <footer>{typeof foot === "function" ? foot(close) : foot}</footer>}
      </section>
    </div>,
    document.body
  );
}

export function Confirm({ title, text, danger, confirmLabel = "Confirm", cancelLabel = "Cancel", onCancel, onConfirm }) {
  const id = useId();
  const box = useDialog(true, onCancel, { lock: false });
  useEffect(() => lockAdmin(), []);
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="ad-modal-wrap" onClick={onCancel}>
      <div ref={box} className="ad-modal" role="dialog" aria-modal="true" aria-labelledby={id + "t"} aria-describedby={text ? id + "d" : undefined} onClick={(e) => e.stopPropagation()}>
        <span className={"ad-modal-ic" + (danger ? " ad-danger-ic" : "")}><Icon n={danger ? "trash" : "check"} size={22} /></span>
        <h3 id={id + "t"}>{title}</h3><p id={id + "d"}>{text}</p>
        <div>
          <button className="ad-btn" onClick={onCancel} autoFocus>{cancelLabel}</button>
          <button className={"ad-btn " + (danger ? "ad-danger" : "ad-primary")} onClick={onConfirm}>{confirmLabel}</button>
        </div>
      </div>
    </div>,
    document.body
  );
}

/* A photo or a video, full size, over whatever opened it. `items` are
   { kind: "photo" | "video", src, label? }; ← → move through them.

   Esc is caught in the capture phase and stopped there: the Drawer that
   usually opens this listens for Esc on window too, and without that the
   one key press closed the review along with the photo. */
export function Lightbox({ items, start = 0, onClose }) {
  const [i, setI] = useState(start);
  const count = items.length;
  const go = (d) => setI((n) => (n + d + count) % count);
  /* Its own layer, so a Drawer under it does not pull Tab back; it handles Esc itself. */
  const box = useDialog(true, onClose, { lock: false, escape: false });
  useEffect(() => {
    const k = (e) => {
      if (e.key === "Escape") { e.stopPropagation(); onClose(); }
      else if (e.key === "ArrowRight" && count > 1) { e.stopPropagation(); go(1); }
      else if (e.key === "ArrowLeft" && count > 1) { e.stopPropagation(); go(-1); }
    };
    window.addEventListener("keydown", k, true);
    return () => window.removeEventListener("keydown", k, true);
  }); // eslint-disable-line
  if (typeof document === "undefined" || !count) return null;
  const item = items[Math.min(i, count - 1)];
  return createPortal(
    <div ref={box} className="ad-lightbox" role="dialog" aria-modal="true" aria-label={item.label || "Customer media"} onClick={onClose}>
      <button className="ad-lightbox-x" onClick={onClose} aria-label="Close" autoFocus><Icon n="x" size={20} /></button>
      {count > 1 && <span className="ad-lightbox-count">{i + 1} / {count}</span>}
      <figure className="ad-lightbox-stage" onClick={(e) => e.stopPropagation()}>
        {item.kind === "video"
          ? <video key={item.src} src={item.src} controls autoPlay playsInline />
          : <img key={item.src} src={item.src} alt={item.label || "Customer photo"} />}
      </figure>
      {count > 1 && (
        <>
          <button className="ad-lightbox-nav ad-prev" onClick={(e) => { e.stopPropagation(); go(-1); }} aria-label="Previous"><Icon n="left" size={22} /></button>
          <button className="ad-lightbox-nav ad-next" onClick={(e) => { e.stopPropagation(); go(1); }} aria-label="Next"><Icon n="right" size={22} /></button>
        </>
      )}
    </div>,
    document.body
  );
}

export function useToast() {
  const [toast, setToast] = useState(null);
  const t = useRef(null);
  const flash = (text, tone = "") => { setToast({ text, tone }); clearTimeout(t.current); t.current = setTimeout(() => setToast(null), 2600); };
  useEffect(() => () => clearTimeout(t.current), []);
  const node = <div className={"ad-toast" + (toast ? " ad-show " : " ") + (toast?.tone || "")} role="status" aria-live="polite">{toast && <><Icon n={toast.tone === "bad" ? "info" : "check"} size={16} />{toast.text}</>}</div>;
  return [node, flash];
}
