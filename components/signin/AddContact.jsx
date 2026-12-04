"use client";
/* ==========================================================================
   Add a mobile number or an e-mail to the signed-in account, outside the
   sign-in page: at checkout, on the account page, in the small reminders.
   Number/e-mail -> 6-digit code -> added. If it already belongs to another
   369 Mart account, the shop says so and offers to carry on in that one
   ("Yes, use my existing account" sends the same answer again with merge).
   Same look as the sign-in card (si-* classes).
   ========================================================================== */
import { useEffect, useState } from "react";
import { useBrand } from "@/lib/brandClient";
import { createPortal } from "react-dom";
import { useDialog } from "@/lib/useDialog";
import { CodeInput, PasswordInput, PhoneInput, Spinner } from "./SignIn";
import { cleanMobile, fetchMobileRule, mobileError, mobileHint } from "@/lib/phoneRule";

const WaIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20l1.3-3.9A8 8 0 1 1 8 19z" /><path d="M9 9.5c0 3 2.5 5.5 5.5 5.5l1.2-1.4-2-1-1 1a4 4 0 0 1-2.3-2.3l1-1-1-2z" /></svg>
);
const MailIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="M4 7l8 6 8-6" /></svg>
);
const LockIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>
);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/* Our own /api/auth/* routes. Any answer (also 4xx) comes back as its body. */
export async function authPost(path, body) {
  try {
    const r = await fetch(`/api/auth/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    return { ...d, status: r.status };
  } catch (e) {
    return { ok: false, error: "Can't reach the server. Try again." };
  }
}

/* "Remember I said no" for the small reminders. */
export const remembered = (k) => { try { return localStorage.getItem(k) === "1"; } catch (e) { return false; } };
export const remember = (k) => { try { localStorage.setItem(k, "1"); } catch (e) {} };

/* One flow for both: kind "phone" (WhatsApp code) or "email" (e-mail code). */
function useAddFlow(kind, onDone) {
  const [step, setStep] = useState("enter"); /* enter | code | merge | password */
  /* After joining two accounts: the answer, held while the password is settled. */
  const [joined, setJoined] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [otp, setOtp] = useState("");
  const [sentMsg, setSentMsg] = useState("");
  const [mergeText, setMergeText] = useState("");
  const [lastBody, setLastBody] = useState(null);
  /* It is already on another account: sign in with that one instead. */
  const [signin, setSignin] = useState(false);
  /* Seconds until "Send a new code" - the same wait as the sign-in page. */
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (left <= 0) return undefined;
    const t = setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [left]);

  const start = async (body) => {
    setBusy(true); setError(""); setSignin(false);
    const r = await authPost(`${kind}/add-start`, body);
    setBusy(false);
    if (!r?.ok) { setSignin(!!r?.signin); if (r?.signin) setStep("enter"); setError(r?.error || "Couldn't send the code. Try again."); return; }
    setLastBody(body); setOtp(""); setSentMsg(r.message || ""); setLeft(r.resendIn || 60); setStep("code");
  };
  const verify = async (code = otp, merge = false) => {
    if (code.length !== 6) { setError("Enter the 6-digit code."); return; }
    const body = { ...lastBody, code };
    if (merge) body.merge = true;
    setBusy(true); setError("");
    const r = await authPost(`${kind}/add-verify`, body);
    setBusy(false);
    if (r?.ok && r?.password?.ask) { setJoined(r); setStep("password"); return; }
    if (r?.ok) { onDone?.(r); return; }
    if (r?.mergeOffer) { setMergeText(r.text || ""); setStep("merge"); return; }
    if (r?.signin) { setSignin(true); setStep("enter"); }
    setError(r?.error || "That code is not right.");
  };
  return { kind, signin, step, setStep, busy, error, setError, otp, setOtp, sentMsg, mergeText, start, verify, lastBody, left,
    joined, finish: () => onDone?.(joined) };
}

/* Right after two accounts were joined (4 Dec 2026). One account keeps one
   password at most:
     ask "keep"  - both had one: which to keep, the mobile number's chosen.
     ask "carry" - only the closed account had one: type it once to keep it.
   The kept account's own password needs nothing; one that lived on the
   closed account is typed once and checked, never copied. `closed` says
   which side was closed: "phone" or "email". */
export function JoinPasswordStep({ ask, onDone }) {
  const closed = ask?.closed === "phone" ? "phone" : "email";
  const [keep, setKeep] = useState(ask?.ask === "carry" ? closed : "phone");
  const [typing, setTyping] = useState(ask?.ask === "carry");
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const word = (k) => (k === "phone" ? "mobile number" : "e-mail");

  const next = () => {
    /* The chosen password is already on the kept account: done. */
    if (keep !== closed) return onDone();
    setTyping(true);
  };
  const carry = async (e) => {
    e.preventDefault();
    if (!pw) { setError("Enter the password."); return; }
    setBusy(true); setError("");
    const r = await authPost("password/carry", { password: pw });
    setBusy(false);
    if (r?.ok) onDone(); else setError(r?.error || "That password is not right.");
  };

  if (!typing) {
    return (
      <div className="si-form">
        <p className="si-sub"><b>Which password do you want to keep?</b> Your joined account keeps one.</p>
        <div className="si-choice" role="radiogroup" aria-label="Password to keep">
          {["phone", "email"].map((k) => (
            <label key={k} className={"si-choice-row" + (keep === k ? " si-on" : "")}>
              <input type="radio" name="si-keep" checked={keep === k} onChange={() => setKeep(k)} />
              <span>The one for your {word(k)}</span>
            </label>
          ))}
        </div>
        <button className="si-btn" type="button" onClick={next}>Continue</button>
      </div>
    );
  }
  return (
    <form className="si-form" noValidate onSubmit={carry}>
      <p className="si-sub">Your accounts are joined. Type the password you used with your <b>{word(closed)}</b> once to keep using it.</p>
      <div className={"si-field" + (error ? " si-invalid" : "")}>
        <PasswordInput id="si-carry" value={pw} invalid={!!error} autoComplete="current-password"
          onChange={(v) => { setPw(v); setError(""); }} />
        {error && <p className="si-err" role="alert">{error}</p>}
      </div>
      <button className="si-btn" type="submit" disabled={busy}>{busy ? <><Spinner />Checking…</> : "Keep this password"}</button>
      <button className="si-ghost" type="button" disabled={busy} onClick={onDone}>
        {ask?.ask === "keep" ? "Keep the other one instead" : "Skip: sign in with a code"}
      </button>
    </form>
  );
}

/* Set a password (optional - a code always works). After sign-up and on the
   account page. `has` asks for the current one first, to change it. */
export function SetPasswordForm({ has = false, onDone, onSkip, skipLabel = "Skip" }) {
  const [current, setCurrent] = useState("");
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState({ field: "", msg: "" });
  const save = async (e) => {
    e.preventDefault();
    if (has && !current) { setError({ field: "current", msg: "Enter your current password." }); return; }
    if (pw.length < 8) { setError({ field: "password", msg: "Use at least 8 characters." }); return; }
    setBusy(true); setError({ field: "", msg: "" });
    const r = await authPost("password/set", has ? { password: pw, current } : { password: pw });
    setBusy(false);
    if (r?.ok) onDone?.(r); else setError({ field: r?.field || "password", msg: r?.error || "Couldn't save the password." });
  };
  return (
    <form className="si-form" noValidate onSubmit={save}>
      {has && (
        <div className={"si-field" + (error.field === "current" ? " si-invalid" : "")}>
          <label className="si-label" htmlFor="si-pw-cur">Current password</label>
          <PasswordInput id="si-pw-cur" value={current} invalid={error.field === "current"} autoComplete="current-password"
            onChange={(v) => { setCurrent(v); setError({ field: "", msg: "" }); }} />
          {error.field === "current" && <p className="si-err" role="alert">{error.msg}</p>}
        </div>
      )}
      <div className={"si-field" + (error.field === "password" ? " si-invalid" : "")}>
        <label className="si-label" htmlFor="si-pw-new">{has ? "New password" : "Password"}</label>
        <PasswordInput id="si-pw-new" value={pw} invalid={error.field === "password"} autoComplete="new-password"
          onChange={(v) => { setPw(v); setError({ field: "", msg: "" }); }} />
        {error.field === "password" ? <p className="si-err" role="alert">{error.msg}</p>
          : <p className="si-hint">At least 8 characters. A few words together work well.</p>}
      </div>
      <button className="si-btn" type="submit" disabled={busy}>{busy ? <><Spinner />Saving…</> : "Save password"}</button>
      {onSkip && <button className="si-ghost" type="button" disabled={busy} onClick={onSkip}>{skipLabel}</button>}
    </form>
  );
}

/* Sign out of this account, then the sign-in page (by number or by e-mail). */
async function signInWithOther(kind) {
  try { await fetch("/api/auth/logout", { method: "POST" }); } catch (e) {}
  window.location.href = kind === "phone" ? "/login" : "/login?mode=email";
}
function SignInOther({ flow }) {
  if (!flow.signin) return null;
  return (
    <button className="si-ghost" type="button" onClick={() => signInWithOther(flow.kind)}>
      {flow.kind === "phone" ? "Sign in with that number" : "Sign in with that e-mail"}
    </button>
  );
}

function MergeStep({ flow, what }) {
  const { name: shopName } = useBrand();
  return (
    <div className="si-form">
      <p className="si-sub">{flow.mergeText || `This ${what} already belongs to a ${shopName} account. Use that account from now on?`}</p>
      {flow.error && <p className="si-err" role="alert">{flow.error}</p>}
      <button className="si-btn" type="button" disabled={flow.busy} onClick={() => flow.verify(flow.otp, true)}>
        {flow.busy ? <><Spinner />Joining…</> : "Yes, use my existing account"}
      </button>
      <button className="si-ghost" type="button" disabled={flow.busy} onClick={() => { flow.setError(""); flow.setStep("enter"); }}>Cancel</button>
    </div>
  );
}

function CodeStep({ flow, sentTo, confirmLabel }) {
  return (
    <form className="si-form" noValidate onSubmit={(e) => { e.preventDefault(); flow.verify(); }}>
      <p className="si-sub">{flow.sentMsg || "We sent a 6-digit code to"} <b>{sentTo}</b></p>
      <CodeInput value={flow.otp} onChange={(v) => { flow.setOtp(v); flow.setError(""); }}
        onComplete={(v) => { if (!flow.busy) flow.verify(v); }} />
      {flow.error && <p className="si-err" role="alert">{flow.error}</p>}
      <button className="si-btn" type="submit" disabled={flow.busy}>{flow.busy ? <><Spinner />Checking…</> : confirmLabel}</button>
      {/* Same as the sign-in page: a short wait, then "Send a new code". */}
      <p className="si-resend" aria-live="polite">
        {flow.left > 0 ? <>Resend code in <b>0:{String(flow.left).padStart(2, "0")}</b></>
          : <>Didn't get it? <button type="button" className="si-link" disabled={flow.busy} onClick={() => flow.start(flow.lastBody)}>Send a new code</button></>}
      </p>
      <p className="si-resend">
        <button type="button" className="si-link" disabled={flow.busy} onClick={() => { flow.setError(""); flow.setStep("enter"); }}>
          {flow.kind === "phone" ? "Change number" : "Change e-mail"}
        </button>
      </p>
    </form>
  );
}

/* Add a mobile number (code on WhatsApp). onSkip shows "Skip for now". */
export function AddPhoneBox({ onDone, onSkip, title = "Add your mobile number", text = "We'll send a 6-digit code to this number on WhatsApp. Your order updates come there too." }) {
  const flow = useAddFlow("phone", onDone);
  const [countries, setCountries] = useState([]);
  const [country, setCountry] = useState("");
  const [home, setHome] = useState("");
  const [hint, setHint] = useState(null);
  const [phone, setPhone] = useState("");
  useEffect(() => {
    let live = true;
    fetch("/api/auth/phone-form").then((r) => r.json()).then((r) => {
      if (!live || !r?.ok) return;
      setCountries(r.countries || []);
      setCountry((c) => c || r.country?.code || "");
      setHome(r.country?.code || "");
      setHint(r.phone || null);
    }).catch(() => {});
    return () => { live = false; };
  }, []);
  useEffect(() => {
    if (!country || hint?.region === country) return;
    let live = true;
    fetchMobileRule(country).then((r) => {
      if (!live || !r) return;
      setHint(r);
      setPhone((p) => cleanMobile(p, r));
    });
    return () => { live = false; };
  }, [country]); // eslint-disable-line
  const rule = hint && hint.region === country ? hint : null;
  const dial = (countries.find((c) => c.code === country) || {}).dial || "";

  const submit = (e) => {
    e.preventDefault();
    if (!phone.trim()) return flow.setError("Enter your mobile number.");
    if (rule && mobileError(phone.trim(), rule)) return flow.setError(mobileError(phone.trim(), rule) + ".");
    flow.start({ phone: phone.trim(), country });
  };

  return (
    <div className="si-page si-embed">
      <span className="si-badge si-wa si-embed-badge" aria-hidden="true"><WaIcon /></span>
      <h3>{flow.step === "merge" ? "This number already has an account" : title}</h3>
      {flow.step === "enter" && (
        <form className="si-form" noValidate onSubmit={submit}>
          <p className="si-sub">{text}</p>
          <div className={"si-field" + (flow.error ? " si-invalid" : "")}>
            <PhoneInput id="ac-add-phone" countries={countries.length ? countries : [{ code: country, dial: "" }]}
              country={country} home={home} onCountry={(c) => { setCountry(c); flow.setError(""); }}
              value={phone} onChange={(v) => { setPhone(v); flow.setError(""); }} rule={rule}
              invalid={!!flow.error} placeholder={hint?.example || "Mobile number"} autoFocus />
            {flow.error ? <p className="si-err" role="alert">{flow.error}</p>
              : rule ? <p className="si-hint">{mobileHint(rule)}.</p> : null}
          </div>
          <button className="si-btn" type="submit" disabled={flow.busy}>{flow.busy ? <><Spinner />Sending code…</> : <><WaIcon />Send code on WhatsApp</>}</button>
          <p className="si-safe"><LockIcon />Secure · We never share your number</p>
          <SignInOther flow={flow} />
          {onSkip && <button className="si-ghost" type="button" disabled={flow.busy} onClick={onSkip}>Skip for now</button>}
        </form>
      )}
      {flow.step === "code" && <CodeStep flow={flow} sentTo={`${dial} ${phone.trim()}`.trim()} confirmLabel="Confirm number" />}
      {flow.step === "merge" && <MergeStep flow={flow} what="number" />}
      {flow.step === "password" && <JoinPasswordStep ask={flow.joined.password} onDone={flow.finish} />}
    </div>
  );
}

/* Add an e-mail (code by e-mail). */
export function AddEmailBox({ onDone, onSkip, skipLabel = "Not now", title = "Add your e-mail", text = "Get your invoices by e-mail, and sign in with it too. We'll send a 6-digit code to check it.", initial = "" }) {
  const flow = useAddFlow("email", onDone);
  const [email, setEmail] = useState(initial);
  const ok = EMAIL_RE.test(email.trim());
  const submit = (e) => {
    e.preventDefault();
    if (!ok) return flow.setError("Enter your e-mail, like you@example.com.");
    flow.start({ email: email.trim() });
  };
  return (
    <div className="si-page si-embed">
      <span className="si-badge si-embed-badge" aria-hidden="true"><MailIcon /></span>
      <h3>{flow.step === "merge" ? "This e-mail already has an account" : title}</h3>
      {flow.step === "enter" && (
        <form className="si-form" noValidate onSubmit={submit}>
          <p className="si-sub">{text}</p>
          <div className={"si-field" + (flow.error ? " si-invalid" : "")}>
            <input className="si-input" type="email" autoComplete="email" autoFocus placeholder="you@example.com"
              aria-invalid={!!flow.error || undefined}
              value={email} onChange={(e) => { setEmail(e.target.value); flow.setError(""); }} />
            {flow.error && <p className="si-err" role="alert">{flow.error}</p>}
          </div>
          <button className="si-btn" type="submit" disabled={flow.busy || !ok}>{flow.busy ? <><Spinner />Sending code…</> : "Send code"}</button>
          <SignInOther flow={flow} />
          {onSkip && <button className="si-ghost" type="button" disabled={flow.busy} onClick={onSkip}>{skipLabel}</button>}
        </form>
      )}
      {flow.step === "code" && <CodeStep flow={flow} sentTo={email.trim()} confirmLabel="Confirm e-mail" />}
      {flow.step === "merge" && <MergeStep flow={flow} what="e-mail" />}
      {flow.step === "password" && <JoinPasswordStep ask={flow.joined.password} onDone={flow.finish} />}
    </div>
  );
}

/* A plain dialog around one of the boxes. Drawn on <body>: inside a page
   with an animation or transform, a fixed backdrop only covers that page's
   column, not the header and sides. */
export function ContactModal({ onClose, label, children }) {
  /* A stray tap beside the box, or Escape, must not throw away a code that
     was just sent or a request on its way: then only the cross closes it. */
  const settled = () => {
    const box = ref.current;
    if (!box) return true;
    if (box.querySelector(".si-resend")) return false;              /* a code was sent */
    if (box.querySelector(".si-spin")) return false; /* busy */
    if ([...box.querySelectorAll("input")].some((i) => i.type !== "checkbox" && i.value)) return false; /* typed */
    return true;
  };
  const softClose = () => { if (settled()) onClose?.(); };
  const ref = useDialog(true, softClose);
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="si-modal-wrap" role="presentation" onClick={softClose}>
      <div ref={ref} className="si-modal" role="dialog" aria-modal="true" aria-label={label} onClick={(e) => e.stopPropagation()}>
        <button type="button" className="si-modal-x" aria-label="Close" onClick={onClose}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg></button>
        {children}
      </div>
    </div>,
    document.body
  );
}

/* A one-line reminder with [Add] and a close cross; once closed it stays
   closed on this device (storeKey in localStorage). */
export function Nudge({ storeKey, text, addLabel = "Add", onAdd, notNow = "×" }) {
  const [hidden, setHidden] = useState(true);
  useEffect(() => { setHidden(remembered(storeKey)); }, [storeKey]);
  if (hidden) return null;
  return (
    <div className="si-nudge" role="status">
      <span>{text}</span>
      <button type="button" onClick={onAdd}>{addLabel}</button>
      <button type="button" className="si-nudge-x" aria-label={notNow === "×" ? "Dismiss" : undefined}
        onClick={() => { remember(storeKey); setHidden(true); }}>{notNow}</button>
    </div>
  );
}
