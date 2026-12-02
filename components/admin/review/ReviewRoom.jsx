"use client";

/* Review room: one screen where a reviewer looks at an item's photos, checks
   its info and puts it in the shop (or asks a question / sends it back).
   Plain shop words only: the people using this are sales staff. */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import "./tokens.css";
import "./reviewRoom.css";

const LABELS = { draft: "Not sent yet", not_ready: "Missing info", pending: "To check", doubt: "Question asked", rejected: "Sent back", live: "In shop" };
const KINDS = [
  { v: "consu", t: "Item we keep in stock" },
  { v: "service", t: "Service (no item)" },
  { v: "combo", t: "Combo pack" },
];
const ASK_REASONS = ["Is the price right?", "Which size is it?", "Please add a clearer photo", "Is this the right item?", "How many in one pack?"];
const BACK_REASONS = ["Photo is blurry", "Wrong photo", "Need more photos", "Price is wrong", "Selling below buying price", "Wrong category", "Barcode is wrong", "Name is wrong", "Already in the shop"];
const QUICK_ANSWERS = ["Yes, it is right", "Fixed it now", "I added a new photo", "Please check again"];
const ZOOM = 2.5;
const PANE_W = 330;

const rupees = (n) => (n === null || n === undefined || n === "" ? "-" : "₹" + Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 }));
const when = (s) => {
  if (!s) return "";
  const d = new Date(String(s).replace(" ", "T") + "Z");
  return isNaN(d) ? s : d.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
};
const chipOf = (row) => (row.newPhoto ? "live" : row.state);
const isTyping = (el) => el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName));

/* ------------------------------------------------------------ small parts */

function Chip({ state }) {
  return <span className={`rv-chip s-${state}`}>{LABELS[state] || state}</span>;
}

/* Our own dropdown with search, so it looks the same everywhere. */
function Picker({ value, options, onChange, placeholder = "Pick one", err }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(0);
  const [pos, setPos] = useState(null);
  const btn = useRef(null);
  const pop = useRef(null);
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? options.filter((o) => o.name.toLowerCase().includes(s)) : options;
  }, [q, options]);
  const cur = options.find((o) => o.id === value);

  const place = useCallback(() => {
    const r = btn.current.getBoundingClientRect();
    const below = innerHeight - r.bottom - 12, above = r.top - 12;
    const up = below < 220 && above > below;
    const room = Math.max(120, (up ? above : below) - 50);
    const w = Math.max(r.width, 220);
    setPos({ left: Math.max(8, Math.min(r.left, innerWidth - w - 8)), width: w, h: Math.min(260, room), top: up ? undefined : r.bottom + 4, bottom: up ? innerHeight - r.top + 4 : undefined });
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (!pop.current?.contains(e.target) && !btn.current?.contains(e.target)) setOpen(false); };
    const re = () => place();
    document.addEventListener("mousedown", away);
    addEventListener("resize", re);
    addEventListener("scroll", re, true);
    return () => { document.removeEventListener("mousedown", away); removeEventListener("resize", re); removeEventListener("scroll", re, true); };
  }, [open, place]);

  const pick = (o) => { onChange(o.id); setOpen(false); btn.current?.focus(); };
  const key = (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => Math.min(list.length - 1, h + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(0, h - 1)); }
    else if (e.key === "Enter") { e.preventDefault(); if (list[hi]) pick(list[hi]); }
    else if (e.key === "Escape") { e.stopPropagation(); setOpen(false); btn.current?.focus(); }
  };

  return (
    <div className={`rr-dd${open ? " open" : ""}${err ? " err" : ""}`}>
      <button type="button" ref={btn} className="rr-ddb" aria-haspopup="listbox" aria-expanded={open}
        onClick={() => { if (!open) { place(); setQ(""); setHi(0); } setOpen(!open); }}>
        <span>{cur ? cur.name : placeholder}</span><i>▾</i>
      </button>
      {open && pos && (
        <div ref={pop} className="rr-ddp" style={{ left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom }} onKeyDown={key}>
          {options.length > 6 && <input autoFocus placeholder="Type to find…" value={q} onChange={(e) => { setQ(e.target.value); setHi(0); }} aria-label="Find" />}
          <div className="rr-ddl" role="listbox" style={{ maxHeight: pos.h }}>
            {list.map((o, i) => (
              <button type="button" key={o.id} role="option" aria-selected={o.id === value}
                className={`rr-ddo${o.id === value ? " sel" : ""}${i === hi ? " hi" : ""}`}
                onMouseEnter={() => setHi(i)} onClick={() => pick(o)}>{o.name}</button>
            ))}
            {!list.length && <div className="rr-none">Nothing matches</div>}
          </div>
        </div>
      )}
    </div>
  );
}

function Modal({ children, onClose }) {
  useEffect(() => {
    const k = (e) => { if (e.key === "Escape") onClose(); };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="rr-modal rv-in" role="dialog" aria-modal="true" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="rv-card">{children}</div>
    </div>
  );
}

function ConfirmBox({ m, onClose }) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal onClose={onClose}>
      <h3>{m.title}</h3>
      <p>{m.text}</p>
      <div className="rr-mbtn">
        <button className="rv-btn rv-line" onClick={onClose}>{m.no || "Not now"}</button>
        <button className={`rv-btn ${m.tone || "rv-main"}`} disabled={busy} autoFocus
          onClick={async () => { setBusy(true); try { await m.onYes(); } finally { onClose(); } }}>{m.yes}</button>
      </div>
    </Modal>
  );
}

/* Ask a question / Send back: pick one or more reasons, add words if wanted. */
function ReasonBox({ kind, uploader, onSend, onClose }) {
  const ask = kind === "ask";
  const all = ask ? ASK_REASONS : BACK_REASONS;
  const [on, setOn] = useState([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const flip = (r) => setOn((o) => (o.includes(r) ? o.filter((x) => x !== r) : [...o, r]));
  const said = [...on, note.trim()].filter(Boolean).join(" · ");
  return (
    <Modal onClose={onClose}>
      <h3>{ask ? "❓ Ask a question" : "↩ Send back"}</h3>
      <p>{ask ? "Pick what you want to know. The item waits until they answer." : "Pick what is wrong. It goes back so they can fix it."}</p>
      <div className="rr-pills">
        {all.map((r) => <button key={r} type="button" className={on.includes(r) ? "on" : ""} aria-pressed={on.includes(r)} onClick={() => flip(r)}>{r}</button>)}
      </div>
      <textarea rows={3} placeholder="Anything else? (you can leave this empty)" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Your words" />
      <div className="rr-prev"><b>{uploader || "The uploader"} will see:</b> {said || <span className="rr-mut">pick at least one reason or write something</span>}</div>
      <div className="rr-mbtn">
        <button className="rv-btn rv-line" onClick={onClose}>Cancel</button>
        <button className={`rv-btn ${ask ? "rv-warn" : "rv-bad"}`} disabled={!said || busy}
          onClick={async () => { setBusy(true); const ok = await onSend(on, note.trim()); setBusy(false); if (ok) onClose(); }}>
          {ask ? "Send question" : "Send back"}
        </button>
      </div>
    </Modal>
  );
}

/* --------------------------------------------------------------- the room */

export default function ReviewRoom({ startId, startMode, noteId, onBack, flash, me = {} }) {
  const [rows, setRows] = useState([]);
  const [counts, setCounts] = useState({});
  const [q, setQ] = useState("");
  const [curId, setCurId] = useState(startId || null);
  const [item, setItem] = useState(null);
  const [loadErr, setLoadErr] = useState("");
  const [idx, setIdx] = useState(0);
  const [tab, setTab] = useState("d");
  const [tip, setTip] = useState(true);
  const [form, setForm] = useState({});
  const [errs, setErrs] = useState({});
  const [modal, setModal] = useState(null);
  const [toast, setToast] = useState("");
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [zoom, setZoom] = useState(null);
  const bodyRef = useRef(null);
  const bigRef = useRef(null);
  const toastT = useRef(0);

  const say = useCallback((text) => {
    if (flash) { flash(text); return; }
    clearTimeout(toastT.current);
    setToast(text);
    toastT.current = setTimeout(() => setToast(""), 2600);
  }, [flash]);
  useEffect(() => () => clearTimeout(toastT.current), []);

  /* ---- data */
  const loadQueue = useCallback(async (text = q) => {
    try {
      const d = await api(`/admin/review/queue?state=all&q=${encodeURIComponent(text)}`, { fresh: true });
      setRows(d.rows || []);
      setCounts(d.counts || {});
      return d.rows || [];
    } catch (e) { say(e.message); return []; }
  }, [q, say]);

  const fillForm = (d) => {
    const f = d.fields || {};
    setForm({ price: f.price ?? "", cost: f.cost ?? "", categId: f.categId, type: f.type, ref: f.ref || "", barcode: f.barcode || "", uomId: f.uomId, taxIds: f.taxIds || [] });
    setErrs({});
  };

  const loadItem = useCallback(async (id, keepIdx) => {
    if (!id) return null;
    try {
      const d = await api(`/admin/review/item/${id}?lists=1`, { fresh: true });
      setItem(d);
      setLoadErr("");
      fillForm(d);
      if (!keepIdx) setIdx(0);
      return d;
    } catch (e) { setLoadErr(e.message); setItem(null); return null; }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      loadQueue(q).then((list) => { if (!curId && list.length) setCurId(list[0].id); });
    }, q ? 250 : 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  useEffect(() => { if (curId) { setTab("d"); setAnswer(""); loadItem(curId); } }, [curId, loadItem]);

  /* ---- what we know about the open item */
  const card = item ? { ...item, ...(item.card || {}) } : null;
  const newPhoto = !!card?.newPhoto;
  const photos = useMemo(() => {
    if (!item) return [];
    const list = [{ key: "main", id: null, url: item.mainPhoto, status: "good", main: true, locked: true, name: "Main photo" }];
    (item.photos || []).forEach((p) => list.push({ ...p, key: p.id, locked: newPhoto && p.status === "good" && p.active }));
    return list;
  }, [item, newPhoto]);
  const photo = photos[Math.min(idx, photos.length - 1)];
  const todo = photos.filter((p) => p.status === "todo").length;
  const kept = photos.filter((p) => p.status === "good").length;
  const removed = photos.filter((p) => p.status === "bad").length;
  const checkable = photos.filter((p) => !p.main && !p.locked).length;
  const photosDone = todo === 0;
  const infoDone = !!item?.infoOk || newPhoto;
  const ready = photosDone && infoDone;
  const step = !photosDone ? 1 : !infoDone ? 2 : 3;
  const live = card?.state === "live";

  const note = (item?.notes || []).find((n) => n.id === noteId);
  const here = curId === startId;
  const answering = here && startMode === "answer" && note && note.status === "open";
  const fixMine = answering && note.mine;
  const recheck = here && startMode === "recheck" && note;

  const pos = rows.findIndex((r) => r.id === curId);
  const go = useCallback((d) => {
    const n = pos + d;
    if (n >= 0 && n < rows.length) setCurId(rows[n].id);
  }, [pos, rows]);

  /* ---- actions */
  const after = async (d, keepIdx = true) => {
    if (d && d.ok !== false && d.fields) { setItem(d); fillForm(d); }
    const fresh = await loadItem(curId, keepIdx);
    loadQueue();
    return fresh;
  };

  const mark = async (status) => {
    if (!photo || busy) return;
    if (photo.main) { say(status === "bad" ? "The main photo always shows. Tap ★ Show first on another photo to swap it." : "The main photo is already shown first"); return; }
    if (photo.locked) { say("🔒 This photo is already in the shop"); return; }
    setBusy(true);
    try {
      await api(`/admin/review/item/${curId}/photo/${photo.id}`, { method: "POST", body: { status } });
      const d = await after(null);
      if (d && status !== "first") {
        const list = [null, ...(d.photos || [])];
        let next = -1;
        for (let k = 1; k <= list.length; k++) {
          const j = (idx + k) % list.length;
          if (list[j] && list[j].status === "todo") { next = j; break; }
        }
        if (next >= 0) setIdx(next);
        else say("✓ Photos done · now check the info");
      }
      if (status === "first") { setIdx(0); say("★ This photo now shows first"); }
      if (status === "back") say("↩ Photo is back in use");
    } catch (e) { say(e.message); }
    setBusy(false);
  };

  const sendInfo = async () => {
    setBusy(true);
    setErrs({});
    try {
      const body = { ...form, price: form.price === "" ? null : Number(form.price), cost: form.cost === "" ? 0 : Number(form.cost) };
      await api(`/admin/review/item/${curId}/fields`, { method: "POST", body });
      await api(`/admin/review/item/${curId}/info_ok`, { method: "POST", body: { ok: true } });
      await after(null);
      say("👍 Info checked · now tap Put in shop");
    } catch (e) {
      if (e.field) setErrs({ [e.field]: e.message });
      else say(e.message);
    }
    setBusy(false);
  };

  const infoOk = () => {
    const old = Number(item.fields?.price) || 0;
    const price = Number(form.price);
    const cost = Number(form.cost) || 0;
    const checks = [];
    if (old > 0 && price > 0 && Math.abs(price - old) / old > 0.3) checks.push({ title: "Big price change", text: `The selling price goes from ${rupees(old)} to ${rupees(price)}. Is that right?`, yes: "Yes, it is right" });
    if (price > 0 && cost > 0 && price < cost) checks.push({ title: "Selling below buying price", text: `You sell at ${rupees(price)} but buy at ${rupees(cost)}. The shop loses money on each one. Keep it?`, yes: "Yes, keep it", tone: "rv-warn" });
    const run = (i) => {
      if (i >= checks.length) return sendInfo();
      setModal({ kind: "confirm", ...checks[i], no: "Let me fix it", onYes: () => setTimeout(() => run(i + 1), 0) });
      return null;
    };
    run(0);
  };

  const action = async (name, body = {}) => {
    try {
      await api(`/admin/review/item/${curId}/${name}`, { method: "POST", body });
      await after(null);
      return true;
    } catch (e) { say(e.message); return false; }
  };

  const putInShop = () => {
    if (!ready) { say(!photosDone ? "Look at the photos first" : "Check the info first"); return; }
    setModal({
      kind: "confirm",
      title: newPhoto ? "Update the shop?" : "Put this in the shop?",
      text: `Customers will see ${card.name} with ${kept} good photo${kept === 1 ? "" : "s"}. Bad photos stay hidden.`,
      yes: newPhoto ? "✓ Update shop" : "✓ Put in shop",
      onYes: async () => {
        if (await action("put_in_shop")) {
          say(newPhoto ? "✓ Shop updated" : `✓ ${card.name} is in the shop`);
          const i = rows.findIndex((r) => r.id === curId);
          const next = rows.slice(i + 1).find((r) => r.state === "pending") || rows.find((r) => r.state === "pending" && r.id !== curId);
          if (next) setCurId(next.id);
        }
      },
    });
  };

  const sendAnswer = async () => {
    if (!fixMine && !answer.trim()) { say("Write your answer first"); return; }
    setBusy(true);
    try {
      await api(`/admin/review/note/${note.id}/answer`, { method: "POST", body: { answer: fixMine ? "" : answer.trim() } });
      await after(null);
      setAnswer("");
      say(fixMine ? "✓ Marked as fixed" : "💬 Answer sent");
    } catch (e) { say(e.message); }
    setBusy(false);
  };

  /* ---- keys: ← → items, ↑ ↓ photos, A good, R bad */
  useEffect(() => {
    const k = (e) => {
      if (modal || isTyping(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "ArrowLeft") { e.preventDefault(); go(-1); }
      else if (e.key === "ArrowRight") { e.preventDefault(); go(1); }
      else if (e.key === "ArrowUp") { e.preventDefault(); setIdx((i) => Math.max(0, i - 1)); }
      else if (e.key === "ArrowDown") { e.preventDefault(); setIdx((i) => Math.min(photos.length - 1, i + 1)); }
      else if (e.key === "a" || e.key === "A") mark("good");
      else if (e.key === "r" || e.key === "R") mark(photo?.status === "bad" ? "back" : "bad");
    };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  });

  /* ---- hover zoom like the shop's product page */
  const onZoom = (e) => {
    if (!matchMedia("(hover: hover) and (pointer: fine)").matches || matchMedia("(max-width: 980px)").matches) return;
    const img = e.currentTarget, r = img.getBoundingClientRect(), br = bigRef.current.getBoundingClientRect();
    const paneH = bodyRef.current?.clientHeight || 400;
    const lw = Math.min(1, PANE_W / ZOOM / r.width), lh = Math.min(1, paneH / ZOOM / r.height);
    const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    const lx = Math.min(1 - lw, Math.max(0, x - lw / 2)), ly = Math.min(1 - lh, Math.max(0, y - lh / 2));
    setZoom({
      lens: { left: r.left - br.left + lx * r.width, top: r.top - br.top + ly * r.height, width: lw * r.width, height: lh * r.height },
      bg: { backgroundImage: `url("${img.currentSrc || img.src}")`, backgroundSize: `${r.width * ZOOM}px ${r.height * ZOOM}px`, backgroundPosition: `${-lx * r.width * ZOOM}px ${-ly * r.height * ZOOM}px` },
    });
  };

  const set = (k, v) => { setForm((f) => ({ ...f, [k]: v })); setErrs((x) => ({ ...x, [k]: undefined })); };
  const lists = item?.lists || { categories: [], uoms: [], taxes: [] };
  const problems = item?.problems || [];
  const nWaiting = counts.pending ?? rows.filter((r) => r.state === "pending").length;

  const instruction = answering
    ? (fixMine ? "Fix what you asked about, then tap ✓ Done, it is fixed." : `Read ${note.raisedBy}'s question, then write your answer below.`)
    : live && !newPhoto ? "This item is already in the shop."
    : step === 1 ? (newPhoto ? "Look at the new photos. Tap 👍 Good photo or 👎 Bad photo." : "Look at each photo. Tap 👍 Good photo or 👎 Bad photo.")
    : step === 2 ? "Check the info below. Fix anything wrong, then tap Info looks right 👍."
    : newPhoto ? "All set. Tap ✓ Update shop." : "All set. Tap ✓ Put in shop.";

  const mainLabel = newPhoto ? "✓ Update shop" : "✓ Put in shop";
  const waitLabel = !photosDone ? "Look at the photos first" : "Check the info first";

  const field = (k, label, input) => (
    <>
      <label htmlFor={`rr-${k}`}>{label}</label>
      {input}
      {errs[k] && <div className="rr-ferr" role="alert">{errs[k]}</div>}
    </>
  );

  /* ------------------------------------------------------------------ view */
  return (
    <div className="rv rr">
      <div className="rr-bar">
        <button className="rv-btn rv-line" style={{ padding: "7px 10px" }} onClick={onBack}>← Products</button>
        <div className="rr-nav">
          <button onClick={() => go(-1)} disabled={pos <= 0} aria-label="Previous item">‹ Back</button>
          <span>{pos >= 0 ? `Item ${pos + 1} of ${rows.length}` : rows.length ? `${rows.length} items` : ""}</span>
          <button onClick={() => go(1)} disabled={pos < 0 || pos >= rows.length - 1} aria-label="Next item">Next ›</button>
        </div>
        <span className="rr-mut">{me.name ? `Checking as ${me.name}` : ""}</span>
      </div>
      {tip && (
        <div className="rr-tip"><span>💡</span>
          <span><b>3 easy steps:</b> ① say if each photo is good or bad &nbsp;② check the info &nbsp;③ tap <b>Put in shop</b>. Not sure? Tap <b>Ask a question</b>.</span>
          <button aria-label="Hide tip" onClick={() => setTip(false)}>×</button>
        </div>
      )}

      <div className="rr-body" ref={bodyRef}>
        {/* LEFT: items to check */}
        <aside className="rr-q">
          <div className="rr-qhd">Items to check <span>· {nWaiting} waiting</span></div>
          <input className="rr-qs" placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search items to check" />
          <div className="rr-ql">
            {rows.map((r) => (
              <button key={r.id} className={`rr-qi${r.id === curId ? " on" : ""}`} onClick={() => setCurId(r.id)} aria-current={r.id === curId}>
                <img src={r.thumb} alt="" loading="lazy" />
                <div><b title={r.name}>{r.name}</b><Chip state={chipOf(r)} />{r.newPhoto && <small>+ new photo</small>}</div>
              </button>
            ))}
            {!rows.length && <div className="rr-none">{q ? "Nothing matches your search" : "Nothing to check right now 🎉"}</div>}
          </div>
        </aside>

        {/* MIDDLE: the photo */}
        <div className="rr-mid">
          {photo ? (
            <>
              <span className="rr-ptag">
                Photo {idx + 1} of {photos.length}{photo.main ? " · main" : ""}
                {photo.locked && !photo.main ? " · 🔒 in shop" : photo.status === "bad" ? " · 👎 bad" : photo.status === "good" && !photo.main ? " · 👍 good" : photo.status === "todo" ? " · to check" : ""}
              </span>
              <div className="rr-stage">
                <div className={`rr-big${photo.status === "bad" ? " bad" : ""}`} ref={bigRef}>
                  <img key={photo.url} src={photo.url} alt={photo.name || card?.name || "Photo"} onMouseMove={onZoom} onMouseLeave={() => setZoom(null)} />
                  {zoom && <span className="rr-lens" style={zoom.lens} />}
                </div>
              </div>
              <div className="rr-thumbs">
                <span>Photos of this item</span>
                {photos.map((p, i) => (
                  <div key={p.key} style={{ position: "relative" }}>
                    <button className={`rr-th${i === idx ? " on" : ""}${p.status === "bad" ? " bad" : ""}`} onClick={() => setIdx(i)} aria-label={`Photo ${i + 1}`}>
                      <img src={p.url} alt="" loading="lazy" /><span className="n">{i + 1}</span>
                      {p.locked && !p.main ? <span className="mk" style={{ background: "var(--rv-bar)" }}>🔒</span>
                        : p.status === "good" ? <span className="mk" style={{ background: "var(--rv-ok)" }}>✓</span>
                        : p.status === "bad" ? <span className="mk" style={{ background: "var(--rv-bad)" }}>✕</span> : null}
                      {!p.main && !p.locked && (
                        <span className={`x${p.status === "bad" ? " back" : ""}`} role="button" tabIndex={-1}
                          title={p.status === "bad" ? "Use this photo again" : "Bad photo"}
                          onClick={(e) => { e.stopPropagation(); setIdx(i); api(`/admin/review/item/${curId}/photo/${p.id}`, { method: "POST", body: { status: p.status === "bad" ? "back" : "bad" } }).then(() => after(null)).catch((er) => say(er.message)); }}>
                          {p.status === "bad" ? "↩" : "✕"}
                        </span>
                      )}
                    </button>
                  </div>
                ))}
              </div>
              <div className="rr-pact">
                <button className="rv-btn rv-main" disabled={busy || photo.locked || photo.status === "good"} onClick={() => mark("good")}>👍 Good photo <kbd>A</kbd></button>
                {photo.status === "bad"
                  ? <button className="rv-btn rv-line" disabled={busy} onClick={() => mark("back")}>↩ Use this photo again <kbd>R</kbd></button>
                  : <button className="rv-btn rv-bad solid" disabled={busy || photo.locked} onClick={() => mark("bad")}>👎 Bad photo <kbd>R</kbd></button>}
                <button className="rv-btn rv-line" disabled={busy || photo.main || photo.status === "bad"} title="Make this the first photo customers see" onClick={() => mark("first")}>★ Show first</button>
              </div>
            </>
          ) : (
            <div className="rr-stage"><div className="rr-none">{loadErr || (curId ? "Loading…" : "Pick an item on the left")}</div></div>
          )}
        </div>

        {/* RIGHT: details */}
        <aside className="rr-side">
          <div className="rr-tabs" role="tablist">
            <button role="tab" aria-selected={tab === "d"} className={tab === "d" ? "on" : ""} onClick={() => setTab("d")}>Details</button>
            <button role="tab" aria-selected={tab === "h"} className={tab === "h" ? "on" : ""} onClick={() => setTab("h")}>History</button>
          </div>

          {card && tab === "d" && (
            <div className="rr-sec">
              {answering && (
                <div className="rr-q-box">
                  <b>{note.kind === "reject" ? "↩ Sent back" : "❓ Question"} from {note.raisedBy}</b>
                  {note.reasons.length > 0 && <div className="rr-pills">{note.reasons.map((r) => <span key={r} className="rv-chip s-doubt">{r}</span>)}</div>}
                  {note.note && <div>“{note.note}”</div>}
                  <span className="rr-mut">{when(note.at)}</span>
                </div>
              )}
              {recheck && (
                <div className="rr-q-box re">
                  <b>🔁 Re-check</b>
                  <div><span className="rr-mut">You asked:</span> {[...note.reasons, note.note].filter(Boolean).join(" · ")}</div>
                  {note.answer && <div className="rr-ans"><b>{note.answeredBy || "They"}:</b> {note.answer}</div>}
                </div>
              )}

              <div>
                <div className="rr-name">{card.name}</div>
                <div className="rr-sub">
                  <Chip state={chipOf(card)} />
                  {newPhoto && <span className="rv-chip s-draft">+ new photo</span>}
                  <span className="rv-chip s-pending">Step {Math.min(step, 3)} of 3</span>
                </div>
                {card.uploader && <div className="rr-mut" style={{ marginTop: 4 }}>Added by {card.uploader}{card.sentAt ? ` · ${when(card.sentAt)}` : ""}</div>}
              </div>

              <div className="rr-steps" aria-label="Steps">
                {["Photos", "Info", newPhoto ? "Update" : "Put in shop"].map((t, i) => (
                  <FragmentStep key={t} last={i === 2} cls={step > i + 1 ? "done" : step === i + 1 ? "now" : ""} n={step > i + 1 ? "✓" : i + 1} t={t} />
                ))}
              </div>
              <div className="rr-do">{instruction}</div>

              <section className="rr-card">
                <h4>① Look at photos {photosDone && <em>✓ done</em>}</h4>
                <div className="rr-bar2"><div style={{ width: `${checkable ? ((checkable - todo) / checkable) * 100 : 100}%` }} /></div>
                <div className="rr-mut">{kept} kept · {removed} removed · {todo} to check</div>
                {newPhoto && <div className="rr-mut">🔒 Photos already in the shop stay. Only the new ones need a look.</div>}
              </section>

              <section className={`rr-card${photosDone ? "" : " locked"}`} inert={!photosDone} aria-disabled={!photosDone}>
                <h4>② Check info {!photosDone ? <em>🔒</em> : infoDone && <em>✓ done</em>}</h4>
                {!photosDone ? <div className="rr-mut">Do the step above first</div> : newPhoto ? (
                  <div className="rr-mut">Only new photos changed, so the info is fine as it is.</div>
                ) : (
                  <>
                    {problems.map((p) => <div key={p} className="rr-warn">⚠ {p}</div>)}
                    <div className="rr-fr">
                      {field("price", "Selling price", <input id="rr-price" type="number" min="0" step="0.01" inputMode="decimal" className={errs.price ? "err" : ""} value={form.price} onChange={(e) => set("price", e.target.value)} />)}
                      {field("cost", "Buying price", <input id="rr-cost" type="number" min="0" step="0.01" inputMode="decimal" className={errs.cost ? "err" : ""} value={form.cost} onChange={(e) => set("cost", e.target.value)} />)}
                      {field("categId", "Category", <Picker value={form.categId} options={lists.categories || []} onChange={(v) => set("categId", v)} placeholder="Pick a category" err={errs.categId} />)}
                      {field("type", "Kind of item", <Picker value={form.type} options={KINDS.map((k) => ({ id: k.v, name: k.t }))} onChange={(v) => set("type", v)} err={errs.type} />)}
                      {field("ref", "Shop code", <input id="rr-ref" className={errs.ref ? "err" : ""} value={form.ref} onChange={(e) => set("ref", e.target.value)} />)}
                      {field("barcode", "Barcode", <input id="rr-barcode" inputMode="numeric" className={errs.barcode ? "err" : ""} value={form.barcode} onChange={(e) => set("barcode", e.target.value)} />)}
                      {field("uomId", "Sold as", <Picker value={form.uomId} options={lists.uoms || []} onChange={(v) => set("uomId", v)} placeholder="Pick one" err={errs.uomId} />)}
                      {field("taxIds", "Tax (GST)", (
                        <div className="rr-taxes">
                          {(lists.taxes || []).map((t) => {
                            const on = (form.taxIds || []).includes(t.id);
                            return <button key={t.id} type="button" className={on ? "on" : ""} aria-pressed={on} onClick={() => set("taxIds", on ? form.taxIds.filter((x) => x !== t.id) : [...(form.taxIds || []), t.id])}>{t.name}</button>;
                          })}
                          {!(lists.taxes || []).length && <span className="rr-mut">No taxes set up</span>}
                        </div>
                      ))}
                      <label>In stock</label>
                      <div className="rr-ro">{item.fields?.inStock ?? "-"}</div>
                    </div>
                    <button className={`rv-btn ${infoDone ? "rv-line" : "rv-main"}`} disabled={busy} onClick={infoOk}>
                      {infoDone ? "Save changes · info looks right 👍" : "Info looks right 👍"}
                    </button>
                  </>
                )}
              </section>

              {answering && !fixMine && (
                <section className="rr-card">
                  <h4>③ Your answer to {note.raisedBy}</h4>
                  <div className="rr-pills">{QUICK_ANSWERS.map((a) => <button key={a} type="button" onClick={() => setAnswer(a)}>{a}</button>)}</div>
                  <textarea rows={3} value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder="Write your answer…" aria-label="Your answer" />
                  <div className="rr-mut">Answering as {me.name || "you"}</div>
                </section>
              )}
            </div>
          )}

          {card && tab === "h" && (
            <div className="rr-sec rr-log">
              <h5>Questions and send-backs</h5>
              {(item.notes || []).map((n) => (
                <div key={n.id}>
                  <span><b>{n.kind === "reject" ? "↩" : "❓"} {n.raisedBy}</b> <span className={`rv-chip ${n.status === "open" ? "s-doubt" : "s-live"}`}>{n.status === "open" ? "Waiting" : n.status === "answered" ? "Answered" : "Done"}</span></span>
                  {n.reasons.length > 0 && <span>{n.reasons.join(" · ")}</span>}
                  {n.note && <span>“{n.note}”</span>}
                  {n.answer && <span className="rr-ans"><b>{n.answeredBy}:</b> {n.answer}</span>}
                  {n.clearedBy && <span className="rr-mut">{n.fixedItself ? "Fixed by themselves" : `Closed by ${n.clearedBy}`}</span>}
                  <time>{when(n.at)}</time>
                </div>
              ))}
              {!(item.notes || []).length && <span className="rr-mut">None yet</span>}
              <h5>What happened</h5>
              {(item.history || []).map((h, i) => (
                <div key={h.id || i}>
                  <span><b>{h.who}</b> · {h.label}</span>
                  {h.detail && <span className="rr-mut">{h.detail}</span>}
                  <time>{when(h.at)}</time>
                </div>
              ))}
              {!(item.history || []).length && <span className="rr-mut">Nothing yet</span>}
            </div>
          )}

          {card && (
            <div className="rr-acts">
              {answering ? (
                <button className="rv-btn rv-main" disabled={busy || (!fixMine && !answer.trim())} onClick={sendAnswer}>{fixMine ? "✓ Done, it is fixed" : "💬 Send answer"}</button>
              ) : (
                <button className={`rv-btn ${ready && !(live && !newPhoto) ? "rv-main" : "wait"}`} aria-disabled={!ready} disabled={busy || (live && !newPhoto)} onClick={putInShop}>
                  {live && !newPhoto ? "✓ In shop" : ready ? mainLabel : waitLabel}
                </button>
              )}
              <button className="rv-btn rv-warn" disabled={busy} onClick={() => setModal({ kind: "ask" })}>❓ Ask a question</button>
              <button className="rv-btn rv-bad" disabled={busy} onClick={() => setModal({ kind: "back" })}>↩ Send back</button>
            </div>
          )}
        </aside>

        {zoom && <div className="rr-zpane" style={zoom.bg}><b>Zoom ×{ZOOM}</b></div>}
      </div>

      {modal?.kind === "confirm" && <ConfirmBox m={modal} onClose={() => setModal(null)} />}
      {(modal?.kind === "ask" || modal?.kind === "back") && (
        <ReasonBox kind={modal.kind} uploader={card?.uploader} onClose={() => setModal(null)}
          onSend={async (reasons, text) => {
            const ok = await action(modal.kind === "ask" ? "ask" : "send_back", { reasons, note: text });
            if (ok) say(modal.kind === "ask" ? "❓ Question sent" : "↩ Sent back");
            return ok;
          }} />
      )}
      {toast && <div className="rr-toast" role="status">{toast}</div>}
    </div>
  );
}

function FragmentStep({ cls, n, t, last }) {
  return (
    <>
      <div className={`rr-step ${cls}`}><i>{n}</i>{t}</div>
      {!last && <hr />}
    </>
  );
}
