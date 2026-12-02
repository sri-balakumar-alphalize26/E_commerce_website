"use client";
/* ==========================================================================
   369 Mart — small dropdown that stands in for a native <select>
   The browser's own list looks like the operating system, not the shop, so
   this draws its own. Same contract as the <select> it replaces:
     <Dropdown value={v} onChange={(e) => use(e.target.value)} options={[{ value, label }]} />
   onChange gets { target: { value } } with the option's value as a string,
   exactly what a <select> would hand over.
   Keyboard: ↑ ↓ Home End to move, Enter / Space to choose, Esc to close,
   Tab closes and moves on, typing a letter jumps to the next match.
   The list is placed `fixed` and portalled into the page root, so folding
   panels that clip their overflow cannot cut it off. Opens upward when the
   window has no room below, and scrolls when long.
   ========================================================================== */
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./shared";

const LIST_MAX = 280;

export default function Dropdown({
  value, onChange, options, className = "", ariaLabel, tabIndex, disabled, chev = 14,
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState(null);
  const box = useRef(null);
  const btn = useRef(null);
  const list = useRef(null);
  const typed = useRef({ text: "", at: 0 });
  const id = useId();

  const str = (v) => (v == null ? "" : String(v));
  const at = options.findIndex((o) => str(o.value) === str(value));
  const current = options[at];

  const place = () => {
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    const below = window.innerHeight - r.bottom;
    const want = Math.min(LIST_MAX, options.length * 42 + 12);
    const up = below < want + 12 && r.top > below;
    setPos({
      left: r.left, minWidth: r.width, up,
      top: up ? undefined : r.bottom + 6,
      bottom: up ? window.innerHeight - r.top + 6 : undefined,
      max: Math.max(120, Math.min(LIST_MAX, (up ? r.top : below) - 16)),
    });
  };

  useLayoutEffect(() => {
    if (!open) return;
    place();
    setActive(at < 0 ? 0 : at);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [open]); // eslint-disable-line

  const placed = open && !!pos;
  useEffect(() => { if (placed) list.current?.focus({ preventScroll: true }); }, [placed]);

  useEffect(() => {
    if (!open) return;
    const away = (e) => { if (!box.current?.contains(e.target) && !list.current?.contains(e.target)) close(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("touchstart", away, { passive: true });
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("touchstart", away); };
  }, [open]); // eslint-disable-line

  useEffect(() => {
    if (placed) list.current?.querySelector(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, placed]);

  const close = (refocus = true) => { setOpen(false); setPos(null); if (refocus) btn.current?.focus({ preventScroll: true }); };
  const choose = (o) => {
    if (!o) return;
    if (str(o.value) !== str(value)) onChange?.({ target: { value: str(o.value) } });
    close();
  };

  /* Type-ahead: letters typed quickly build a word; a pause starts over. */
  const jump = (ch) => {
    const now = Date.now();
    const t = typed.current;
    t.text = now - t.at > 700 ? ch : t.text + ch;
    t.at = now;
    const from = open ? active : Math.max(at, 0);
    const n = options.length;
    for (let k = 1; k <= n; k++) {
      const i = (from + (t.text.length > 1 ? k - 1 : k)) % n;
      if (String(options[i].label).toLowerCase().startsWith(t.text)) return i;
    }
    return -1;
  };

  const keys = (e) => {
    const last = options.length - 1;
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, last)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === "Home") { e.preventDefault(); setActive(0); }
    else if (e.key === "End") { e.preventDefault(); setActive(last); }
    else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); choose(options[active]); }
    else if (e.key === "Escape") { e.preventDefault(); close(); }
    else if (e.key === "Tab") close(false);
    else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const i = jump(e.key.toLowerCase());
      if (i >= 0) setActive(i);
    }
  };

  const btnKeys = (e) => {
    if (open) return;
    if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) { e.preventDefault(); setOpen(true); }
    else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const i = jump(e.key.toLowerCase());
      if (i >= 0 && i !== at) onChange?.({ target: { value: str(options[i].value) } });
    }
  };

  const root = typeof document !== "undefined" ? (box.current?.closest(".hm-page") || document.body) : null;

  return (
    <div ref={box} className={"hm-dd" + (open ? " hm-dd-open" : "") + (className ? " " + className : "")}>
      <button ref={btn} type="button" className="hm-dd-btn" disabled={disabled} tabIndex={tabIndex}
        aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? id : undefined} aria-label={ariaLabel}
        onClick={() => (open ? close() : setOpen(true))} onKeyDown={btnKeys}>
        <span className="hm-dd-val">{current ? current.label : ""}</span>
        <Icon n="chev" size={chev} className="hm-dd-chev" />
      </button>
      {placed && root && createPortal(
        <ul ref={list} id={id} role="listbox" tabIndex={-1} aria-label={ariaLabel}
          aria-activedescendant={`${id}-${active}`}
          className={"hm-dd-list" + (pos.up ? " hm-dd-up" : "")} onKeyDown={keys}
          style={{ left: pos.left, minWidth: pos.minWidth, top: pos.top, bottom: pos.bottom, maxHeight: pos.max }}>
          {options.map((o, i) => {
            const on = i === at;
            return (
              <li key={str(o.value)} id={`${id}-${i}`} data-i={i} role="option" aria-selected={on}
                className={(i === active ? "hm-dd-act" : "") + (on ? " hm-dd-on" : "")}
                onMouseMove={() => active !== i && setActive(i)}
                onMouseDown={(e) => e.preventDefault()} onClick={() => choose(o)}>
                <span>{o.label}</span>
                <i className="hm-dd-tick">{on && <Icon n="check" size={14} />}</i>
              </li>
            );
          })}
        </ul>,
        root,
      )}
    </div>
  );
}
