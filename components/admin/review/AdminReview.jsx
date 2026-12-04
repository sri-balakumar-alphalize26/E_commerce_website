"use client";

/* Product review: the section of the admin console where a reviewer checks
   every new product before it goes in the shop.

   Looks and wording follow the agreed prototype (review-node-ui.html): plain
   shop words for sales staff (To check, Missing info, Question asked, Sent
   back, In shop), the "Fresh green" look from tokens.css, curvy corners, own
   dropdowns and modals. The Review room itself lives in ./ReviewRoom.

   The API is mart369_product_review/controllers/review_api.py; "/admin/review/..."
   here reaches Odoo's "/369mart/admin/review/..." through the /api/mart proxy. */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useBrand } from "@/lib/brandClient";
import { api } from "@/lib/api";
import { money } from "@/lib/money";
import { since, clock, dateShort } from "../format";
import ReviewRoom from "./ReviewRoom";
import "./tokens.css";
import "./review.css";

/* ------------------------------------------------------------ small helpers */

/* Odoo sends "YYYY-MM-DD HH:MM:SS" in UTC. */
const ts = (s) => (s ? Date.parse(String(s).replace(" ", "T") + "Z") : 0);
const ago = (s) => (s ? since(ts(s)) : "");
const at = (s) => (s ? clock(ts(s)) : "");
const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;

const STATE_LABEL = {
  pending: "To check", not_ready: "Missing info", doubt: "Question asked",
  rejected: "Sent back", live: "In shop", draft: "Not sent yet",
};
const Chip = ({ s }) => <span className={"rv-chip s-" + s}>{STATE_LABEL[s] || s}</span>;

const initials = (name = "") => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";
const Av = ({ name }) => <span className="rv-av" aria-hidden="true">{initials(name)}</span>;

/* useReviewMe: who am I for the review section.
   null while loading, false when the module is not installed or there is no
   access (404 / 403), else the /me answer. Pass pollMs to keep it fresh. */
export function useReviewMe(pollMs = 0) {
  const [me, setMe] = useState(null);
  useEffect(() => {
    let alive = true;
    const load = (fresh) => api("/admin/review/me", { fresh })
      .then((d) => { if (alive) setMe(d && d.ok !== false ? d : false); })
      .catch((e) => { if (alive && (e?.status === 404 || e?.status === 403)) setMe(false); });
    load(false);
    const t = pollMs ? setInterval(() => load(true), pollMs) : null;
    return () => { alive = false; if (t) clearInterval(t); };
  }, [pollMs]);
  return me;
}

/* A read that reloads when its path changes. */
function useRead(path, { pollMs = 0 } = {}) {
  const [s, setS] = useState({ data: null, error: null, loading: true });
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!path) return undefined;
    let alive = true;
    const go = (fresh) => {
      setS((x) => ({ ...x, loading: true }));
      api(path, { fresh })
        .then((data) => alive && setS({ data, error: null, loading: false }))
        .catch((error) => alive && setS((x) => ({ data: x.data, error, loading: false })));
    };
    go(n > 0);
    const t = pollMs ? setInterval(() => go(true), pollMs) : null;
    return () => { alive = false; if (t) clearInterval(t); };
  }, [path, n, pollMs]);
  return { ...s, reload: useCallback(() => setN((v) => v + 1), []) };
}

/* Our own dropdown, never the browser's. */
function Drop({ value, options, onChange, label }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const off = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", off);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", off); document.removeEventListener("keydown", esc); };
  }, [open]);
  const cur = options.find((o) => String(o[0]) === String(value)) || options[0];
  return (
    <div className="rv-dd" ref={ref}>
      <button type="button" className="rv-dd-btn" aria-haspopup="listbox" aria-expanded={open} aria-label={label}
        onClick={() => setOpen((v) => !v)}>
        {label && <small>{label}</small>}<b>{cur?.[1]}</b><span className="rv-dd-car">▾</span>
      </button>
      {open && (
        <div className="rv-dd-pop" role="listbox">
          {options.map(([v, l]) => (
            <button type="button" key={v} role="option" aria-selected={String(v) === String(value)}
              className={"rv-dd-o" + (String(v) === String(value) ? " on" : "")}
              onClick={() => { onChange(v); setOpen(false); }}>
              {l}{String(v) === String(value) && <span>✓</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* Our own modal, never window.confirm. */
function Modal({ title, children, onClose, foot, wide }) {
  useEffect(() => {
    const esc = (e) => { if (e.key === "Escape") onClose?.(); };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [onClose]);
  return (
    <div className="rv-layer" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div className={"rv-card rv-modal" + (wide ? " wide" : "")} role="dialog" aria-modal="true" aria-label={title}>
        <h3>{title}</h3>
        {children}
        {foot && <div className="rv-modal-foot">{foot}</div>}
      </div>
    </div>
  );
}

function Seg({ value, options, onChange }) {
  return (
    <div className="rv-seg" role="group">
      {options.map(([v, l]) => (
        <button type="button" key={v} className={String(v) === String(value) ? "on" : ""} onClick={() => onChange(v)}>{l}</button>
      ))}
    </div>
  );
}

function SearchBox({ value, onChange, placeholder }) {
  return (
    <label className="rv-search">
      <span aria-hidden="true">🔍</span>
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
      {value && <button type="button" onClick={() => onChange("")} aria-label="Clear search">×</button>}
    </label>
  );
}

const Problem = ({ error, onRetry }) => (
  <div className="rv-card rv-empty"><b>We could not reach the shop</b><span>{error?.message || "Try again in a moment."}</span>
    {onRetry && <button className="rv-btn rv-line" onClick={onRetry}>Try again</button>}</div>
);
const Nothing = ({ title, text }) => <div className="rv-card rv-empty"><b>{title}</b>{text && <span>{text}</span>}</div>;
const Loading = () => <div className="rv-card rv-empty"><span className="rv-spin" />Loading…</div>;

/* -------------------------------------------------------------- the section */

const TABS = [
  ["dashboard", "Dashboard"], ["products", "Products"], ["room", "Review room"],
  ["doubts", "Doubts"], ["published", "Published · undo"], ["report", "Report", "manager"], ["settings", "Settings", "owner"],
];

export function ReviewSection({ flash }) {
  const { name: shopName } = useBrand();
  const me = useReviewMe(60000);
  const [tab, setTabRaw] = useState("dashboard");
  const [room, setRoom] = useState({});
  const [welcome, setWelcome] = useState(false);
  const [flying, setFlying] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  const [saved, setSaved] = useState([]);          /* welcome items kept in the bell by "Later" */
  const [pops, setPops] = useState([]);            /* slide-in cards for new notices */
  const [bump, setBump] = useState(0);
  const bellRef = useRef(null);
  const seen = useRef(null);

  const notices = useRead("/admin/review/notices", { pollMs: 60000 });
  const rows = notices.data?.rows || [];
  const unread = (notices.data?.unread || 0) + saved.length;

  const setTab = useCallback((k) => { setTabRaw(k); if (typeof window !== "undefined") window.scrollTo({ top: 0 }); }, []);
  const openRoom = useCallback((args = {}) => { setRoom(args); setTabRaw("room"); }, []);

  /* New notices since last look slide in from the side. */
  useEffect(() => {
    if (!notices.data) return;
    const ids = new Set(rows.map((r) => r.id));
    if (seen.current) {
      const fresh = rows.filter((r) => !r.read && !seen.current.has(r.id)).slice(0, 3);
      if (fresh.length) {
        setPops((p) => [...fresh.map((r) => ({ key: "n" + r.id, ...r })), ...p].slice(0, 4));
        fresh.forEach((r) => setTimeout(() => setPops((p) => p.filter((x) => x.key !== "n" + r.id)), 6000));
      }
    }
    seen.current = ids;
  }, [notices.data]); // eslint-disable-line react-hooks/exhaustive-deps

  /* Browser tab title while in the section. */
  useEffect(() => {
    if (typeof document === "undefined") return undefined;
    const old = document.title;
    document.title = (unread ? `(${unread}) ` : "") + `Review · ${shopName}`;
    return () => { document.title = old; };
  }, [unread, shopName]);

  /* Welcome card on entering, and again after idle minutes. */
  const idleMin = me?.idleMinutes || 5;
  useEffect(() => { if (me) setWelcome(true); }, [!!me]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!me) return undefined;
    let t;
    const reset = () => { clearTimeout(t); t = setTimeout(() => setWelcome("idle"), idleMin * 60000); };
    const evs = ["mousemove", "keydown", "touchstart", "scroll"];
    evs.forEach((e) => window.addEventListener(e, reset, { passive: true }));
    reset();
    return () => { clearTimeout(t); evs.forEach((e) => window.removeEventListener(e, reset)); };
  }, [!!me, idleMin]); // eslint-disable-line react-hooks/exhaustive-deps

  const markRead = async () => {
    setSaved([]);
    if (!notices.data?.unread) return;
    try { await api("/admin/review/notices/read", { method: "POST", body: {} }); notices.reload(); } catch { /* shown next poll */ }
  };

  if (me === null) return <div className="rv rv-page"><Loading /></div>;
  if (me === false) return <div className="rv rv-page"><Nothing title="Product review is not open for you" text="Ask the shop's Owner to give you the Reviewer tick." /></div>;

  const tabs = TABS.filter(([, , need]) => !need || me[need]);
  const inRoom = tab === "room";

  return (
    <div className="rv rv-page">
      <div className="rv-top">
        {!inRoom && (
          <nav className="rv-subnav" aria-label="Product review">
            {tabs.map(([k, l]) => (
              <button key={k} type="button" className={tab === k ? "on" : ""}
                onClick={() => (k === "room" ? openRoom({}) : setTab(k))}>{l}</button>
            ))}
          </nav>
        )}
        <div className="rv-bellbox">
          <button ref={bellRef} type="button" className={"rv-bell" + (unread ? " alert" : "")} key={bump}
            aria-label={`Notices, ${unread} new`} onClick={() => setBellOpen((v) => !v)}>
            🔔{unread > 0 && <span className="rv-bell-n">{unread > 99 ? "99+" : unread}</span>}
          </button>
          {bellOpen && (
            <div className="rv-card rv-bellpop rv-in">
              <div className="rv-bellhead"><b>Notices</b>
                {unread > 0 && <button type="button" className="rv-link" onClick={markRead}>Mark all read</button>}</div>
              {saved.map((s, i) => (
                <button type="button" key={"s" + i} className="rv-note unread" onClick={() => { setBellOpen(false); setSaved((x) => x.filter((_, j) => j !== i)); s.go && (s.go === "room" ? openRoom({}) : setTab(s.go)); }}>
                  <span>{s.icon}</span><span><b>{s.title}</b><small>{s.sub} · saved for later</small></span>
                </button>
              ))}
              {rows.map((r) => (
                <button type="button" key={r.id} className={"rv-note" + (r.read ? "" : " unread")}
                  onClick={() => { setBellOpen(false); if (r.productId) openRoom({ startId: r.productId }); }}>
                  <span>{r.icon || "📦"}</span><span><b>{r.text}</b><small>{ago(r.at)}</small></span>
                </button>
              ))}
              {!rows.length && !saved.length && <div className="rv-hint">Nothing new. We'll tell you here when something comes in.</div>}
            </div>
          )}
        </div>
      </div>

      <div className="rv-pg" key={tab}>
        {tab === "dashboard" && <Dashboard me={me} go={setTab} openRoom={openRoom} />}
        {tab === "products" && <Products openRoom={openRoom} />}
        {tab === "room" && <ReviewRoom startId={room.startId} startMode={room.startMode} noteId={room.noteId}
          onBack={() => setTab("products")} flash={flash} me={me} />}
        {tab === "doubts" && <Doubts me={me} openRoom={openRoom} />}
        {tab === "published" && <Published me={me} flash={flash} openRoom={openRoom} />}
        {tab === "report" && me.manager && <Report />}
        {tab === "settings" && me.owner && <Settings flash={flash} />}
      </div>

      {welcome && (
        <Welcome me={me} idle={welcome === "idle"} idleMin={idleMin} waiting={notices.data?.waiting} flying={flying} bellRef={bellRef}
          onGo={(k) => { setWelcome(false); k === "room" ? openRoom({}) : setTab(k); }}
          onLater={(items) => {
            setFlying(true);
            setTimeout(() => {
              setWelcome(false); setFlying(false);
              setSaved((s) => [...items.filter((i) => !s.some((x) => x.title === i.title)), ...s]);
              setBump((b) => b + 1);
              flash?.("Saved in 🔔 for later");
            }, 450);
          }} />
      )}

      <div className="rv-pops" aria-live="polite">
        {pops.map((p) => (
          <button type="button" key={p.key} className="rv-card rv-pop"
            onClick={() => { setPops((x) => x.filter((y) => y.key !== p.key)); if (p.productId) openRoom({ startId: p.productId }); }}>
            <span>{p.icon || "📦"}</span><span><b>{p.text}</b><small>just now</small></span>
          </button>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------- welcome card */

function Welcome({ me, idle, idleMin, flying, bellRef, onGo, onLater }) {
  const { data } = useRead("/admin/review/dashboard");
  const cardRef = useRef(null);
  const [fly, setFly] = useState(null);
  const d = data || {};
  const items = [
    { icon: "⏳", title: plural(d.waiting ?? 0, "product") + " waiting" + (me.manager ? "" : " for you"), sub: "To check", go: "room" },
    ...(d.openQuestions ? [{ icon: "❓", title: plural(d.openQuestions, "question") + " still open", sub: "Waiting for the uploader", go: "doubts" }] : []),
    ...(d.notReady ? [{ icon: "🧩", title: plural(d.notReady, "product") + " missing info", sub: "Back with the uploader", go: "products" }] : []),
    ...(me.manager && d.team ? [{ icon: "👥", title: plural(d.team.filter((t) => t.checked).length, "reviewer") + " working today", sub: d.team.filter((t) => t.first).map((t) => `${t.name} since ${at(t.first)}`).join(" · ") || "Nobody has started yet", go: "dashboard" }] : []),
    { icon: "🎯", title: `Goal today: ${d.goalEach ?? 0} products`, sub: `${d.checked ?? 0} done so far · ${(d.doneToday ?? 0) + (d.waiting ?? 0)} today ÷ ${d.reviewers || 1} reviewers`, go: "dashboard" },
  ];
  useEffect(() => {
    if (!flying || !cardRef.current || !bellRef.current) return;
    const r = cardRef.current.getBoundingClientRect(), b = bellRef.current.getBoundingClientRect();
    setFly({ transform: `translate(${b.left + b.width / 2 - (r.left + r.width / 2)}px,${b.top + b.height / 2 - (r.top + r.height / 2)}px) scale(.05)`, opacity: 0 });
  }, [flying, bellRef]);
  return (
    <div className={"rv-layer" + (flying ? " fading" : "")}>
      <div ref={cardRef} className="rv-card rv-modal rv-welcome" style={fly || undefined} role="dialog" aria-modal="true" aria-label="Welcome back">
        <div className="rv-wh"><Av name={me.name} /><div>
          <div className="rv-wt">Welcome back{me.name ? ", " + me.name.split(" ")[0] : ""}</div>
          <div className="rv-hint">{idle ? `You've been away ${idleMin} min. Here's what's waiting now` : "Here's what needs you right now"}</div>
        </div></div>
        <div className="rv-wl-list">
          {items.map((i, k) => (
            <button type="button" key={i.title} className="rv-wl" style={{ animationDelay: `${0.1 + k * 0.08}s` }} onClick={() => onGo(i.go)}>
              <span className="rv-wl-ic">{i.icon}</span><span><b>{i.title}</b><small>{i.sub}</small></span><span className="rv-wl-go">›</span>
            </button>
          ))}
        </div>
        <div className="rv-row">
          <button type="button" className="rv-btn rv-line" style={{ flex: 1 }} onClick={() => onLater(items)}>Later</button>
          <button type="button" className="rv-btn rv-main rv-attn" style={{ flex: 2 }} onClick={() => onGo("room")}>Start reviewing →</button>
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- dashboard */

function Tile({ n, l, d, tone }) {
  return <div className="rv-card rv-tile"><div className="rv-tn" style={tone ? { color: tone } : undefined}>{n}</div><div className="rv-tl">{l}</div>{d && <div className="rv-td">{d}</div>}</div>;
}

function Dashboard({ me, go, openRoom }) {
  const { data, error, loading, reload } = useRead("/admin/review/dashboard", { pollMs: 60000 });
  const [view, setView] = useState(me.manager ? "team" : "mine");
  if (error && !data) return <Problem error={error} onRetry={reload} />;
  if (loading && !data) return <Loading />;
  const d = data;
  const goal = d.goalEach || 0;
  const pct = goal ? Math.min(100, Math.round((d.checked / goal) * 100)) : 100;
  return (
    <div className="rv-stack">
      {me.manager && <Seg value={view} onChange={setView} options={[["team", "Team today"], ["mine", "My day"]]} />}
      {view === "mine" ? (
        <>
          <div className="rv-card rv-goal">
            <div className="rv-goal-h"><b>Today's goal: {plural(goal, "product")}</b><span>{d.checked} done · {pct}%</span></div>
            <div className="rv-bar"><i style={{ width: pct + "%" }} /></div>
            <div className="rv-hint">Everything to check today ({d.doneToday + d.waiting}) shared equally between {plural(d.reviewers || 1, "reviewer")}.</div>
          </div>
          <div className="rv-tiles">
            <Tile n={d.checked} l="Checked by you today" />
            <Tile n={d.putInShop} l="Put in shop" tone="var(--rv-ok)" />
            <Tile n={d.asked} l="Questions asked" tone="var(--rv-warn)" />
            <Tile n={d.sentBack} l="Sent back" tone="var(--rv-bad)" />
            <Tile n={d.priceChanges} l="Info you fixed" />
            <Tile n={d.photoBad} l="Photos taken out" />
          </div>
          <div className="rv-row"><button type="button" className="rv-btn rv-main rv-attn" onClick={() => openRoom({})}>Start reviewing → {d.waiting} waiting</button></div>
        </>
      ) : (
        <>
          <div className="rv-tiles">
            <Tile n={d.waiting} l="To check" d={d.waiting ? "Waiting for a reviewer" : "All clear"} tone={d.waiting ? "var(--rv-warn)" : undefined} />
            <Tile n={d.doneToday} l="Checked today" />
            <Tile n={d.openQuestions} l="Questions open" />
            <Tile n={d.notReady} l="Missing info" />
            <Tile n={goal} l="Goal each" d={`${d.doneToday + d.waiting} ÷ ${plural(d.reviewers || 1, "reviewer")}`} />
          </div>
          <div className="rv-card">
            <h3 className="rv-h3">Each reviewer {me.manager && <button type="button" className="rv-link" onClick={() => go("report")}>Full report →</button>}</h3>
            {(d.team || []).length ? (
              <div className="rv-tablewrap"><table className="rv-table">
                <thead><tr><th>Reviewer</th><th className="num">Goal</th><th className="num">Checked</th><th className="num">In shop</th><th className="num">Asked</th><th className="num">Sent back</th><th>Started</th><th>Last</th></tr></thead>
                <tbody>{d.team.map((t, i) => (
                  <tr key={t.userId} style={{ animationDelay: Math.min(i * 35, 300) + "ms" }}>
                    <td><span className="rv-pr"><Av name={t.name} />{t.name}</span>
                      <div className="rv-bar sm"><i style={{ width: (goal ? Math.min(100, (t.checked / goal) * 100) : 0) + "%" }} /></div></td>
                    <td className="num">{goal}</td><td className="num">{t.checked}</td><td className="num">{t.putInShop}</td>
                    <td className="num">{t.asked}</td><td className="num">{t.sentBack}</td>
                    <td>{t.first ? at(t.first) : "—"}</td><td>{t.last ? ago(t.last) : "Not started"}</td>
                  </tr>))}</tbody>
              </table></div>
            ) : <div className="rv-hint">No reviewers yet. The Owner gives the Reviewer tick under Staff &amp; roles.</div>}
          </div>
        </>
      )}
    </div>
  );
}

/* ----------------------------------------------------------------- products */

const STATE_FILTERS = [["pending", "To check"], ["not_ready", "Missing info"], ["doubt", "Question asked"], ["rejected", "Sent back"], ["live", "In shop"], ["all", "All"]];
const TIME_FILTERS = [["", "Any time"], ["1", "Last hour"], ["24", "Today"], ["168", "This week"]];

function useDebounced(v, ms = 300) {
  const [d, setD] = useState(v);
  useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t); }, [v, ms]);
  return d;
}

function Thumb({ src }) {
  return <span className="rv-th" style={src ? { backgroundImage: `url(${src})` } : undefined} />;
}

function Products({ openRoom }) {
  const [state, setState] = useState("pending");
  const [hours, setHours] = useState("");
  const [term, setTerm] = useState("");
  const q = useDebounced(term.trim());
  const path = `/admin/review/queue?state=${state}&q=${encodeURIComponent(q)}&hours=${hours}`;
  const { data, error, loading, reload } = useRead(path);
  const rows = data?.rows || [];
  const counts = data?.counts || {};
  return (
    <div className="rv-stack">
      <div className="rv-filters">
        {STATE_FILTERS.map(([k, l]) => (
          <button type="button" key={k} className={"rv-fbtn" + (state === k ? " on" : "")} onClick={() => setState(k)}>
            {l}<span className="rv-fcount">{counts[k] ?? "·"}</span>
          </button>
        ))}
      </div>
      <div className="rv-toolbar">
        <Seg value={hours} onChange={setHours} options={TIME_FILTERS} />
        <SearchBox value={term} onChange={setTerm} placeholder="Product or uploader" />
      </div>
      <div className="rv-found">{data ? plural(data.found ?? rows.length, "product") + " found" : ""}{loading && data ? " · updating…" : ""}</div>
      {error && !data ? <Problem error={error} onRetry={reload} /> : loading && !data ? <Loading /> : !rows.length ? (
        <Nothing title="Nothing here" text={q ? "Try another name." : state === "pending" ? "Every product has been checked. Nice work." : "No products in this list."} />
      ) : (
        <div className="rv-card rv-tablewrap"><table className="rv-table click">
          <thead><tr><th>Product</th><th className="num">Price</th><th>Photos</th><th>Uploaded by</th><th>Sent</th><th>Status</th><th /></tr></thead>
          <tbody>{rows.map((r, i) => (
            <tr key={r.id} style={{ animationDelay: Math.min(i * 35, 300) + "ms" }} onClick={() => openRoom({ startId: r.id })}>
              <td><span className="rv-pr"><Thumb src={r.thumb} /><span><b>{r.name}</b>
                {r.newPhoto && <small className="rv-tag">New photo</small>}
                {!!r.missing?.length && <small className="rv-miss">{r.missing.join(" · ")}</small>}</span></span></td>
              <td className="num">{money(r.price)}</td><td>{r.photos}</td>
              <td><span className="rv-pr"><Av name={r.uploader} />{r.uploader}</span></td>
              <td>{ago(r.sentAt)}</td><td><Chip s={r.state} /></td>
              <td className="rv-go">›</td>
            </tr>))}</tbody>
        </table></div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------- doubts */

const NOTE_COLS = [["open", "Open", "Waiting for the uploader", "var(--rv-warn)"], ["answered", "Answered", "Uploader replied · re-check", "var(--rv-acc)"], ["cleared", "Cleared", "Done · kept 7 days", "var(--rv-mut)"]];

function Doubts({ openRoom }) {
  const [period, setPeriod] = useState("week");
  const [kind, setKind] = useState("all");
  const { data, error, loading, reload } = useRead(`/admin/review/notes?period=${period}&kind=${kind}`, { pollMs: 60000 });
  const sections = data?.sections || [];
  const item = (n) => (
    <div key={n.id} className={"rv-dq" + (n.status === "cleared" ? " done" : "")}>
      <div className="rv-pr"><Thumb src={n.productId ? `/web/image/product.template/${n.productId}/image_128` : ""} />
        <div className="rv-grow"><b>{n.product}</b><small>to {n.uploader} · {ago(n.at)}</small></div>
        <span className={"rv-chip " + (n.kind === "question" ? "s-doubt" : "s-rejected")}>{n.kind === "question" ? "❓ Question" : "↩ Sent back"}</span></div>
      {!!n.reasons.length && <div className="rv-chips">{n.reasons.map((r) => <span key={r} className="rv-chip s-pending">{r}</span>)}</div>}
      {n.note && <div className="rv-quote">“{n.note}”</div>}
      {n.answer && <div className="rv-answer">💬 <b>{n.answeredBy}</b>{n.answeredAt ? " · " + at(n.answeredAt) : ""}: {n.answer}</div>}
      {n.status === "open" && <button type="button" className="rv-btn rv-line sm" onClick={() => openRoom({ startId: n.productId, startMode: "answer", noteId: n.id })}>💬 Answer this</button>}
      {n.status === "answered" && <button type="button" className="rv-btn rv-main sm" onClick={() => openRoom({ startId: n.productId, startMode: "recheck", noteId: n.id })}>Re-check now</button>}
      {n.status === "cleared" && (
        <div className="rv-cleared">✅ {n.fixedItself && n.mine ? "You fixed it yourself" : n.clearedBy === "You" ? "Cleared by you" : "Cleared by " + n.clearedBy}{n.clearedAt ? " · " + at(n.clearedAt) : ""}</div>
      )}
    </div>
  );
  return (
    <div className="rv-stack">
      <div className="rv-toolbar">
        <Seg value={period} onChange={setPeriod} options={[["day", "Today"], ["week", "This week"], ["all", "All"]]} />
        <Drop label="Show" value={kind} onChange={setKind} options={[["all", "Questions and send-backs"], ["question", "Questions only"], ["send_back", "Send-backs only"]]} />
      </div>
      {error && !data ? <Problem error={error} onRetry={reload} /> : loading && !data ? <Loading /> : !sections.length ? (
        <Nothing title="No questions or send-backs" text="When someone asks a question or sends a product back, it shows here." />
      ) : sections.map((s) => (
        <div key={s.userId} className={"rv-card rv-sec" + (s.mine ? " mine" : "")}>
          <h3 className="rv-h3"><span className="rv-pr"><Av name={s.mine ? "You" : s.name} />{s.mine ? "My questions & send-backs" : `${s.name}'s questions & send-backs`}</span>
            <small>{s.counts.open} open · {s.counts.answered} answered · {s.counts.cleared} cleared</small></h3>
          <div className="rv-cols">
            {NOTE_COLS.map(([st, t, sub, col]) => {
              const list = s.items.filter((n) => n.status === st);
              return (
                <div key={st} className="rv-col">
                  <div><b style={{ color: col }}>{t} · {list.length}</b><small>{sub}</small></div>
                  {list.length ? list.map(item) : <small className="rv-hint">Nothing here</small>}
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

/* --------------------------------------------------------- published · undo */

const PUB_TIMES = [["1", "Last hour"], ["24", "Today"], ["48", "Last day"], ["168", "Last week"], ["720", "Last month"]];

function Published({ me, flash, openRoom }) {
  const [hours, setHours] = useState("24");
  const [user, setUser] = useState("");
  const [term, setTerm] = useState("");
  const [take, setTake] = useState(null);
  const { data, error, loading, reload } = useRead(`/admin/review/published?hours=${hours}&user=${user}`);
  const dash = useRead(me.manager ? "/admin/review/dashboard" : null);
  const people = [["", "Everyone"], ...((dash.data?.team || []).map((t) => [String(t.userId), t.name]))];
  const rows = (data?.rows || []).filter((r) => !term || r.name.toLowerCase().includes(term.toLowerCase()));
  return (
    <div className="rv-stack">
      <p className="rv-hint">Everything that went in the shop. If something is wrong, press <b>Take back</b>: it leaves the shop at once and goes back to To check, with your reason kept in its history.</p>
      <div className="rv-toolbar">
        <Seg value={hours} onChange={setHours} options={PUB_TIMES} />
        {me.manager && <Drop label="Put in shop by" value={user} onChange={setUser} options={people} />}
        <SearchBox value={term} onChange={setTerm} placeholder="Product name" />
      </div>
      <div className="rv-found">{data ? plural(rows.length, "product") + " found" : ""}</div>
      {error && !data ? <Problem error={error} onRetry={reload} /> : loading && !data ? <Loading /> : !rows.length ? (
        <Nothing title="Nothing put in shop in this time" text="Pick a longer time above." />
      ) : (
        <div className="rv-card rv-tablewrap"><table className="rv-table">
          <thead><tr><th>Product</th><th className="num">Price</th><th>Photos</th><th>Put in shop by</th><th>When</th><th /></tr></thead>
          <tbody>{rows.map((r, i) => (
            <tr key={r.id} style={{ animationDelay: Math.min(i * 35, 300) + "ms" }}>
              <td><button type="button" className="rv-pr rv-plain" onClick={() => openRoom({ startId: r.id })}><Thumb src={r.thumb} /><b>{r.name}</b></button></td>
              <td className="num">{money(r.price)}</td><td>{r.photos}</td>
              <td><span className="rv-pr"><Av name={r.publishedBy} />{r.publishedBy}</span></td>
              <td>{ago(r.publishedAt)}</td>
              <td><button type="button" className="rv-btn rv-bad sm" onClick={() => setTake(r)}>Take back</button></td>
            </tr>))}</tbody>
        </table></div>
      )}
      {take && <TakeBack row={take} onClose={() => setTake(null)} onDone={() => { setTake(null); flash?.(`"${take.name}" taken out of the shop`); reload(); }} />}
    </div>
  );
}

function TakeBack({ row, onClose, onDone }) {
  const [reason, setReason] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const go = async () => {
    if (!reason.trim()) { setErr("Say why, so the reviewer knows what to fix."); return; }
    setBusy(true); setErr("");
    try { await api(`/admin/review/item/${row.id}/take_back`, { method: "POST", body: { reason: reason.trim() } }); onDone(); }
    catch (e) { setErr(e.message || "That did not work."); setBusy(false); }
  };
  return (
    <Modal title={`Take back "${row.name}"?`} onClose={onClose} foot={<>
      <button type="button" className="rv-btn rv-line" onClick={onClose}>Cancel</button>
      <button type="button" className="rv-btn rv-bad" disabled={busy} onClick={go}>{busy ? "Taking back…" : "Take back"}</button></>}>
      <p className="rv-hint">It leaves the shop now and goes back to To check. Customers can't buy it until it is put in the shop again.</p>
      <label className="rv-lbl">Why? <span>(needed)</span>
        <textarea className="rv-ta" rows={3} autoFocus value={reason} onChange={(e) => { setReason(e.target.value); setErr(""); }} placeholder="e.g. Wrong price" />
      </label>
      {err && <div className="rv-err">{err}</div>}
    </Modal>
  );
}

/* ------------------------------------------------------------------- report */

const isoDay = (t) => new Date(t + 5.5 * 3600000).toISOString().slice(0, 10);

function Report() {
  const today = useMemo(() => isoDay(Date.now()), []);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [user, setUser] = useState("");
  const { data, error, loading, reload } = useRead(`/admin/review/report?from=${from}&to=${to}&user=${user}`);
  const people = data?.people || [];
  const quick = [["Today", 0], ["Last 7 days", 6], ["Last 30 days", 29]];
  return (
    <div className="rv-stack">
      <div className="rv-toolbar">
        <div className="rv-seg">{quick.map(([l, n]) => {
          const f = isoDay(Date.now() - n * 86400000);
          return <button type="button" key={l} className={from === f && to === today ? "on" : ""} onClick={() => { setFrom(f); setTo(today); }}>{l}</button>;
        })}</div>
        <label className="rv-date"><small>From</small><input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="rv-date"><small>To</small><input type="date" value={to} min={from} max={today} onChange={(e) => setTo(e.target.value)} /></label>
        <Drop label="Reviewer" value={user} onChange={setUser} options={[["", "Everyone"], ...people.map((p) => [String(p.userId), p.name])]} />
      </div>
      {error && !data ? <Problem error={error} onRetry={reload} /> : loading && !data ? <Loading /> : (
        <>
          <div className="rv-card rv-tablewrap"><table className="rv-table">
            <thead><tr><th>Reviewer</th><th className="num">Checked</th><th className="num">Put in shop</th><th className="num">Asked</th><th className="num">Sent back</th><th className="num">Info fixed</th><th className="num">Photos out</th></tr></thead>
            <tbody>{people.length ? people.map((p) => (
              <tr key={p.userId}><td><span className="rv-pr"><Av name={p.name} />{p.name}</span></td>
                <td className="num"><b>{p.checked}</b></td><td className="num">{p.putInShop}</td><td className="num">{p.asked}</td>
                <td className="num">{p.sentBack}</td><td className="num">{p.priceChanges}</td><td className="num">{p.photoBad}</td></tr>
            )) : <tr><td colSpan={7} className="rv-hint">Nothing was checked in these days.</td></tr>}</tbody>
          </table></div>
          <div className="rv-found">{plural(data.found || 0, "step")} in these days{data.found > 500 ? " · showing the newest 500" : ""}</div>
          {!!data.rows?.length && (
            <div className="rv-card rv-log">
              {data.rows.map((l) => (
                <div key={l.id} className="rv-logrow"><span className="rv-logt">{dateShort(ts(l.at))} {at(l.at)}</span>
                  <b>{l.who}</b><span>{l.label}</span><span className="rv-grow">{l.product}{l.detail ? " · " + l.detail : ""}</span></div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/* ----------------------------------------------------------------- settings */

const SWITCHES = [
  ["requirePrice", "Price check", "Price must be more than 0, and MRP (if set) higher than the price.", "₹"],
  ["requireImage", "Photo check", "At least 1 photo that is not taken out, and no more than the most allowed.", "🖼"],
  ["requireStock", "Stock check", "Must be in stock. Services and items with no stock count are skipped.", "📦"],
];

function Toggle({ on, onClick, label }) {
  return <button type="button" className={"rv-tg" + (on ? " on" : "")} aria-pressed={on} aria-label={label} onClick={onClick} />;
}

function Settings({ flash }) {
  const { data, error, loading, reload } = useRead("/admin/review/settings");
  const [s, setS] = useState(null);
  const [ask, setAsk] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (data?.settings) setS(data.settings); }, [data]);
  if (error && !data) return <Problem error={error} onRetry={reload} />;
  if ((loading && !data) || !s) return <Loading />;

  const save = async (patch, msg) => {
    setBusy(true);
    try {
      const r = await api("/admin/review/settings", { method: "POST", body: patch });
      setS(r.settings || { ...s, ...patch });
      flash?.(msg);
      setAsk(null);
    } catch (e) {
      flash?.(e.message || "That did not save.", "bad");
    } finally { setBusy(false); }
  };

  const askRequired = () => {
    const on = !s.required;
    setAsk({
      title: on ? "Turn on product review?" : "Turn off product review?",
      text: on ? "New products go in the shop only after a reviewer presses Put in shop. Products already in the shop stay there."
        : "New products go in the shop at once, as before. Nobody checks them first.",
      label: on ? "Turn on" : "Turn off", patch: { required: on },
      msg: on ? "Product review is on" : "Product review is off",
    });
  };
  const askSwitch = ([k, t]) => {
    const on = !s[k];
    setAsk({
      title: `Turn ${t} ${on ? "on" : "off"}?`,
      text: on ? "Products waiting that fail this check go back to the uploader. Products already in the shop stay there."
        : "Products held only by this check go to the reviewers.",
      label: `Turn ${on ? "on" : "off"}`, patch: { [k]: on }, msg: `${t} ${on ? "on" : "off"}`,
    });
  };

  return (
    <div className="rv-stack rv-narrow">
      <div className="rv-card rv-swrow big">
        <span className="rv-swic">🛡</span>
        <span className="rv-grow"><b>New products need a reviewer</b>
          <small>On: a new product goes in the shop only after a reviewer presses Put in shop. Off: new products go in the shop at once, as before.</small></span>
        <Toggle on={!!s.required} label="New products need a reviewer" onClick={askRequired} />
      </div>
      <div className={"rv-card" + (s.required ? "" : " rv-dim")}>
        <h3 className="rv-h3">Before a product reaches a reviewer</h3>
        <p className="rv-hint">A product that fails a check that is on stays with the uploader as Missing info, so reviewers only see products that are complete.</p>
        {SWITCHES.map((w) => (
          <div key={w[0]} className="rv-swrow">
            <span className="rv-swic">{w[3]}</span>
            <span className="rv-grow"><b>{w[1]}</b><small>{w[2]}</small></span>
            <Toggle on={!!s[w[0]]} label={w[1]} onClick={() => askSwitch(w)} />
          </div>
        ))}
      </div>
      <div className="rv-card rv-hint">Welcome card comes back after <b>{s.idleMinutes || 5} min</b> away · most photos per product: <b>{s.maxPhotos || 5}</b>.</div>
      {ask && (
        <Modal title={ask.title} onClose={() => !busy && setAsk(null)} foot={<>
          <button type="button" className="rv-btn rv-line" onClick={() => setAsk(null)} disabled={busy}>Cancel</button>
          <button type="button" className="rv-btn rv-main" disabled={busy} onClick={() => save(ask.patch, ask.msg)}>{busy ? "Saving…" : ask.label}</button></>}>
          <p className="rv-hint">{ask.text}</p>
        </Modal>
      )}
    </div>
  );
}
