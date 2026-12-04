"use client";
/* ==========================================================================
   369 Mart — Account
   Sidebar: profile card · My Profile · My List · Delivery Address · Orders ·
   Ratings & reviews · Notifications ·
   Payments & rewards (369 Wallet, Loyalty points, Saved payments, Coupons & rewards, Refer & earn) ·
   Help & information (Help, About us, Legal information) · Sign out.
   The extras live in AccountExtras.jsx (+ accountStore.js, acx.css).

   Motion
   - page: sidebar slides in from the left, panel rises, menu items cascade
   - avatar: gradient ring draws once, initial pops
   - menu: one highlight pill glides to the active item (spring); icon bounces
   - section change: panel content slides in from below/above depending on
     menu order, panel height eases to the new content, title rolls
   - each section has its own entrance (cards cascade, rows slide, accordions
     open with height), empty states have animated illustrations
   - sign out: confirm dialog pops, then the page fades out
   ========================================================================== */
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useBrand } from "@/lib/brandClient";
import { openChat } from "./support";
import { Icon, OpenContext, QtyControl, Thumb, WishContext, money } from "./shared";
import Logo from "@/components/Logo";
import { NotifsSec, PaymentsSec, PointsSec, ReferSec, ReviewsSec, RewardsSec, WalletSec, useNotifications } from "./AccountExtras";
import { fmtPlaced } from "./orderState";
import AddressForm from "./AddressForm";
import { addressLines, phoneText } from "@/lib/address";
import { api } from "@/lib/api";
import { useAction, useResource } from "@/lib/useFetch";
import { useQuickOn } from "@/lib/delivery";
import { ContactModal, SetPasswordForm } from "@/components/signin/AddContact";
import { useDialog } from "@/lib/useDialog";

const MENU = [
  { key: "profile", label: "My Profile", icon: "user" },
  { key: "list", label: "My List", icon: "heart" },
  { key: "address", label: "Delivery Address", icon: "pin" },
  { key: "orders", label: "Orders", icon: "box" },
  { key: "reviews", label: "Ratings & reviews", icon: "star" },
  { key: "notifications", label: "Notifications", icon: "bell" },
  { group: "Payments & rewards" },
  { key: "wallet", label: "369 Wallet", icon: "wallet" },
  { key: "points", label: "Loyalty points", icon: "coin" },
  { key: "payments", label: "Saved payments", icon: "card" },
  { key: "rewards", label: "Coupons", icon: "ticket" },
  /* "Refer & earn" removed from the menu (4 Dec 2026): big shops don't
     offer it. The screen (ReferSec) and old invite links still work. */
  { group: "Help & information" },
  { key: "help", label: "Help", icon: "help" },
  { key: "about", label: "About us", icon: "info" },
  { key: "legal", label: "Legal information", icon: "legal" },
];
const ORDER = MENU.filter((m) => m.key).map((m) => m.key);
const TITLES = Object.fromEntries(MENU.filter((m) => m.key).map((m) => [m.key, m.label]));
export const ACCOUNT_SECTIONS = ORDER;

const STEPS = { quick: ["Placed", "Packed", "Out for delivery", "Delivered"], all: ["Placed", "Shipped", "Out for delivery", "Delivered"] };
const STEP_OF = { placed: 0, packed: 1, shipped: 1, out: 2, delivered: 3 };
/* Statuses with no step on the bar still get a proper word. */
const STATUS_WORDS = { returned: "Returned", refunded: "Refunded", cancelled: "Cancelled", delivered: "Delivered" };
const statusWord = (s) => STATUS_WORDS[s] || (s ? String(s).replace(/[_-]+/g, " ").replace(/^./, (c) => c.toUpperCase()) : "Processing");

/* ---------- panel with height easing + directional content swap ---------- */
function Panel({ k, dir, children }) {
  const inner = useRef(null);
  const [h, setH] = useState(null);
  useLayoutEffect(() => {
    if (!inner.current || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setH(inner.current.offsetHeight));
    ro.observe(inner.current);
    return () => ro.disconnect();
  }, []);
  return (
    <div className="ac-panel" style={h ? { height: h } : undefined}>
      <div ref={inner}>
        <div key={k} className={"ac-swap " + (dir < 0 ? "ac-from-top" : "ac-from-bottom")}>{children}</div>
      </div>
    </div>
  );
}

function Empty({ icon, title, text, action, onAction, tone = "" }) {
  return (
    <div className={"ac-empty " + tone}>
      <span className="ac-empty-art">
        <Icon n={icon} size={30} />
        {icon === "heart" && <><i className="ac-float f1" /><i className="ac-float f2" /><i className="ac-float f3" /></>}
      </span>
      <h3>{title}</h3>
      <p>{text}</p>
      {action && <button className="ac-primary" onClick={onAction}>{action}</button>}
    </div>
  );
}

/* ---------- sections ---------- */
/* Password (4 Dec 2026): optional - a code always signs in. "Set a password"
   when there is none, "Change password" (current one first) when there is. */
function PasswordCard() {
  const [has, setHas] = useState(null);
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(false);
  useEffect(() => {
    let live = true;
    fetch("/api/auth/me").then((r) => r.json()).then((d) => { if (live && d?.ok) setHas(!!d.hasPassword); }).catch(() => {});
    return () => { live = false; };
  }, []);
  if (has === null) return null;
  return (
    <div className="ac-card ac-password">
      <div className="ac-card-head">
        <div><h3>Password</h3>
          <p>{has ? "You can sign in with your password or a code." : "You sign in with a code. A password is optional."}</p></div>
        {done ? <span className="ac-saved-tag"><Icon n="check" size={14} />Saved</span>
          : <button type="button" className="ac-ghost" onClick={() => setOpen(true)}>{has ? "Change password" : "Set a password"}</button>}
      </div>
      {open && (
        <ContactModal onClose={() => setOpen(false)} label={has ? "Change password" : "Set a password"}>
          <div className="si-page si-embed">
            <h3>{has ? "Change password" : "Set a password"}</h3>
            <SetPasswordForm has={has} onSkip={() => setOpen(false)} skipLabel="Cancel"
              onDone={() => { setOpen(false); setHas(true); setDone(true); setTimeout(() => setDone(false), 2200); }} />
          </div>
        </ContactModal>
      )}
    </div>
  );
}

function ProfileSec({ user, onSave, onAddEmail, onAddPhone }) {
  const [form, setForm] = useState(user);
  const [edit, setEdit] = useState(false);
  const [saved, setSaved] = useState(false);
  const act = useAction();
  useEffect(() => { setForm(user); }, [user]);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  /* The screen used to say "Saved" and change nothing but its own state, so
     the edit was gone on reload. It is a write now, and a refusal - an email
     somebody else already uses - is a sentence the form can show. */
  const save = async (e) => {
    e.preventDefault();
    const answer = await act.run(async () => {
      const r = await api("/profile", { method: "PATCH", body: { name: form.name, email: form.email, phone: form.phone } });
      api.invalidate("/profile");
      return r;
    });
    if (!answer) return;
    onSave({ name: answer.name ?? form.name, email: answer.email ?? form.email, phone: answer.phone ?? form.phone });
    setEdit(false); setSaved(true);
    setTimeout(() => setSaved(false), 2200);
  };
  return (
    <form className="ac-card ac-profile" onSubmit={save}>
      <div className="ac-card-head">
        <div><h3>Personal details</h3><p>Used for deliveries and invoices.</p></div>
        {saved ? <span className="ac-saved-tag"><Icon n="check" size={14} />Saved</span>
          : !edit && <button type="button" className="ac-ghost" onClick={() => setEdit(true)}><Icon n="edit" size={15} />Edit</button>}
      </div>
      <div className="ac-fields">
        {[["name", "Full name", "user", "text"], ["email", "Email", "mail", "email"], ["phone", "Mobile number", "phone", "tel"]].map(([k, label, icon, type], i) => (
          <label key={k} className={"ac-field" + (edit ? " ac-editing" : "")} style={{ "--i": i }}>
            <span className="ac-field-label"><Icon n={icon} size={15} />{label}</span>
            <input type={type} value={form[k] || ""} onChange={set(k)} readOnly={!edit} placeholder={edit ? `Add ${label.toLowerCase()}` : "Not added"} />
          </label>
        ))}
      </div>
      {!edit && (
        <div className="ac-contact">
          {user.emailVerified && user.email
            ? <p className="si-verified"><Icon n="check" size={14} />E-mail checked: {user.email}</p>
            : onAddEmail && <p className="co-muted">No checked e-mail yet. <button type="button" className="co-link" onClick={onAddEmail}>Add e-mail</button> to get invoices and sign in with it.</p>}
          {user.needPhone && onAddPhone && (
            <p className="co-muted">No mobile number yet. <button type="button" className="co-link" onClick={onAddPhone}>Add mobile number</button> for order updates on WhatsApp.</p>
          )}
        </div>
      )}
      {act.error && <p className="co-error">{act.error.message}</p>}
      <div className={"ac-actions" + (edit ? " ac-show" : "")}>
        <div>
          <button type="button" className="ac-ghost" onClick={() => { setForm(user); setEdit(false); act.clearError(); }} tabIndex={edit ? 0 : -1}>Cancel</button>
          <button type="submit" className="ac-primary" disabled={act.busy} tabIndex={edit ? 0 : -1}>{act.busy ? "Saving…" : "Save changes"}</button>
        </div>
      </div>
    </form>
  );
}

function ListSec({ byId, cart, setQty, onBrowse }) {
  const wish = useContext(WishContext);
  const [leaving, setLeaving] = useState({});
  const open = useContext(OpenContext);
  const ids = wish ? [...wish.ids] : [];
  if (!ids.length) {
    return (
      <div className="ac-card">
        <Empty icon="heart" title="Your list is empty" text="Tap the heart on any product to save it here." action="Browse products" onAction={onBrowse} />
      </div>
    );
  }
  const remove = (id) => { setLeaving((l) => ({ ...l, [id]: true })); setTimeout(() => { wish.toggle(id); setLeaving((l) => { const n = { ...l }; delete n[id]; return n; }); }, 320); };
  return (
    <div className="ac-grid">
      {ids.filter((id) => byId[id]).map((id, i) => {
        const p = byId[id];
        return (
          <article key={id} className={"ac-wish" + (leaving[id] ? " ac-leaving" : "")} style={{ "--i": i }}>
            <div className="ac-wish-img">
              <button type="button" className="ac-wish-open" aria-label={`Open ${p.name}`} onClick={(e) => open?.(p, e.currentTarget.parentElement.getBoundingClientRect())}><Thumb p={p} /></button>
              <button className="ac-wish-heart" onClick={() => remove(id)} aria-label={`Remove ${p.name} from My List`}><Icon n="heartFill" size={18} /></button>
            </div>
            <b>{p.name}</b>
            <small>{p.unit}</small>
            <div className="ac-wish-foot">
              <span className="ac-price">{money(p.price)}{p.mrp ? <s>{money(p.mrp)}</s> : null}</span>
              {p.stock === 0 ? <span className="ac-muted">Sold out</span> : <QtyControl qty={cart[p.id] || 0} id={p.id} name={p.name} onChange={(n) => setQty(p.id, n)} />}
            </div>
          </article>
        );
      })}
    </div>
  );
}

function AddressSec({ addresses, onSaveAddress, formMeta, me, prefill, onPrefillUsed, onRemoveAddress, selected, onSelect, busy, error }) {
  /* The "new" form stays drawn while it folds away; every opening gets a fresh
     one (n), seeded from "use my location" when that is how we got here. */
  const [adding, setAdding] = useState(!!prefill);
  const [fresh, setFresh] = useState({ n: 0, init: prefill || undefined });
  const [editId, setEditId] = useState(null);
  const [askRemove, setAskRemove] = useState(null); // address id waiting for "Remove this address?"
  const dial = formMeta?.phone?.dial;
  const openNew = (init) => { setFresh((x) => ({ n: x.n + 1, init })); setAdding(true); setEditId(null); };
  useEffect(() => { if (prefill) openNew(prefill); }, [prefill?.key]); // eslint-disable-line
  const closeNew = () => { setAdding(false); onPrefillUsed?.(); };
  /* The shop mints the id and works out the icon; a locally invented id could
     never be ordered against. */
  const saveNew = async (body) => {
    const r = await onSaveAddress(null, body);
    if (!r?.error) closeNew();
    return r;
  };
  const saveEdit = (id) => async (body) => {
    const r = await onSaveAddress(id, body);
    if (!r?.error) setEditId(null);
    return r;
  };
  return (
    <div className="ac-stack">
      <button className={"ac-card ac-add" + (adding ? " ac-open" : "")} onClick={() => (adding ? closeNew() : openNew())} aria-expanded={adding}>
        <span className="ac-add-ic"><Icon n="plus" size={18} /></span>Add a new address
      </button>
      <div className={"ac-collapse" + (adding ? " ac-show" : "")}>
        <div inert={!adding}>
          {fresh.n > 0 && (
            <div className="ac-card ac-addr-edit">
              <AddressForm key={fresh.n} initial={fresh.init} meta={formMeta} me={me} onSave={saveNew} onCancel={closeNew} />
            </div>
          )}
        </div>
      </div>
      {error && <p className="co-error" key={error}>{error}</p>}
      {addresses.map((a, i) => {
        const on = selected?.id === a.id;
        if (editId === a.id) {
          return (
            <div key={a.id} className="ac-card ac-addr-edit">
              <AddressForm initial={a} meta={formMeta} me={me} onSave={saveEdit(a.id)} onCancel={() => setEditId(null)} saveLabel="Save changes" />
            </div>
          );
        }
        return (
          <div key={a.id} className={"ac-card ac-addr" + (on ? " ac-on" : "")} style={{ "--i": i }}>
            <span className="ac-addr-ic"><Icon n={a.icon || "pin"} size={18} /></span>
            <div className="ac-addr-txt af-lines">
              <b>{a.label}{on && <em>Default</em>}</b>
              {(a.name || a.phone) && <span className="af-who">{[a.name, phoneText(a.phone, dial)].filter(Boolean).join(" · ")}</span>}
              {addressLines(a).map((l) => <span key={l}>{l}</span>)}
            </div>
            {askRemove === a.id ? (
              <div className="ac-addr-act" role="group" aria-label="Remove this address?">
                <span className="ac-ask">Remove this address?</span>
                <button className="ac-link ac-danger" onClick={() => { setAskRemove(null); onRemoveAddress(a); }} disabled={busy} autoFocus>Yes, remove</button>
                <button className="ac-link" onClick={() => setAskRemove(null)}>Keep it</button>
              </div>
            ) : (
            <div className="ac-addr-act">
              <button className="ac-link" onClick={() => { setEditId(a.id); setAdding(false); }} disabled={busy}>Edit</button>
              {!on && <button className="ac-link" onClick={() => onSelect(a)} disabled={busy}>Set as default</button>}
              <button className="ac-link ac-danger" onClick={() => setAskRemove(a.id)} disabled={busy}>Remove</button>
            </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function OrdersSec({ orders, byId, onReorder, onTrack }) {
  const [tab, setTab] = useState("all");
  const [open, setOpen] = useState(orders[0]?.id);
  const [shown, setShown] = useState(20);
  useEffect(() => setShown(20), [tab]);
  const tabs = [["all", "All"], ["active", "Active"], ["delivered", "Delivered"], ["cancelled", "Cancelled"]];
  const list = orders.filter((o) => tab === "all" || (tab === "active" ? ["placed", "packed", "shipped", "out"].includes(o.status) : o.status === tab));
  return (
    <div className="ac-stack">
      <div className="ac-tabs" role="tablist" style={{ "--n": tabs.length, "--t": tabs.findIndex((t) => t[0] === tab) }}>
        <span className="ac-tabs-thumb" aria-hidden="true" />
        {tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      <div key={tab} className="ac-stack">
        {!list.length && <div className="ac-card"><Empty icon="box" title="No orders here" text="Orders you place will show up in this tab." /></div>}
        {list.slice(0, shown).map((o, i) => {
          const steps = STEPS[o.mode] || STEPS.quick;
          const at = STEP_OF[o.status] ?? -1;
          const isOpen = open === o.id;
          const cancelled = o.status === "cancelled";
          const label = cancelled ? "Cancelled" : o.status === "delivered" ? "Delivered" : o.status === "out" ? (o.eta ? `Arriving in ${o.eta}` : "Out for delivery") : at >= 0 ? steps[at] : statusWord(o.status);
          const fold = () => setOpen(isOpen ? null : o.id);
          /* Tapping the order opens its full page; the arrow still folds the
             card open here, as it always did. */
          const details = () => (onTrack ? onTrack(o) : fold());
          return (
            <article key={o.id} className={"ac-card ac-order" + (isOpen ? " ac-open" : "")} style={{ "--i": i }}>
              <div className="ac-order-top">
              <button className="ac-order-head" onClick={details} aria-label={`Order #${o.id}, ${label}. Open order details`}>
                <span className="ac-thumbs">
                  {o.items.slice(0, 3).map(([id]) => byId[id] && <span key={id} className="ac-thumb"><Thumb p={byId[id]} /></span>)}
                  {o.items.length > 3 && <span className="ac-thumb ac-more">+{o.items.length - 3}</span>}
                </span>
                <span className="ac-order-txt">
                  <b>{o.mode === "quick" ? <Icon n="bolt" size={13} className="hm-fill ac-q" /> : <Icon n="truck" size={14} className="ac-e" />}
                    Order #{o.id}{o.channel === "whatsapp" && <em className="ac-wa">via WhatsApp</em>}</b>
                  {o.group ? <small className="ac-part">Part {o.part} of {o.parts}{o.seller?.name ? ` · ${o.seller.name}` : ""}</small> : null}
                  <small>{fmtPlaced(o.at)} · {money(o.total)}</small>
                </span>
                <span className={"ac-status ac-s-" + o.status}>{label}</span>
              </button>
              <button className="ac-order-fold" onClick={fold} aria-expanded={isOpen}
                aria-label={isOpen ? "Hide the items" : "Show the items here"}>
                <Icon n="chev" size={18} className="ac-chev" />
              </button>
              </div>
              {!cancelled && at >= 0 && (
                <div className="ac-track" style={{ "--p": at / (steps.length - 1) }}>
                  <div className="ac-track-line"><i /></div>
                  {steps.map((s, k) => (
                    <span key={s} className={"ac-step" + (k <= at ? " ac-done" : "") + (k === at && o.status !== "delivered" ? " ac-now" : "")} style={{ "--k": k }}>
                      <i>{k <= at ? <Icon n="check" size={11} /> : null}</i>{s}
                    </span>
                  ))}
                </div>
              )}
              <div className={"ac-collapse" + (isOpen ? " ac-show" : "")}>
                <div>
                <div className="ac-order-body">
                  <ul>
                    {o.items.map(([id, q]) => byId[id] && (
                      <li key={id}><button type="button" className="ac-line" onClick={details} tabIndex={isOpen ? 0 : -1}>
                        <span className="ac-thumb"><Thumb p={byId[id]} /></span><span>{byId[id].name}<small> × {q}</small></span><b>{money(byId[id].price * q)}</b>
                      </button></li>
                    ))}
                  </ul>
                  <div className="ac-order-meta">
                    <span><small>Status</small>{o.eta || label}</span>
                    <span><small>Paid with</small>{o.pay || "—"}</span>
                    <span><small>Total</small><b>{money(o.total)}</b></span>
                  </div>
                  <div className="ac-order-act">
                    {onTrack && <button className="ac-ghost" onClick={() => onTrack(o)} tabIndex={isOpen ? 0 : -1}><Icon n={cancelled || o.status === "delivered" ? "note" : "pin"} size={15} />{cancelled || o.status === "delivered" ? "Order details" : "Track order"}</button>}
                    {o.status === "delivered" && <button className="ac-ghost" onClick={() => onTrack?.(o)} tabIndex={isOpen ? 0 : -1}><Icon n="star" size={15} />{o.rating ? "Rated " + o.rating.stars + "★" : "Rate order"}</button>}
                    <button className="ac-primary" onClick={(e) => onReorder(o, e.currentTarget)} tabIndex={isOpen ? 0 : -1}>Reorder</button>
                  </div>
                </div>
                </div>
              </div>
            </article>
          );
        })}
        {list.length > shown && (
          <button type="button" className="ac-showmore" onClick={() => setShown((n) => n + 20)}>Show more orders ({list.length - shown} more)</button>
        )}
      </div>
    </div>
  );
}

const FAQ = [
  ["How fast is Quick delivery?", "Quick orders are packed at a store near you and usually arrive in 10–20 minutes. The live timer on your order shows the exact estimate."],
  ["What is Express?", "Express covers electronics, home and office products shipped from our warehouse. Delivery takes 2–5 days depending on your pincode."],
  ["How do I cancel an order?", "Open Orders, choose the order and tap Cancel. Quick orders can be cancelled until they are packed; Express orders until they are shipped."],
  ["When will I get my refund?", "Refunds go back to the original payment method within 3–5 working days, or instantly for cash-on-delivery orders refunded to your wallet."],
  ["An item was missing or damaged", "Open the order within 48 hours of delivery, tap Get help and choose the item. We'll arrange a replacement or refund."],
];
function Accordion({ items }) {
  const [open, setOpen] = useState(0);
  return (
    <div className="ac-card ac-acc">
      {items.map(([q, a], i) => (
        <div key={q} className={"ac-acc-item" + (open === i ? " ac-open" : "")} style={{ "--i": i }}>
          <button onClick={() => setOpen(open === i ? -1 : i)} aria-expanded={open === i}>{q}<Icon n="chev" size={18} className="ac-chev" /></button>
          <div className={"ac-collapse" + (open === i ? " ac-show" : "")}><div><p>{a}</p></div></div>
        </div>
      ))}
    </div>
  );
}
/* Quick and Express switched off: one delivery, so the first three answers
   speak of it as one. */
const FAQ_ONE = [
  ["How fast is delivery?", "Your order is packed and sent to your address. The delivery time for your area is shown at checkout and on your order."],
  ["How do I cancel an order?", "Open Orders, choose the order and tap Cancel. An order can be cancelled until it is shipped."],
  ...FAQ.slice(3),
];

/* Help, About us and Legal information come from Odoo's Info pages
   (/369mart/account-info, 4 Dec 2026). The words below stay as the fallback
   while it loads or when Odoo has none. */
function useAccountInfo() {
  const { data } = useResource("/account-info");
  return data?.ok ? data : null;
}
function HelpSec() {
  const [q, setQ] = useState("");
  const one = !useQuickOn();
  const info = useAccountInfo();
  const faqs = info?.faqs?.length ? info.faqs : (one ? FAQ_ONE : FAQ);
  const hits = faqs.filter(([t, a]) => (t + a).toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="ac-stack">
      <div className="ac-card ac-help-search"><Icon n="search" size={18} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search help topics" aria-label="Search help topics" /></div>
      <div className="ac-help-quick">
        {/* Each one does what it says: the chat answers the first three, and
            Call support opens the Contact page with the shop's number. */}
        {[["box", "Track an order", () => openChat("Track my order")],
          ["cash", "Refund status", () => openChat("Refund status")],
          ["chat", "Chat with us", () => openChat()],
          ["phone", "Call support", () => { window.location.href = "/page/contact"; }]].map(([ic, l, go], i) => (
          <button key={l} className="ac-card ac-tile" style={{ "--i": i }} onClick={go}><span><Icon n={ic} size={20} /></span>{l}</button>
        ))}
      </div>
      {hits.length ? <Accordion key={q} items={hits} /> : <div className="ac-card"><Empty icon="help" title="No matching topics" text="Try a different word, or chat with us." /></div>}
    </div>
  );
}
function AboutSec() {
  const { name: shopName } = useBrand();
  const one = !useQuickOn();
  const about = useAccountInfo()?.about || {};
  return (
    <div className="ac-stack">
      <div className="ac-card ac-about">
        <div className="ac-about-hero"><span className="ac-about-logo"><Logo /></span><p>{about.tagline || (one ? "Computer parts and gear, delivered." : "Computer parts and gear. In minutes, or in days.")}</p></div>
        <div className="ac-about-stats">
          {(Array.isArray(about.boxes) ? about.boxes : (one ? [["2–5", "day delivery"], ["7 days", "support"]] : [["10–20", "min Quick delivery"], ["2–5", "day Express delivery"], ["7 days", "support"]])).map(([n, l], i) => (
            <span key={l} style={{ "--i": i }}><b>{n}</b>{l}</span>
          ))}
        </div>
        <p className="ac-about-copy">{about.text || (one
          ? `${shopName} brings everyday electricals, electronics, home and office products to your door.`
          : `${shopName} brings everyday electricals from neighbourhood stores to your door in minutes, and ships electronics, home and office products from our warehouse through Express.`)}</p>
      </div>
    </div>
  );
}
const LEGAL = [
  ["Terms of use", "The terms that apply when you browse, order and pay on {shop}.", "terms"],
  ["Privacy policy", "What we collect, why, how long we keep it and how to ask us to delete it.", "privacy"],
  ["Cancellation & refund policy", "When orders can be cancelled and how refunds are processed.", "cancellation-policy"],
  ["Shipping policy", "Delivery areas, timelines and charges.", "shipping-policy"],
  ["Grievance officer", "How to raise a complaint and our response timelines.", "grievance"],
];
function LegalSec() {
  const { name: shopName } = useBrand();
  const info = useAccountInfo();
  const rows = info?.legal?.length ? info.legal.map((p) => [p.title, p.summary, p.slug]) : LEGAL;
  return (
    <div className="ac-card ac-legal">
      {rows.map(([t, d, slug], i) => (
        <a key={t} href={"/page/" + slug} style={{ "--i": i }}>
          <span className="ac-legal-ic"><Icon n="legal" size={17} /></span>
          <span><b>{t}</b><small>{(d || "").replace("{shop}", shopName)}</small></span>
          <Icon n="right" size={16} className="ac-go" />
        </a>
      ))}
    </div>
  );
}

/* ---------- page ---------- */
export default function AccountPage({
  /* Nobody until /api/auth/me says who. This used to default to a made-up
     "Demo" / "abc", which is what a customer whose sign-in had expired saw
     instead of being asked to sign in again. */
  user: initialUser = null,
  section: initialSection = "list",
  byId, cart, setQty, addresses, onSaveAddress, addressForm, addrMe, addrPrefill, onPrefillUsed, onRemoveAddress, selectedAddress, onSelectAddress, addrBusy, addrError,
  orders = [], onBrowse, onReorder, onTrack, onSignOut,
  wallet = 0, walletOn = true, pointsOn = true, rewardsOn = true, onWallet, onNav, onSection, onAddEmail, onAddPhone,
}) {
  const { name: shopName } = useBrand();
  const [user, setUser] = useState(initialUser);
  useEffect(() => { if (initialUser) setUser(initialUser); }, [initialUser?.name, initialUser?.email, initialUser?.emailVerified, initialUser?.needPhone, initialUser?.phone]); // eslint-disable-line
  const [section, setSection] = useState(ORDER.includes(initialSection) ? initialSection : "list");
  const [toast, setToast] = useState(null);
  const toastT = useRef(null);
  const flash = (m) => { setToast(m); clearTimeout(toastT.current); toastT.current = setTimeout(() => setToast(null), 2200); };
  const { unread } = useNotifications(orders);
  const openProduct = useContext(OpenContext);
  const [dir, setDir] = useState(1);
  const [ind, setInd] = useState(null);
  const [confirm, setConfirm] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const nav = useRef(null);

  useLayoutEffect(() => {
    const place = () => {
      const el = nav.current?.querySelector(`[data-k="${section}"]`);
      if (el) setInd({ y: el.offsetTop, x: el.offsetLeft, h: el.offsetHeight, w: el.offsetWidth });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [section]);

  /* Sign-out box: focus inside, Tab kept inside, Escape closes, counted scroll lock. */
  const confirmBox = useDialog(confirm, () => setConfirm(false));
  /* "Checking your account…" should not spin forever. */
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (user) return undefined;
    setSlow(false);
    const t = setTimeout(() => setSlow(true), 12000);
    return () => clearTimeout(t);
  }, [user]);

  const go = (k) => {
    if (k === section) return;
    setDir(ORDER.indexOf(k) > ORDER.indexOf(section) ? 1 : -1);
    setSection(k);
    onSection?.(k);
    const el = nav.current?.querySelector(`[data-k="${k}"]`);
    el?.scrollIntoView?.({ block: "nearest", inline: "center", behavior: "smooth" });
  };
  /* Still asking who this is (the page sends a signed-out visitor to sign in
     on its own) - never an invented person in the meantime. */
  if (!user) {
    return (
      <div className="ac-page ac-waiting" aria-busy="true">
        {slow ? <>
          <p className="ac-wait" role="status">{typeof navigator !== "undefined" && navigator.onLine === false ? "You're offline. Check your connection." : "This is taking longer than usual."}</p>
          <p className="ac-wait-retry"><button type="button" className="ac-primary" onClick={() => window.location.reload()}>Try again</button></p>
        </> : (
          /* Shimmering shapes of the page, as big shops do, while the
             shop answers (4 Dec 2026). */
          <div className="ac-ghost-load" role="status" aria-label="Loading your account">
            <div className="ac-ghost-head"><i className="ac-ghost-av" /><span><i /><i /></span></div>
            <div className="ac-ghost-body">
              <div className="ac-ghost-nav">{Array.from({ length: 7 }, (_, k) => <i key={k} />)}</div>
              <div className="ac-ghost-main"><i /><i /><i /><i /></div>
            </div>
          </div>
        )}
      </div>
    );
  }
  const initial = (user.name || "?").trim()[0]?.toUpperCase();

  let body;
  if (section === "profile") body = <><ProfileSec user={user} onSave={(u) => setUser({ ...user, ...u })} onAddEmail={onAddEmail} onAddPhone={onAddPhone} /><PasswordCard /></>;
  else if (section === "list") body = <ListSec byId={byId} cart={cart} setQty={setQty} onBrowse={onBrowse} />;
  else if (section === "address") body = <AddressSec addresses={addresses} onSaveAddress={onSaveAddress} formMeta={addressForm} me={addrMe} prefill={addrPrefill} onPrefillUsed={onPrefillUsed} onRemoveAddress={onRemoveAddress} selected={selectedAddress} onSelect={onSelectAddress} busy={addrBusy} error={addrError} />;
  else if (section === "orders") body = <OrdersSec orders={orders} byId={byId} onReorder={onReorder} onTrack={onTrack} />;
  else if (section === "reviews") body = <ReviewsSec orders={orders} byId={byId} onOpen={openProduct} flash={flash} />;
  else if (section === "notifications") body = <NotifsSec orders={orders} onNav={onNav} goSection={go} />;
  else if (section === "wallet") body = walletOn ? <WalletSec onNav={onNav} /> : <ListSec byId={byId} cart={cart} setQty={setQty} onBrowse={onBrowse} />;
  else if (section === "points") body = pointsOn ? <PointsSec onNav={onNav} /> : <ListSec byId={byId} cart={cart} setQty={setQty} onBrowse={onBrowse} />;
  else if (section === "payments") body = <PaymentsSec flash={flash} />;
  else if (section === "rewards") body = rewardsOn ? <RewardsSec onNav={onNav} flash={flash} /> : <ListSec byId={byId} cart={cart} setQty={setQty} onBrowse={onBrowse} />;
  else if (section === "refer") body = <ListSec byId={byId} cart={cart} setQty={setQty} onBrowse={onBrowse} />;
  else if (section === "help") body = <HelpSec />;
  else if (section === "about") body = <AboutSec />;
  else body = <LegalSec />;

  return (
    <div className={"ac-page" + (leaving ? " ac-signing-out" : "")}>
      <aside className="ac-side">
        <div className="ac-me">
          <span className="ac-avatar"><i>{initial}</i></span>
          <span className="ac-me-txt"><b key={user.name}>{user.name}</b><small>{user.email || user.phone}</small></span>
        </div>
        <nav className="ac-nav" ref={nav} aria-label="Account">
          {ind && <span className="ac-ind" style={{ transform: `translate(${ind.x}px, ${ind.y}px)`, height: ind.h, width: ind.w }} aria-hidden="true" />}
          {MENU.filter((m) => (walletOn || m.key !== "wallet") && (pointsOn || m.key !== "points") && (rewardsOn || m.key !== "rewards")).map((m, i) => m.group ? (
            <p key={m.group} className="ac-group" style={{ "--i": i }}>{m.group}</p>
          ) : (
            <button key={m.key} data-k={m.key} className={section === m.key ? "ac-cur" : ""} aria-current={section === m.key ? "page" : undefined}
              style={{ "--i": i }} onClick={() => go(m.key)}>
              <span className="ac-nav-ic" key={section === m.key ? "on" : "off"}><Icon n={section === m.key && m.icon === "heart" ? "heartFill" : m.icon} size={19} /></span>
              {m.label}
              {m.key === "orders" && orders.some((o) => o.status === "out") && <em className="ac-live">Live</em>}
              {m.key === "notifications" && unread > 0 && <em className="ax-badge" key={unread}>{unread}</em>}
              {m.key === "wallet" && <em className="ax-navamt">{money(wallet)}</em>}
            </button>
          ))}
          <hr />
          <button className="ac-signout" style={{ "--i": MENU.length }} onClick={() => setConfirm(true)}>
            <span className="ac-nav-ic"><Icon n="logout" size={19} /></span>Sign out
          </button>
        </nav>
      </aside>

      <main className="ac-main">
        <h1 className="ac-title"><span key={section}>{TITLES[section]}</span></h1>
        <Panel k={section} dir={dir}>{body}</Panel>
      </main>

      <div className={"ot-toast ax-toast" + (toast ? " ot-show" : "")} role="status" aria-live="polite">{toast}</div>

      {confirm && (
        <div className="ac-modal-wrap" role="presentation" onClick={() => setConfirm(false)}>
          <div ref={confirmBox} className="ac-modal" role="dialog" aria-modal="true" aria-labelledby="ac-so" onClick={(e) => e.stopPropagation()}>
            <span className="ac-modal-ic"><Icon n="logout" size={24} /></span>
            <h3 id="ac-so">Sign out of {shopName}?</h3>
            <p>Your cart stays saved on this device.</p>
            <div>
              <button className="ac-ghost" onClick={() => setConfirm(false)} autoFocus>Stay signed in</button>
              <button className="ac-primary ac-danger-btn" onClick={() => { setConfirm(false); setLeaving(true); setTimeout(() => onSignOut?.(), 480); }}>Sign out</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
