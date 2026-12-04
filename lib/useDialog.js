"use client";
/* One way for every pop-up, sheet and drawer in the shop to behave:
   focus moves inside when it opens, Tab stays inside, Escape closes it,
   focus goes back to what opened it, and the page behind does not scroll.

   Scroll lock is counted, so closing one of two open layers keeps the page
   locked until the last one closes (the old code removed `ls-lock` outright).

   const ref = useDialog(open, onClose);   <div ref={ref} role="dialog" aria-modal="true">
   Pass { lock: false } for a panel that should not lock the page, and
   { escape: false } when the caller handles Escape itself. */

import { useEffect, useRef } from "react";

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

let locks = 0;
const stack = [];

export function lockScroll() {
  if (typeof document === "undefined") return () => {};
  locks += 1;
  document.documentElement.classList.add("ls-lock");
  let done = false;
  return () => {
    if (done) return;
    done = true;
    locks = Math.max(0, locks - 1);
    if (!locks) document.documentElement.classList.remove("ls-lock");
  };
}

export function useDialog(open, onClose, { lock = true, escape = true } = {}) {
  const ref = useRef(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (!open) return undefined;
    const before = document.activeElement;
    const unlock = lock ? lockScroll() : () => {};
    const me = {};
    stack.push(me);
    const box = () => ref.current;
    const items = () => [...(box()?.querySelectorAll(FOCUSABLE) || [])].filter((el) => el.offsetParent !== null || el === document.activeElement);

    const t = setTimeout(() => {
      const el = box();
      if (el && !el.contains(document.activeElement)) {
        const first = el.querySelector("[autofocus]") || items()[0];
        if (first) first.focus({ preventScroll: true });
        else { el.tabIndex = -1; el.focus({ preventScroll: true }); }
      }
    }, 30);

    const onKey = (e) => {
      if (stack[stack.length - 1] !== me) return;   // only the top layer answers
      if (e.key === "Escape" && escape) { e.stopPropagation(); close.current?.(); return; }
      if (e.key !== "Tab") return;
      const list = items();
      if (!list.length) { e.preventDefault(); return; }
      const first = list[0], last = list[list.length - 1];
      if (e.shiftKey && (document.activeElement === first || !box()?.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (document.activeElement === last || !box()?.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      clearTimeout(t);
      document.removeEventListener("keydown", onKey, true);
      const i = stack.indexOf(me);
      if (i >= 0) stack.splice(i, 1);
      unlock();
      if (before && typeof before.focus === "function" && document.contains(before)) before.focus({ preventScroll: true });
    };
  }, [open, lock, escape]);

  return ref;
}
