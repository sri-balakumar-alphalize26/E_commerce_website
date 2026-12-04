"use client";
/* ==========================================================================
   369 Mart — Checkout & payment   (/checkout)
   Progress: Cart ✓ — Address — Slot — Payment — Done (line fills as you go)
   1 Delivery address  saved addresses (animated radio), add a new one inline
   2 Delivery slot     Quick: now or a scheduled slot · Express: standard / priority
   3 Payment           369 Wallet toggle · UPI apps or UPI ID (verify) · cards
                       (saved card + new card with a live card that flips for CVV)
                       · net banking · cash on delivery
   Right: order summary (items, bill, savings) with the Pay button.
   Pay → sheet: approve in UPI app (countdown ring) · bank OTP (6 boxes) ·
   bank redirect · placing order → success burst → receipt printer.
   Failure: red cross draws, card shakes, retry or change method.
   ========================================================================== */
import { useEffect, useMemo, useRef, useState } from "react";
import { useBrand } from "@/lib/brandClient";
import { createPortal } from "react-dom";
import { Icon, Thumb, money } from "./shared";
import AddressForm from "./AddressForm";
import Dropdown from "./Dropdown";
import { addressLines, addressText, phoneText } from "@/lib/address";
import { Amount, CouponCodeBox, computeBill, useBill, useRules } from "./Cart";
import { useRemote } from "./accountStore";
import { BANKS, BRAND_LABEL, UPI_APPS, newOrderId } from "./payment";
import { EARN_WHEN, pointsText, pointsWhy } from "./points";
import { api } from "@/lib/api";
import { AddEmailBox, AddPhoneBox, ContactModal } from "@/components/signin/AddContact";
import { useAction, useResource } from "@/lib/useFetch";
import { useDialog } from "@/lib/useDialog";

const PRIORITY_FEE = 49;

/* The cart collects these as toggles and a note; the order keeps one line of
   text, because that is what gets printed on a picking slip. */
const INSTRUCTION_WORDS = { nocall: "Avoid calling", nobell: "Don't ring the bell", pet: "Pet at home" };
function instructionLine(instructions) {
  if (!instructions || typeof instructions !== "object") return instructions || "";
  const said = Object.entries(INSTRUCTION_WORDS).filter(([k]) => instructions[k]).map(([, w]) => w);
  const note = (instructions.note || "").trim();
  return [...said, note].filter(Boolean).join(" · ");
}
/* A gateway's code in plain words. Anything not listed keeps the shop's own
   message, or a general line. */
const PAY_WORDS = {
  declined: "Your bank declined this payment.",
  insufficient_funds: "There wasn't enough money in the account.",
  expired: "The payment request ran out of time.",
  timeout: "The payment request ran out of time.",
  cancelled: "The payment was cancelled.",
  canceled: "The payment was cancelled.",
  authentication_failed: "Your bank couldn't confirm it was you.",
  invalid_vpa: "That UPI ID wasn't found. Please check it.",
  limit_exceeded: "This is over your bank's daily limit.",
  card_expired: "This card has expired.",
  network: "We lost touch with your bank. Please try again.",
};
function payMessage(r) {
  const code = String(r?.code || r?.reason || r?.state_code || "").toLowerCase();
  if (PAY_WORDS[code]) return PAY_WORDS[code];
  return r?.error || r?.message || "Your payment didn't go through. No money was taken for this try.";
}
/* Where checkout was, kept for a refresh: per basket, for this tab only. */
const keepKey = (cart) => "369mart.checkout.at." + JSON.stringify(Object.keys(cart || {}).sort().map((k) => [k, cart[k]]));
function readKept(cart) {
  try { return JSON.parse(sessionStorage.getItem(keepKey(cart)) || "null"); } catch (e) { return null; }
}
const reduced = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/* ---------------- slots ----------------

   The windows come from the shop, where an operator sets them: what each chip
   says, which hours it covers, what it costs and how many orders it can take.
   `/slots` hands back exactly the shape this page draws, already filtered to
   the ones open right now - a "Today, 6 - 8 PM" is gone from the list after
   six, and a full window stops being offered, neither of which a clock in the
   browser can know.

   The clock version is kept as the fallback, for the first paint and for a
   shop that cannot be reached. It is the wrong answer in the small ways just
   listed, but an empty slot step is the wrong answer in every way. */
function useClockSlots() {
  return useMemo(() => {
    const now = new Date();
    const day = (n) => { const d = new Date(now); d.setDate(d.getDate() + n); return d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" }); };
    const quick = [{ key: "now", top: "Now", sub: "10–20 min", label: "Arriving in 10–20 mins" }];
    if (now.getHours() < 17) quick.push({ key: "eve", top: "Today", sub: "6 – 8 PM", label: "Today, 6 – 8 PM" });
    quick.push({ key: "tm", top: "Tomorrow", sub: "8 – 10 AM", label: `${day(1)}, 8 – 10 AM` });
    quick.push({ key: "te", top: "Tomorrow", sub: "6 – 8 PM", label: `${day(1)}, 6 – 8 PM` });
    const all = [
      { key: "std", top: "Standard", sub: `By ${day(3)}`, label: `Arrives by ${day(3)}`, fee: 0 },
      { key: "pri", top: "Priority", sub: `By ${day(1)}`, label: `Arrives by ${day(1)}`, fee: PRIORITY_FEE },
    ];
    return { quick, all };
  }, []);
}

function useSlots() {
  const { data, reload } = useResource("/slots");
  const clock = useClockSlots();
  const out = useMemo(() => {
    /* Until the shop answers: the clock chips, so the step is not empty on
       the first paint. Once it has answered, only the slots set up in the
       backend (13 Nov 2026) - none when the company has slots switched off
       ("on": false), and none for a storefront with no slots of its own.
       Picking a slot is optional either way. */
    if (!data) return { ...clock, off: false };
    if (data.on === false) return { quick: [], all: [], off: true };
    return { quick: data.quick || [], all: data.all || [], off: false, fromShop: true };
  }, [data, clock]);
  return useMemo(() => ({ ...out, reload }), [out]); // eslint-disable-line
}

/* ---------------- building blocks ---------------- */
/* A finished step is a button back to it: Cart leaves for the cart, Address
   and Slot open their step. The step on screen and later ones stay plain. */
function Progress({ step, onGo }) {
  const labels = ["Cart", "Address", "Slot", "Payment"];
  return (
    <ol className="co-progress" style={{ "--p": Math.min(step, 3) / 3 }} aria-label="Checkout progress">
      <i className="co-progress-line" aria-hidden="true"><b /></i>
      {labels.map((l, k) => {
        const inner = <><span className="co-dot">{k < step ? <Icon n="check" size={12} /> : k + 1}</span>{l}</>;
        return (
          <li key={l} className={k < step ? "co-done" : k === step ? "co-now" : ""} aria-current={k === step ? "step" : undefined}>
            {k < step && onGo ? <button type="button" className="co-progress-go" onClick={() => onGo(k)} aria-label={`Back to ${l}`}>{inner}</button> : inner}
          </li>
        );
      })}
    </ol>
  );
}

function Step({ n, title, open, done, summary, onEdit, children, icon }) {
  return (
    <section className={"co-card co-step" + (open ? " co-open" : "") + (done ? " co-isdone" : "")} style={{ "--n": n }}>
      <header className="co-step-head">
        <span className="co-step-n">{done && !open ? <Icon n="check" size={14} /> : <Icon n={icon} size={16} />}</span>
        <div className="co-step-title">
          <h2>{title}</h2>
          {!open && summary && <p key={summary}>{summary}</p>}
        </div>
        {done && !open && <button className="co-link" onClick={onEdit}>Change</button>}
      </header>
      <div className="co-collapse"><div inert={!open}><div className="co-step-body">{children}</div></div></div>
    </section>
  );
}

function Radio({ on }) {
  return <span className={"co-radio" + (on ? " co-on" : "")} aria-hidden="true"><i /></span>;
}

/* ---------------- 1 address ---------------- */
function AddressStep({ addresses, onSaveAddress, formMeta, me, selected, onSelect, onContinue, busy }) {
  /* null, "new", or the saved address being edited */
  const [editing, setEditing] = useState(addresses.length ? null : "new");
  /* What the form shows. It stays drawn while the form folds away, and every
     opening gets a fresh one - reopening "new" must not bring back the last. */
  const [shown, setShown] = useState(editing ? { what: editing, n: 0 } : null);
  useEffect(() => { if (editing) setShown((x) => ({ what: editing, n: (x?.n || 0) + 1 })); }, [editing]);
  const dial = formMeta?.phone?.dial;
  const save = async (body) => {
    const id = editing === "new" ? null : editing?.id;
    const r = await onSaveAddress(id, body);
    if (r?.error) return r;
    if (!id && r?.address) onSelect(r.address); /* a new address is the one being delivered to */
    setEditing(null);
    return r;
  };
  return (
    <>
      <div className="co-addrs" role="radiogroup" aria-label="Delivery address">
        {addresses.map((a, i) => {
          const on = selected?.id === a.id;
          return (
            <div key={a.id} className="af-card">
              <button role="radio" aria-checked={on} className={"co-addr" + (on ? " co-on" : "")} style={{ "--i": i }} onClick={() => onSelect(a)}>
                <Radio on={on} />
                <span className="co-addr-ic"><Icon n={a.icon || "pin"} size={17} /></span>
                <span className="co-addr-txt">
                  <b>{a.label}{a.name ? <small> · {a.name}</small> : null}</b>
                  {addressLines(a).map((l) => <span key={l}>{l}</span>)}
                  {a.phone && <span className="co-muted">{phoneText(a.phone, dial)}</span>}
                </span>
              </button>
              <button type="button" className="co-link af-edit" onClick={() => setEditing(a)} aria-label={`Edit ${a.label} address`}>Edit</button>
            </div>
          );
        })}
      </div>
      <div className={"co-grow" + (editing ? " co-show" : "")}>
        <div inert={!editing}>
          {shown && (
            <AddressForm key={shown.n} initial={shown.what === "new" ? undefined : shown.what}
              meta={formMeta} me={me} onSave={save}
              saveLabel={shown.what === "new" ? "Save and deliver here" : "Save changes"}
              onCancel={addresses.length ? () => setEditing(null) : undefined} />
          )}
        </div>
      </div>
      <div className="co-row-between">
        {!editing ? <button className="co-link co-add" onClick={() => setEditing("new")}><Icon n="plus" size={16} />Add a new address</button> : <span />}
        <button className="co-primary co-hide-m" disabled={!selected || busy} onClick={onContinue}>Deliver here</button>
      </div>
    </>
  );
}

/* ---------------- 2 slot ---------------- */
function SlotStep({ bill, slots, slot, setSlot, onContinue, busy = false, one = false, nextLabel = "Continue to payment" }) {
  /* Quick and Express off: one delivery, called just that. */
  const name = (g) => (one ? "Delivery" : g === "quick" ? "Quick" : "Express");
  return (
    <>
      {["quick", "all"].map((g) => bill.groups[g].length > 0 && (
        <div key={g} className={"co-slotgroup co-slot-" + g}>
          <div className="co-slot-head">
            <b><Icon n={g === "quick" ? "bolt" : "truck"} size={15} className={g === "quick" ? "hm-fill" : ""} />{name(g)} · {bill.groups[g].reduce((s, l) => s + l.qty, 0)} items</b>
            <span className="co-thumbs">
              {bill.groups[g].slice(0, 5).map((l, k) => <span key={l.p.id} style={{ "--k": k }}><Thumb p={l.p} /></span>)}
              {bill.groups[g].length > 5 && <em>+{bill.groups[g].length - 5}</em>}
            </span>
          </div>
          {g === "all" && !one && bill.movedToExpress > 0 && (
            <p className="co-moved">
              <Icon n="info" size={13} />
              {bill.movedToExpress} item{bill.movedToExpress === 1 ? "" : "s"} ship{bill.movedToExpress === 1 ? "s" : ""} Express
              {bill.movedWhy === "far" ? ": your address is outside our Quick delivery area."
                : bill.movedWhy === "area" ? ": Quick delivery doesn't reach this pincode yet."
                : bill.movedWhy === "nopin" ? ": add your location on the map to see if Quick reaches you."
                : ": not in stock at the store near you."}
            </p>
          )}
          {slots[g].length === 0 && (
            <p className="co-moved"><Icon n="clock" size={13} />{g === "quick" ? "We deliver as soon as we can." : "We deliver on the next available day."}</p>
          )}
          <div className="co-slots" role="radiogroup" aria-label={`${name(g)} delivery slot`}>
            {slots[g].map((s, k) => {
              const on = slot[g] === s.key;
              return (
                <button key={s.key} role="radio" aria-checked={on} className={"co-slot" + (on ? " co-on" : "")} style={{ "--k": k }} onClick={() => setSlot({ ...slot, [g]: s.key })}>
                  <b>{s.top}</b><span>{s.sub}</span>
                  <small>{s.fee ? `+${money(s.fee)}` : g === "quick" && s.key === "now" ? "Fastest" : "Free"}</small>
                </button>
              );
            })}
          </div>
        </div>
      ))}
      {/* Disabled while the order is being written: every extra tap was a second
          POST with the same order number, racing the first in Odoo. */}
      <div className="co-row-end"><button className="co-primary co-hide-m" disabled={busy || bill.blocked || !bill.priced} onClick={onContinue}>{busy ? <i className="co-spin co-spin-w" /> : nextLabel}</button></div>
    </>
  );
}

/* ---------------- 3 payment: loyalty points ---------------- */
/* The counter's loyalty card, online. Shown only to a customer who has one
   and a shop that lets it be spent here; when it cannot go on this bill the
   row says why instead of vanishing, so nobody wonders where their points went. */
function PointsRow({ points, on, onChange, busy, error = "" }) {
  if (!points?.card || points.reason === "off" || !(points.balance > 0)) return null;
  const blocked = pointsWhy(points);
  const why = error || blocked;
  const can = !blocked && points.usable > 0;
  return (
    <label className={"co-wallet co-points" + (on && can ? " co-on" : "") + (can ? "" : " co-dim")}>
      <span className="co-wallet-ic"><Icon n="coin" size={20} /></span>
      <span className="co-wallet-txt">
        <b>Loyalty points</b>
        <small>
          {pointsText(points.balance)} points
          {can && <> · use {pointsText(points.usable)} to save <bdi>{money(points.usableValue)}</bdi></>}
        </small>
        {why && <small className="co-points-why">{why}</small>}
      </span>
      {on && points.off > 0 && <em key={points.off} className="co-wallet-used">−{money(points.off)}</em>}
      <input type="checkbox" checked={on && can} disabled={!can || busy} onChange={(e) => onChange(e.target.checked)} />
      <i className="co-switch" aria-hidden="true" />
    </label>
  );
}

/* The shop's own number, from its Contact page. Only fetched when the
   "we cannot take a payment" note shows; no number means nothing extra. */
function ShopContact() {
  const { data } = useResource("/pages/contact");
  const phone = data && data.ok !== false ? data.contact?.phone || "" : "";
  const digits = phone.replace(/\D/g, "");
  if (!digits) return null;
  return (
    <span className="co-contact">
      <a className="co-contact-btn" href={`https://wa.me/${digits}`} target="_blank" rel="noopener noreferrer"><Icon n="chat" size={15} />WhatsApp us</a>
      <a className="co-contact-btn" href={`tel:${phone.replace(/[^\d+]/g, "")}`}><Icon n="phone" size={15} />Call {phone}</a>
    </span>
  );
}

/* A step that failed says so beside the button, instead of the button just
   coming back as if nothing happened. */
function StepError({ error, step, onRetry, onEditCart, busy, onClose = null, what: said = "" }) {
  if (!error) return null;
  const what = said || (step === 3 ? "We couldn't start your payment." : "We couldn't move on to payment.");
  return (
    <div className="co-steperr" role="alert">
      <Icon n="info" size={16} />
      <span>
        <b>{what}</b>
        {error.message && error.message !== what ? error.message : "Please try again in a moment."}
        <span className="co-steperr-acts">
          <button className="co-link" onClick={onRetry} disabled={busy}>Try again</button>
          {onEditCart && <button className="co-link" onClick={onEditCart}>Edit cart</button>}
        </span>
      </span>
      {onClose && <button type="button" className="co-steperr-x" onClick={onClose} aria-label="Close message"><Icon n="x" size={16} /></button>}
    </div>
  );
}

/* ---------------- 3 payment ---------------- */
function PaymentStep({ busy = false, payable, pay, setPay, wallet, walletOn = true, walletUse, setWalletUse, walletBal, offered, optionsPending, codLimit, cards = [], upis = [] }) {
  const set = (patch) => setPay((p) => ({ ...p, ...patch }));

  /* Only what the shop can actually take. It used to offer all four and find
     out at the last step - the worst possible moment to learn that a way of
     paying is not switched on. */
  const ALL = [
    { key: "upi", icon: "upi", title: "UPI", sub: "Approve the request in your UPI app" },
    { key: "card", icon: "card", title: "Credit / debit card", sub: "Verified on your bank's own page" },
    { key: "netbanking", icon: "bank", title: "Net banking", sub: "Authorise on your bank's page" },
    { key: "cod", icon: "cash", title: "Cash on delivery", sub: codLimit ? `Pay at your door · up to ${money(codLimit)}` : "Pay at your door" },
  ];
  const methods = ALL.filter((m) => offered.includes(m.key));

  return (
    <>
      {walletOn && <label className={"co-wallet" + (walletUse ? " co-on" : "")}>
        <span className="co-wallet-ic"><Icon n="wallet" size={20} /></span>
        <span className="co-wallet-txt"><b>369 Wallet</b><small>Balance <Amount value={walletUse ? Math.max(0, walletBal - wallet.used) : walletBal} /></small>
          {walletBal <= 0 && <small className="co-wallet-why">Nothing in your wallet to use yet</small>}</span>
        {walletUse && wallet.used > 0 && <em key={wallet.used} className="co-wallet-used">−{money(wallet.used)}</em>}
        <input type="checkbox" checked={walletUse} disabled={walletBal <= 0 || busy} onChange={(e) => setWalletUse(e.target.checked)} />
        <i className="co-switch" aria-hidden="true" />
      </label>}

      {wallet.covers ? (
        <div className="co-covered"><Icon n="check" size={16} />Your wallet covers this order. No other payment needed.</div>
      ) : !methods.length && !optionsPending ? (
        /* The shop can take nothing for this basket. Until now the list simply
           came back empty and this step rendered an empty box: no methods, no
           message, no way on. Somebody who has chosen their shopping and typed
           their address deserves to be told which of the two things happened,
           and only one of them is theirs to fix. */
        <div className="co-nopay" role="alert">
          <Icon n="info" size={16} />
          {codLimit > 0 && payable > codLimit ? (
            <span>
              <b>This order is too large to pay for at the door.</b>
              Cash on delivery stops at {money(codLimit)} and this basket comes
              to {money(payable)}. Take it under {money(codLimit)} and you can
              pay the rider{walletBal > 0 ? ", or put some of it on your 369 Wallet balance" : ""}.
            </span>
          ) : (
            <span>
              <b>We cannot take a payment for this order right now.</b>
              Nothing you have done is wrong - no way of paying is switched on
              at our end. Please get in touch and we will sort it out.
              <ShopContact />
            </span>
          )}
        </div>
      ) : (
        <div className="co-methods" role="radiogroup" aria-label="Payment method">
          {methods.map((m, i) => {
            const on = pay.method === m.key;
            return (
              <div key={m.key} className={"co-method" + (on ? " co-open" : "") + (m.disabled ? " co-disabled" : "")} style={{ "--i": i }}>
                <button className="co-method-head" role="radio" aria-checked={on} disabled={m.disabled} onClick={() => set({ method: m.key })}>
                  <Radio on={on} />
                  <span className="co-method-ic"><Icon n={m.icon} size={19} /></span>
                  <span className="co-method-txt"><b>{m.title}{m.badge && <em>{m.badge}</em>}</b><small>{m.sub}</small></span>
                </button>
                <div className="co-collapse"><div inert={!on}><div className="co-method-body">
                  {m.key === "upi" && (
                    <>
                      {upis.length > 0 && (
                        <div className="co-saved co-savedupi">
                          {upis.map((u) => {
                            const onU = pay.useVpa && pay.vpa === u.vpa;
                            return (
                              <button key={u.id} className={"co-savedcard" + (onU ? " co-on" : "")} onClick={() => set({ useVpa: true, vpa: u.vpa, vpaName: u.name, vpaError: "" })} tabIndex={on ? 0 : -1}>
                                <Radio on={onU} /><span className="co-brandtag"><Icon n="upi" size={14} /></span>
                                <span><b>{u.vpa}</b><small>Saved · verified as {u.name}</small></span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                      <div className="co-apps">
                        {UPI_APPS.map((a, k) => (
                          <button key={a.key} className={"co-app" + (pay.upiApp === a.key && !pay.useVpa ? " co-on" : "")} style={{ "--k": k, "--tone": a.tone }} onClick={() => set({ upiApp: a.key, useVpa: false })} tabIndex={on ? 0 : -1}>
                            <span className="co-app-logo">{a.short}</span><small>{a.name}</small>
                          </button>
                        ))}
                      </div>
                      <p className="co-codnote"><Icon n="info" size={16} />Add a UPI ID in your account to pay with it here. Otherwise pick an app and approve the request when it arrives.</p>
                    </>
                  )}

                  {m.key === "card" && (
                    <>
                      <div className="co-saved">
                        {cards.map((c) => (
                          <button key={c.id} className={"co-savedcard" + (pay.cardId === c.id ? " co-on" : "")} onClick={() => set({ cardId: c.id })} tabIndex={on ? 0 : -1}>
                            <Radio on={pay.cardId === c.id} />
                            <span className={"co-brandtag co-b-" + c.brand}>{BRAND_LABEL[c.brand]}</span>
                            <span><b>•••• {c.last4}</b><small>{c.bank} · expires {c.exp}</small></span>
                          </button>
                        ))}
                      </div>
                      {/* The number is typed on the provider's own field and
                          tokenised there; /pay refuses one posted to us. */}
                      <p className="co-codnote"><Icon n="lock" size={16} />
                        {cards.length
                          ? "You'll confirm this on your bank's secure page."
                          : "No saved card yet. You'll enter it on your bank's secure page and can save it for next time."}
                      </p>
                    </>
                  )}

                  {m.key === "netbanking" && (
                    <>
                      <div className="co-banks">
                        {BANKS.slice(0, 6).map((b, k) => (
                          <button key={b.key} className={"co-bank" + (pay.bank === b.key ? " co-on" : "")} style={{ "--k": k, "--tone": b.tone }} onClick={() => set({ bank: b.key })} tabIndex={on ? 0 : -1}>
                            <span className="co-bank-logo">{b.short}</span><small>{b.name.replace(" Bank", "")}</small>
                          </button>
                        ))}
                      </div>
                      <Dropdown className="co-select" value={pay.bank} onChange={(e) => set({ bank: e.target.value })} tabIndex={on ? 0 : -1}
                        ariaLabel="Bank" chev={16}
                        options={[{ value: "", label: "Other banks" }, ...BANKS.map((b) => ({ value: b.key, label: b.name }))]} />
                    </>
                  )}

                  {m.key === "cod" && (
                    <p className="co-codnote"><Icon n="info" size={16} />Keep exact change ready, or pay by scanning the rider's UPI QR at your door.</p>
                  )}
                </div></div></div>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}

/* ---------------- pay sheet: approve / OTP / redirect / result ---------------- */
function CountdownRing({ secs, total }) {
  const r = 34, c = 2 * Math.PI * r;
  const mm = String(Math.floor(secs / 60)).padStart(2, "0"), ss = String(secs % 60).padStart(2, "0");
  return (
    <span className="co-ring">
      <svg viewBox="0 0 80 80" aria-hidden="true"><circle cx="40" cy="40" r={r} className="co-ring-bg" /><circle cx="40" cy="40" r={r} className="co-ring-fg" style={{ strokeDasharray: c, strokeDashoffset: c * (1 - secs / total) }} /></svg>
      <b>{mm}:{ss}</b>
    </span>
  );
}

function PaySheet({ job, amount, onDone, onFail, onCancel, onRetry, onChangeMethod }) {
  const { name: shopName } = useBrand();
  const [state, setState] = useState("working"); // working | success | failed
  const [secs, setSecs] = useState(300);
  const [error, setError] = useState("");
  const [redirect, setRedirect] = useState(0);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true; /* StrictMode re-runs effects: restore the flag the cleanup cleared */
    return () => { alive.current = false; };
  }, []);
  /* Cash and wallet orders are already written by now: nothing to call off. */
  const cancellable = job.method !== "cod" && job.method !== "wallet";
  /* Focus, Tab, scroll lock. Escape only calls off a payment still waiting
     and only one that can be called off; on a result it closes the result. */
  const sheet = useDialog(true, () => {
    if (state === "working" && cancellable) giveUp();
    else if (state === "failed") onCancel?.();
  });
  /* Leaving the page mid-payment: the browser asks first. */
  useEffect(() => {
    if (state !== "working") return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ""; return ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [state]);

  const finish = (r) => {
    if (!alive.current) return;
    if (r.ok) { setState("success"); setTimeout(() => alive.current && onDone(r), reduced() ? 200 : 1300); }
    else { setError(payMessage(r)); setState("failed"); onFail?.(); }
  };

  /* The payment is the shop's to settle: it was started before this sheet
     opened, and all this does is ask how it is going. A UPI approval happens
     in another app entirely and a bank page in another tab, so there is
     nothing here to await - only a state to watch until it stops being
     pending. */
  useEffect(() => {
    let stopped = false;
    const tick = job.method === "upi" ? setInterval(() => setSecs((x) => Math.max(0, x - 1)), 1000)
      : job.method === "netbanking" ? setInterval(() => setRedirect((n) => Math.min(3, n + 1)), 800)
      : null;
    const poll = async () => {
      if (stopped || !alive.current) return;
      try {
        const r = await api(`/payment/status/${encodeURIComponent(job.reference)}`, { raw: true, fresh: true });
        if (stopped || !alive.current) return;
        if (r?.state === "pending") return;
        finish(r || { ok: false });
        stopped = true;
      } catch (e) {
        /* A dropped connection is not a declined payment - keep asking. */
      }
    };
    poll();
    const id = setInterval(poll, 2000);
    return () => { stopped = true; clearInterval(id); if (tick) clearInterval(tick); };
  }, []); // eslint-disable-line

  const app = UPI_APPS.find((a) => a.key === job.upiApp);
  const bank = BANKS.find((b) => b.key === job.bank);
  const giveUp = async () => {
    try { await api(`/payment/${encodeURIComponent(job.reference)}/cancel`, { method: "POST", raw: true }); } catch (e) {}
    onCancel?.();
  };

  /* portalled to .hm-page: the animated page wrapper would otherwise trap the fixed sheet under the header */
  return createPortal(
    <div className="co-sheet-wrap">
      <div ref={sheet} className={"co-sheet co-sheet-" + state} role="dialog" aria-modal="true" aria-label="Payment">
        {state === "success" ? (
          <div className="co-result" key="ok">
            <span className="co-burst" aria-hidden="true">{Array.from({ length: 10 }, (_, k) => <i key={k} style={{ "--k": k }} />)}</span>
            <svg className="co-tick" viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="29" /><path d="M20 33l8 8 16-17" /></svg>
            <h3>{job.method === "cod" ? "Order placed" : "Payment successful"}</h3>
            <p>{job.method === "cod" ? `Pay ${money(amount)} when your order arrives` : `${money(amount)} paid`}</p>
          </div>
        ) : state === "failed" ? (
          <div className="co-result co-fail" key="fail">
            <svg className="co-cross" viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="29" /><path d="M23 23l18 18M41 23 23 41" /></svg>
            <h3>Payment failed</h3>
            <p>{error}</p>
            <small>If money was deducted, it will be refunded to the source within 3–5 working days.</small>
            <div className="co-row-center">
              <button className="co-ghost" onClick={onChangeMethod}>Change method</button>
              <button className="co-primary" onClick={onRetry}>Retry payment</button>
            </div>
          </div>
        ) : job.method === "upi" ? (
          <div className="co-upi-wait" key="upi">
            <div className="co-phone" aria-hidden="true">
              <span className="co-phone-notch" />
              <span className="co-notif" style={{ "--tone": app?.tone || "#0a78ab" }}>
                <b>{app?.short || "UPI"}</b><span><strong>Payment request</strong>{shopName} · {money(amount)}</span>
              </span>
              <span className="co-phone-pulse" />
            </div>
            <h3>Approve {money(amount)} in {job.vpa && !job.upiApp ? "your UPI app" : app?.name || "your UPI app"}</h3>
            <p>{job.vpa ? <>Request sent to <b>{job.vpa}</b></> : "Open the app and approve the payment request"}</p>
            <CountdownRing secs={secs} total={300} />
            <p className="co-hint">Don't press back or close this page</p>
            <button className="co-cancel" onClick={giveUp}>Cancel payment</button>
          </div>
        ) : job.method === "netbanking" ? (
          <div className="co-redirect" key="nb">
            <span className="co-bank-logo co-big" style={{ "--tone": bank?.tone }}>{bank?.short || "BANK"}</span>
            <h3>{redirect < 2 ? `Redirecting to ${bank?.name || "your bank"}` : "Waiting for your bank"}</h3>
            <p>Log in and authorise {money(amount)} on your bank's secure page.</p>
            <div className="co-steps3">{["Connecting", "Secure page", "Authorising"].map((l, k) => <span key={l} className={k <= redirect ? "co-on" : ""}><i />{l}</span>)}</div>
            {job.url && <p><a className="co-link" href={job.url} target="_blank" rel="noopener noreferrer">Open your bank's page</a></p>}
            <p className="co-hint"><Icon n="lock" size={12} />256-bit encrypted</p>
            <button className="co-cancel" onClick={giveUp}>Cancel payment</button>
          </div>
        ) : (
          <div className="co-placing" key="placing">
            <span className="co-bag" aria-hidden="true"><Icon n={job.method === "wallet" ? "wallet" : "bag"} size={34} /></span>
            <h3>{job.method === "wallet" ? "Paying from 369 Wallet" : "Placing your order"}</h3>
            <p>{job.method === "card" ? "Confirm the payment on your bank's page…" : "Confirming items with the store…"}</p>
            {job.url && <p><a className="co-link" href={job.url} target="_blank" rel="noopener noreferrer">Open your bank's page</a></p>}
            <span className="co-bar"><i /></span>
            {cancellable && <button className="co-cancel" onClick={giveUp}>Cancel payment</button>}
          </div>
        )}
      </div>
    </div>,
    document.querySelector(".hm-page") || document.body
  );
}

/* ---------------- page ---------------- */
/* Set before the reload that follows joining two accounts. */
const PICK_ADDRESS = "369mart.checkout.pickAddress";

export default function CheckoutPage({
  cart, byId, draft = {}, addresses, onSaveAddress, addressForm, me, address, onSelectAddress, addrBusy = false,
  walletBalance = 0, walletOn = true, onBack, onPlaced, ready = true, onContactAdded,
}) {
  /* The cart's pick, or a code typed here in "Enter coupon code". */
  const [coupon, setCoupon] = useState(draft.coupon || null);
  const { rules, coupons, quickOn, couponsOn } = useRules();
  const one = !quickOn;
  const slots = useSlots();
  /* After a refresh: back on the same step, slot and way of paying, and the
     same draft order (rewritten, never a second one). */
  const kept = useRef(undefined);
  if (kept.current === undefined) kept.current = typeof window !== "undefined" ? readKept(cart) : null;
  const k0 = kept.current || {};
  const [step, setStep] = useState(address ? (k0.step === 3 && k0.ref ? 3 : 2) : 1);
  const [slot, setSlot] = useState(k0.slot || { quick: "now", all: "std" });
  const [slotNote, setSlotNote] = useState("");
  /* The extra a slot costs is a line on the bill, so the shop adds it, not
     this page: it is handed the number and works out the total. Which number
     comes from the chosen chip, which is the operator's to set - not a
     constant in this file that nobody outside it could change. */
  /* Which items are Express depends on the address - near a branch that has
     them or not - and only the shop's last bill knows. The fee this adds goes
     into the next bill, so it reads the last answer rather than waiting on
     the one it is about to ask for. */
  const modesSeen = useRef(null);
  const shape = useMemo(() => computeBill({ cart, byId, modes: modesSeen.current, one }), [cart, byId, modesSeen.current, one]); // eslint-disable-line
  const chosen = slots.all.find((s) => s.key === slot.all);
  const priority = shape.groups.all.length ? Number(chosen?.fee) || 0 : 0;
  const [usePoints, setUsePoints] = useState(false);
  const bill = useBill({ cart, byId, rules, coupon, slotFee: priority, addressId: address?.id, usePoints });
  modesSeen.current = bill.modes;
  /* The shop's slots arrive after the first paint, and the keys it offers are
     the operator's, not this file's. Keep the pick on a chip that exists, or
     "std" would stay selected against a list that no longer has it and the
     step would show nothing chosen. */
  const slotsSeen = useRef(null);
  useEffect(() => {
    const before = slotsSeen.current;
    slotsSeen.current = slots;
    setSlot((s) => {
      const next = {
        quick: slots.quick.some((c) => c.key === s.quick) ? s.quick : slots.quick[0]?.key || s.quick,
        all: slots.all.some((c) => c.key === s.all) ? s.all : slots.all[0]?.key || s.all,
      };
      /* A slot the customer had that the shop no longer offers (it filled
         up): say so, and which one was picked instead. */
      if (before?.fromShop && slots.fromShop) {
        ["quick", "all"].forEach((g) => {
          if (next[g] === s[g]) return;
          const was = before[g].find((c) => c.key === s[g]);
          const now = slots[g].find((c) => c.key === next[g]);
          if (was) setSlotNote(now ? `Your slot ${was.label} is full, we picked ${now.label}.` : `Your slot ${was.label} is full. We'll deliver as soon as we can.`);
        });
      }
      return next;
    });
  }, [slots]);
  const [walletUse, setWalletUse] = useState(false);
  const [pay, setPay] = useState({
    method: k0.method || "", upiApp: "gpay", useVpa: false, vpa: "", cardId: "", bank: k0.bank || "",
  });
  const { data: methods, reload: reloadMethods } = useRemote("/payment/methods");
  const savedPay = useMemo(() => ({ cards: methods?.cards || [], upis: methods?.upis || [] }), [methods]);
  const cards = useMemo(() => [...savedPay.cards].sort((a, b) => !!b.default - !!a.default), [savedPay.cards]);
  useEffect(() => { /* saved cards load after mount: keep the pick valid */
    setPay((p) => (p.cardId === "new" || cards.some((c) => c.id === p.cardId) ? p : { ...p, cardId: cards[0]?.id || "new" }));
  }, [cards]);
  const [job, setJob] = useState(null);
  const place = useAction();
  const [attempt, setAttempt] = useState(0);
  const [nudge, setNudge] = useState(0);
  const [payWhy, setPayWhy] = useState("");
  /* Set by the slot step when the cart chose cash: pay as soon as we can. */
  const autoCash = useRef(false);
  const [summaryOpen, setSummaryOpen] = useState(false);
  /* An account made with an e-mail has no mobile number yet. The order needs
     one (updates and the delivery code go to WhatsApp), so it is asked for
     here, in a small window, and the order carries on after. */
  const [phoneAdded, setPhoneAdded] = useState(false);
  const [askPhone, setAskPhone] = useState(false);
  /* "E-mail for your invoice (optional)": never stops the order. */
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const [invoiceEmail, setInvoiceEmail] = useState("");
  /* The shop itself can say the order needs a number (403 needPhone). */
  useEffect(() => {
    if (place.error?.data?.needPhone) { place.clearError(); setPhoneAdded(false); setAskPhone(true); }
  }, [place.error]); // eslint-disable-line
  useEffect(() => { if (!address && addresses.length === 0) setStep(1); }, [address, addresses.length]);
  /* The saved address often arrives a moment after the page (after signing
     in, it is still loading): the first time one does, move on from the
     address step to the slot - once only, so tapping Address later stays. */
  const hadAddress = useRef(!!address);
  useEffect(() => {
    if (hadAddress.current || !address) return;
    hadAddress.current = true;
    setStep((s) => (s === 1 ? 2 : s));
  }, [address]);
  /* Just joined to the account the number was on: both accounts' addresses
     are here now, so the customer picks which one this order goes to. */
  useEffect(() => {
    let pick = false;
    try { pick = sessionStorage.getItem(PICK_ADDRESS) === "1"; } catch (e) {}
    if (!pick || addresses.length === 0) return;
    try { sessionStorage.removeItem(PICK_ADDRESS); } catch (e) {}
    if (addresses.length > 1) setStep(1);
  }, [addresses.length]);
  /* A number or e-mail added here: Home reads the account again (so it is
     never asked twice), or reloads the page after joining two accounts. */
  const contactDone = (r) => {
    if (r?.merged) { try { sessionStorage.setItem(PICK_ADDRESS, "1"); } catch (e) {} }
    if (onContactAdded) onContactAdded(r); else if (r?.merged) window.location.reload();
  };

  /* The shop decides a coupon no longer applies (as in the cart): it is not
     sent with the order, and the page says so with a way to take it off. */
  const couponGone = bill.priced && coupon && !bill.couponValid ? coupon : null;
  const couponSent = coupon && !couponGone ? coupon : "";

  const gross = bill.total;
  const walletUsed = walletUse && walletOn ? Math.min(walletBalance, gross) : 0;
  const payable = gross - walletUsed;
  const wallet = { used: walletUsed, covers: walletUse && walletUsed >= gross, total: gross };
  const slotLabel = [
    bill.groups.quick.length ? slots.quick.find((s) => s.key === slot.quick)?.label : null,
    bill.groups.all.length ? slots.all.find((s) => s.key === slot.all)?.label : null,
  ].filter(Boolean).join(" · ");

  /* The order is written before a way of paying is chosen, because whether
     cash is allowed is a question about the order - Odoo asks the order's own
     delivery method - and there is no honest way to answer it for a basket
     that does not exist yet. It is a draft until it is paid for: it is in
     nobody's list and nobody has been asked to pack it, and coming back to
     change the slot rewrites it rather than making a second one.

     The reference is the app's, and that is what makes paying twice safe. */
  const ref = useRef(k0.ref || null);
  const [ordered, setOrdered] = useState(k0.ref || null);
  /* Keep where checkout is, for a refresh. */
  useEffect(() => {
    try {
      sessionStorage.setItem(keepKey(cart), JSON.stringify({ step, slot, method: pay.method, bank: pay.bank, ref: ordered || null }));
    } catch (e) {}
  }, [cart, step, slot, pay.method, pay.bank, ordered]);
  /* The exact amount: rounding moved a basket across the cash ceiling. */
  const { data: options, loading: optionsLoading } = useResource(`/payment/options?amount=${encodeURIComponent(payable)}&order_ref=${encodeURIComponent(ordered || "")}`, { enabled: !!ordered });

  /* Which ways of paying the shop can take for this amount, from the shop.
     A ceiling is part of it - cash on delivery drops off a large basket by
     itself rather than by a constant kept here. */
  /* "wallet" is the switch above the list, not a way to pay the rest. Left in,
     it became the default pick whenever it was the only answer - so the Pay
     button handed a 6,250 remainder to the wallet and waited on it forever. */
  const offered = useMemo(() => (options?.methods || []).filter((m) => m !== "wallet"), [options]);
  useEffect(() => {
    if (!offered.length) return;
    setPay((p) => (offered.includes(p.method) ? p : { ...p, method: draft.how === "cod" && offered.includes("cod") ? "cod" : offered[0] }));
  }, [offered]); // eslint-disable-line

  const methodReady = (() => {
    if (wallet.covers) return true;
    if (!offered.includes(pay.method)) return false;
    if (pay.method === "netbanking") return !!pay.bank;
    return true;
  })();
  /* When there is nothing to offer, PaymentStep says so where the methods
     would have been, and says which of the two reasons it is. This line would
     only repeat it, less usefully - it used to tell somebody whose basket was
     simply over the cash ceiling to contact the shop. */
  /* Nothing can take this basket and the wallet does not cover it: PaymentStep
     says why, and a live "Pay …" button beside that only wobbled. */
  const cannotPay = step === 3 && !!options && !offered.length && !wallet.covers;
  const hint = !methodReady && offered.length
    ? (pay.method === "netbanking" ? "Choose your bank" : "Choose how you'd like to pay")
    : "";


  const orderBody = (points) => ({
    ref: ref.current,
    items: cart,
    address_id: address?.id,
    coupon: couponSent,
    usePoints: !!points,
    mode: bill.groups.quick.length ? "quick" : "all",
    /* No chips for that storefront (slots off, or none set up): no slot. */
    slot_key: bill.groups.all.length ? (slots.all.length ? slot.all : "") : (slots.quick.length ? slot.quick : ""),
    slot: slotLabel,
    eta: bill.groups.quick.length && slot.quick === "now" ? "Arriving in 10–20 mins" : slotLabel,
    instructions: instructionLine(draft.instructions),
    /* WhatsApp order updates: on unless the customer unticked the box on the
       cart. The mini cart's Checkout skips that box, and a missing answer
       used to read as "no" - those orders got no WhatsApp at all. */
    whatsapp: draft.whatsapp !== false,
  });

  /* One write at a time. `place.busy` only disables the buttons after the next
     render, so two quick taps still got two POSTs with the same order number:
     the second hit Odoo's unique constraint, or raced the first one's
     rewrite of the lines. A tap while one is in flight joins it instead. */
  const drafting = useRef(null);
  const draftOrder = () => {
    if (drafting.current) return drafting.current;
    if (!ref.current) ref.current = newOrderId(bill.groups.quick.length ? "quick" : "all");
    drafting.current = place.run(async () => {
      await api("/orders", { method: "POST", body: orderBody(usePoints) });
      setOrdered(ref.current);
      return ref.current;
    }).finally(() => { drafting.current = null; });
    return drafting.current;
  };

  /* Points are spent by the order, not by the payment: the shop holds them
     when it writes the order. So switching them on or off once the order is
     written writes it again - the same draft, re-priced - and puts the
     switch back, saying why, if the shop says no (the balance changed
     meanwhile, or they were used at the store today). */
  /* A code typed at checkout after the order was written: write the same
     draft again with it, so the order and the bill agree. */
  /* Its own message and its own retry: a failed re-save is not a payment
     that failed to start, and trying again only re-saves. */
  const [resaveErr, setResaveErr] = useState(null);
  const [resaving, setResaving] = useState(false);
  const resave = () => {
    if (!ordered) return;
    setResaveErr(null); setResaving(true);
    api("/orders", { method: "POST", body: orderBody(usePoints) })
      .catch((e) => setResaveErr(e?.message ? e : { message: "Please try again in a moment." }))
      .finally(() => setResaving(false));
  };
  const couponSeen = useRef(couponSent);
  useEffect(() => {
    if (couponSeen.current === couponSent) return;
    couponSeen.current = couponSent;
    resave();
  }, [couponSent]); // eslint-disable-line
  const [pointsBusy, setPointsBusy] = useState(false);
  const [pointsErr, setPointsErr] = useState("");
  const togglePoints = async (on) => {
    setUsePoints(on); setPointsErr("");
    if (!ordered) return;
    setPointsBusy(true);
    try {
      await api("/orders", { method: "POST", body: orderBody(on) });
    } catch (e) {
      setUsePoints(!on);
      setPointsErr(e.message || "Your points could not be used right now.");
    } finally {
      setPointsBusy(false);
    }
  };

  /* The amount is not sent. The shop prices the basket it already holds and
     debits the wallet itself before asking a gateway for the rest - the app
     used to write the order and then debit, which made a crash between the
     two lines a free order, and let the browser claim a balance it did not
     have to drag the remainder under the cash-on-delivery ceiling. */
  const paying = useRef(false);
  const startPay = async () => {
    setPayWhy("");
    if (!methodReady) { setNudge((n) => n + 1); setPayWhy(hint || "Choose how you'd like to pay"); return; }
    if (resaveErr || resaving) { setPayWhy("Your order is still being updated. Please wait a moment or try again."); return; }
    /* Same reason as draftOrder: a double tap here was a second /payment/pay,
       and each one debits the wallet. */
    if (paying.current) return;
    const method = wallet.covers ? "wallet" : pay.method;
    const saved = cards.find((c) => c.id === pay.cardId);
    const token = method === "card" ? saved : method === "upi" && pay.useVpa ? savedPay.upis.find((u) => u.vpa === pay.vpa) : null;

    paying.current = true;
    /* The slot may have filled while the customer chose how to pay: ask the
       shop once more before any money moves. */
    if (slots.fromShop && slots.reload) {
      try {
        const fresh = await api("/slots", { fresh: true });
        const g = bill.groups.all.length ? "all" : "quick";
        const list = fresh?.on === false ? [] : fresh?.[g] || [];
        const had = slots[g].find((c) => c.key === slot[g]);
        if (had && list.length && !list.some((c) => c.key === slot[g])) {
          paying.current = false;
          slots.reload();
          setStep(2);
          return;
        }
      } catch (e) { /* can't reach the shop: the order step will say if the slot is gone */ }
    }
    place.run(async () => {
      const started = await api("/payment/pay", {
        method: "POST",
        body: {
          order_ref: ref.current,
          method,
          wallet_use: walletUse || method === "wallet",
          token_id: token ? Number(token.id) : undefined,
        },
      });
      /* A bank or card page to finish on, if the shop sent one. */
      const url = (method === "card" || method === "netbanking") ? started.redirect || started.redirect_url || started.url || "" : "";
      if (url) { try { window.open(url, "_blank", "noopener"); } catch (e) {} }
      setJob({
        method, reference: started.reference, url,
        upiApp: pay.useVpa ? null : pay.upiApp, vpa: pay.useVpa ? pay.vpa : "", bank: pay.bank,
        cardLabel: saved ? `${BRAND_LABEL[saved.brand] || "Card"} •••• ${saved.last4}` : "",
      });
      setAttempt((n) => n + 1);
      return true;
    }).finally(() => { paying.current = false; });
  };

  /* Cash chosen in the cart: once the order is written and the shop has said
     which ways of paying it takes, pay with cash right away. Cash not offered
     for this order: stay on the Payment step and say why. */
  useEffect(() => {
    if (!autoCash.current || step !== 3 || !options || optionsLoading) return;
    /* Cash is offered but not picked yet: pick it, then come back here. */
    if (!wallet.covers && offered.includes("cod") && pay.method !== "cod") { setPay((p) => ({ ...p, method: "cod" })); return; }
    autoCash.current = false;
    if (!wallet.covers && offered.includes("cod")) { startPay(); return; }
    if (!wallet.covers) setPayWhy("Cash on delivery isn't available for this order. Choose another way to pay.");
  }, [step, options, optionsLoading, pay.method]); // eslint-disable-line

  /* The receipt is the order the shop wrote, read back. Building one here
     from what the page happened to be holding is how a receipt ends up
     disagreeing with the invoice. */
  const placed = async () => {
    /* The order is placed: the customer is never held here. The read-back
       gets 4 seconds; slow, failed or offline, the order page opens anyway
       and loads the order itself. */
    const placedRef = ref.current;
    ref.current = null;
    try { sessionStorage.removeItem(keepKey(cart)); } catch (e) {}
    let answer = null;
    try {
      const ctl = typeof AbortController !== "undefined" ? new AbortController() : null;
      const t = ctl && setTimeout(() => ctl.abort(), 4000);
      answer = await api(`/orders/${encodeURIComponent(placedRef)}`, { raw: true, fresh: true, signal: ctl?.signal });
      if (t) clearTimeout(t);
    } catch (e) { answer = null; }
    api.invalidate("/orders");
    onPlaced(answer?.order || { id: placedRef });
  };

  if (!ready) return <div className="co-page"><div className="co-skel"><span /><span /><span /></div></div>;

  if (!bill.count) {
    return (
      <div className="co-page">
        <div className="co-card co-empty">
          <Icon n="cart" size={36} />
          <h1>Nothing to check out</h1>
          <p>Your cart is empty. Add a few things and come back.</p>
          <button className="co-primary" onClick={onBack}>Back to shopping</button>
        </div>
      </div>
    );
  }

  /* "Pay cash" was chosen in the cart: the slot step places the order with
     cash, no second question. The order is written first (draftOrder), then
     the effect below pays it with "cod" once the shop says cash is allowed;
     when it is not (switched off, over the cash limit), the Payment step
     stays open and says so. */
  const cashFromCart = draft.how === "cod";
  const toPayment = async () => {
    if (me?.needPhone && !phoneAdded) { setAskPhone(true); return; }
    if (cashFromCart) autoCash.current = true;
    if (await draftOrder()) setStep(3);
    else autoCash.current = false;
  };
  const cta = step === 1
    ? { label: "Deliver here", disabled: !address, go: () => setStep(2) }
    : step === 2 ? { label: cashFromCart ? "Place order · Pay cash on delivery" : "Continue to payment", go: toPayment }
    : { label: wallet.covers ? "Pay with wallet" : pay.method === "cod" ? "Place order" : `Pay ${money(payable)}`, go: startPay };

  return (
    <div className="co-page">
      <div className="co-titlebar">
        <button className="co-back" onClick={onBack} aria-label="Back to cart"><Icon n="left" size={20} /></button>
        <h1>Checkout</h1>
        <span className="co-secure"><Icon n="lock" size={13} />100% secure</span>
      </div>
      <Progress step={step} onGo={(k) => (k === 0 ? onBack() : setStep(k))} />

      {bill.blocked && (
        <div className="co-card co-warn"><Icon n="info" size={18} /><p>{one ? "Your order is" : "Your Quick items are"} below the {money((one ? rules?.all : rules?.quick)?.minOrder || 0)} minimum.</p><button className="co-link" onClick={onBack}>Edit cart</button></div>
      )}

      <div className="co-grid">
        <div className="co-main">
          <Step n={1} icon="pin" title="Delivery address" open={step === 1} done={!!address && step > 1}
            summary={address ? `${address.label} · ${addressText(address)}` : ""} onEdit={() => setStep(1)}>
            <AddressStep addresses={addresses} onSaveAddress={onSaveAddress} formMeta={addressForm} me={me}
              selected={address} onSelect={onSelectAddress} onContinue={() => setStep(2)} busy={addrBusy} />
          </Step>
          <Step n={2} icon="clock" title={slots.off ? "Delivery" : "Delivery slot"} open={step === 2} done={step > 2} summary={step > 2 ? slotLabel : ""} onEdit={() => setStep(2)}>
            {slotNote && <p className="co-notice" role="status"><Icon n="info" size={15} /><span>{slotNote}</span><button type="button" className="co-link" onClick={() => setSlotNote("")}>OK</button></p>}
            <SlotStep bill={bill} slots={slots} slot={slot} setSlot={setSlot} busy={place.busy} onContinue={toPayment} one={one}
              nextLabel={cashFromCart ? "Place order · Pay cash on delivery" : "Continue to payment"} />
          </Step>
          <Step n={3} icon="card" title="Payment" open={step === 3} done={false}>
            <div key={nudge} className={nudge ? "co-nudge" : ""}>
              {me && !me.emailVerified && !invoiceEmail && (
                <div className="co-invoice">
                  {!invoiceOpen
                    ? <p className="co-muted co-small"><button type="button" className="co-link" onClick={() => setInvoiceOpen(true)}>E-mail for your invoice (optional)</button></p>
                    : <AddEmailBox title="E-mail for your invoice (optional)" text="We'll send a 6-digit code to check it. You can place the order without it."
                        onSkip={() => setInvoiceOpen(false)} skipLabel="Not now"
                        onDone={(r) => { setInvoiceEmail(r?.email || "added"); setInvoiceOpen(false); contactDone(r); }} />}
                </div>
              )}
              {invoiceEmail && <p className="co-muted co-small"><Icon n="check" size={13} /> Your invoice will come by e-mail.</p>}
              <PointsRow points={bill.points} on={usePoints} onChange={togglePoints} busy={place.busy || pointsBusy} error={pointsErr} />
              {(bill.parts?.length > 1 || options?.onlineOff) && (
                <p className="co-parts-note">
                  <Icon n="truck" size={15} />
                  <span>
                    This basket comes from {bill.parts?.length || options?.parts} hubs, so it arrives in {bill.parts?.length || options?.parts} parts.
                    {options && !options.onlineOff
                      ? " One payment covers every part: if it goes through, all parts are paid; if it fails, none is."
                      : " Pay cash on delivery (each rider collects their part) or with your 369 Wallet."}
                  </span>
                </p>
              )}
              {payWhy && <p className="co-notice" role="alert"><Icon n="info" size={15} /><span>{payWhy}</span></p>}
              {slotNote && step === 3 && <p className="co-notice" role="status"><Icon n="info" size={15} /><span>{slotNote}</span></p>}
              <PaymentStep busy={place.busy || !!job} payable={payable} pay={pay} setPay={setPay} wallet={wallet} walletOn={walletOn} walletUse={walletUse} setWalletUse={setWalletUse} walletBal={walletBalance} offered={offered} optionsPending={!options} codLimit={options?.codLimit || 0} cards={cards} upis={savedPay.upis} />
            </div>
          </Step>
        </div>

        <aside className="co-side">
          <section className={"co-card co-summary" + (summaryOpen ? " co-open" : "")}>
            <button className="co-sum-head" onClick={() => setSummaryOpen((v) => !v)} aria-expanded={summaryOpen}>
              <span className="co-thumbs">{bill.lines.slice(0, 4).map((l, k) => <span key={l.p.id} style={{ "--k": k }}><Thumb p={l.p} /></span>)}</span>
              <span><b>Order summary</b><small>{bill.count} {bill.count === 1 ? "item" : "items"}</small></span>
              <Icon n="chev" size={18} className="co-chev" />
            </button>
            <div className="co-collapse"><div inert={!summaryOpen}>
              <ul className="co-lines">
                {bill.lines.map((l) => <li key={l.p.id}><span className="co-line-img"><Thumb p={l.p} /></span><span className="co-line-name">{l.p.name}<small>{l.qty} × {money(bill.prices?.[l.p.id] ?? l.p.price)}</small></span><b>{money((bill.prices?.[l.p.id] ?? l.p.price) * l.qty)}</b></li>)}
              </ul>
            </div></div>
            {!bill.priced && (
              <p className="co-small co-muted" role="status">
                {bill.error ? <>We couldn't reach the shop for a total. <button type="button" className="co-link" onClick={bill.retry}>Try again</button></> : "Working out your total…"}
              </p>
            )}
            {bill.priced && <dl className="co-bill">
              <div><dt>MRP total</dt><dd><Amount value={bill.mrp} /></dd></div>
              {bill.mrp > bill.items && <div className="co-green"><dt>Product discount</dt><dd><Amount value={bill.mrp - bill.items} prefix="−" /></dd></div>}
              <div><dt>Delivery</dt><dd>{bill.fees - priority > 0 ? <Amount value={bill.fees - priority} /> : <span className="co-free">FREE</span>}</dd></div>
              {priority > 0 && <div className="co-rowin"><dt>Priority delivery</dt><dd>{money(priority)}</dd></div>}
              {bill.couponOff > 0 && <div className="co-green"><dt>Coupon {coupon}</dt><dd><Amount value={bill.couponOff} prefix="−" /></dd></div>}
              {bill.points?.off > 0 && <div className="co-green"><dt>Loyalty points</dt><dd><Amount value={bill.points.off} prefix="−" /></dd></div>}
              {walletUsed > 0 && <div className="co-green co-rowin"><dt>369 Wallet</dt><dd><Amount value={walletUsed} prefix="−" /></dd></div>}
              <div className="co-total"><dt>{pay.method === "cod" && !wallet.covers ? "To pay on delivery" : "To pay"}</dt><dd><Amount value={payable} /></dd></div>
            </dl>}
            {bill.points?.earn > 0 && <p className="co-earn" key={bill.points.earn}><Icon n="coin" size={15} />You'll earn {pointsText(bill.points.earn)} points {EARN_WHEN[bill.points.earnOn] || EARN_WHEN.delivered}</p>}
            {bill.saved > 0 && <p className="co-saving" key={bill.saved}><Icon n="gift" size={15} />You're saving {money(bill.saved)} on this order</p>}
            <StepError error={place.error} step={step} busy={place.busy} onRetry={() => { place.clearError(); cta.go(); }} onEditCart={onBack} />
            <StepError error={resaveErr} what="We couldn't update your order." busy={resaving} onRetry={resave} onEditCart={null} />
            <button className={"co-primary co-paybtn" + (step === 3 && !methodReady ? " co-soft" : "")} disabled={step === 1 && (!address || addrBusy) || bill.blocked || !bill.priced || !!job || place.busy || cannotPay} onClick={cta.go}>
              {job ? <i className="co-spin co-spin-w" /> : <>{step === 3 && <Icon n="lock" size={15} />}{cta.label}</>}
            </button>
            {step === 3 && hint && <p className="co-hintline" key={hint}>{hint}</p>}
            {couponGone && (
              <p className="co-coupon-gone" role="status">
                <span>Coupon {couponGone} no longer applies to this order.</span>
                <button className="co-link" onClick={() => setCoupon(null)} disabled={place.busy || !!job}>Remove</button>
              </p>
            )}
            {couponsOn && (!coupon || couponGone) && <CouponCodeBox cart={cart} addressId={address?.id} slotFee={priority} onApply={(c) => setCoupon(c)} className="co-codebox" />}
            {coupon && bill.couponOff > 0 && <p className="co-muted co-small">{coupon} applied · <button className="co-link" onClick={() => setCoupon(null)} disabled={place.busy || !!job}>Remove</button></p>}
            {coupons.length > 0 && (!coupon || couponGone) && <p className="co-muted co-small">Or <button className="co-link" onClick={onBack}>pick one from the list in the cart</button></p>}
            <p className="co-trust"><Icon n="shield" size={14} />Payments are encrypted and processed by a PCI DSS compliant gateway.</p>
          </section>
        </aside>
      </div>

      {(place.error || resaveErr) && (
        <div className="co-mbar-err">
          <StepError error={place.error} step={step} busy={place.busy} onRetry={() => { place.clearError(); cta.go(); }} onEditCart={onBack} onClose={place.clearError} />
          <StepError error={resaveErr} what="We couldn't update your order." busy={resaving} onRetry={resave} onEditCart={null} onClose={() => setResaveErr(null)} />
        </div>
      )}
      <div className="co-mbar">
        <div><small>{step === 3 ? "To pay" : "Total"}</small>{bill.priced ? <Amount value={step === 3 ? payable : gross} /> : <span className="ct-amt ct-amt-wait">…</span>}</div>
        <button className="co-primary" disabled={(step === 1 && (!address || addrBusy)) || bill.blocked || !bill.priced || !!job || place.busy || cannotPay} onClick={cta.go}>{job || place.busy ? <i className="co-spin co-spin-w" /> : cta.label}</button>
      </div>

      {askPhone && (
        <ContactModal label="Add your mobile number" onClose={() => setAskPhone(false)}>
          <AddPhoneBox title="Add your mobile number to order"
            text="Order updates and your delivery code come on WhatsApp. We'll send a 6-digit code to this number."
            onDone={async (r) => {
              setPhoneAdded(true); setAskPhone(false); place.clearError();
              contactDone(r);
              if (r?.merged) return; /* the page reloads into the joined account */
              /* carry on where the customer was */
              if (step === 2 && await draftOrder()) setStep(3);
            }} />
        </ContactModal>
      )}

      {job && (
        <PaySheet key={attempt} job={job} amount={payable}
          onDone={() => placed()}
          onCancel={() => setJob(null)}
          onRetry={() => {
            setJob(null); place.clearError();
            if (!methodReady) { setStep(3); setNudge((n) => n + 1); setPayWhy(hint || "Choose how you'd like to pay"); return; }
            setTimeout(startPay, 60);
          }}
          onChangeMethod={() => { setJob(null); setStep(3); }} />
      )}
    </div>
  );
}
