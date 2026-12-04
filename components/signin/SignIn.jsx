"use client";
/* ==========================================================================
   369 Mart — Sign in with your mobile number
   Number -> WhatsApp code -> in.  Create account = name + number -> code.
   "Sign in with email instead" for accounts made with an email; those are
   then asked once to add (and prove) a number.

   The mobile number is the customer's identity: it is the only thing a
   WhatsApp order and a website account share, so signing in by number is
   what brings the WhatsApp orders, addresses and wallet into the account.
   The code proves the phone is theirs - nobody can type someone else's
   number and open their account.

   Wire the backend through the props (all return Promises). Every prop has a
   demo default so the page works before the server is connected (demo code:
   123456).
   ========================================================================== */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useBrand } from "@/lib/brandClient";
import { clearReferral, takeReferral } from "@/lib/referral";
import { money, setCurrency, useCurrency } from "@/lib/money";
import { useResource } from "@/lib/useFetch";
import { Thumb, firstImage } from "@/components/home/shared";
import CountryPicker from "./CountryPicker";
import { JoinPasswordStep, SetPasswordForm } from "./AddContact";
import { cleanMobile, fetchMobileRule, mobileError, mobileHint } from "@/lib/phoneRule";
import Logo from "@/components/Logo";
import "@/components/admin/staff-signin.css";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const demo = {
  phoneForm: async () => ({
    ok: true, country: { code: "IN", name: "India", dial: "+91" },
    countries: [{ code: "IN", name: "India", dial: "+91" }, { code: "OM", name: "Oman", dial: "+968" }],
    phone: { length: 10, example: "9876543210" },
  }),
  phoneStart: async () => { await wait(700); return { ok: true, message: "We sent a 6-digit code to your WhatsApp.", resendIn: 60 }; },
  phoneVerify: async ({ code }) => {
    await wait(700);
    return code === "123456" ? { ok: true, name: "", joined: { orders: 0, addresses: 0 } }
      : { ok: false, field: "code", error: "That code is not right." };
  },
  emailSignIn: async (_email, password) => {
    await wait(900);
    if (password.length < 6) return { ok: false, error: "Email or password is incorrect." };
    return { ok: true, name: "" };
  },
  phonePasswordSignIn: async (_body) => {
    await wait(900);
    return { ok: false, field: "password", error: "Wrong number or password." };
  },
  forgotPassword: async () => { await wait(900); return { ok: true }; },
  emailCodeStart: async () => { await wait(700); return { ok: true, message: "If this e-mail has an account, we've sent a code.", resendIn: 60 }; },
  emailCodeVerify: async ({ code }) => {
    await wait(700);
    return code === "123456" ? { ok: true, name: "" } : { ok: false, field: "code", error: "That code is not right." };
  },
};
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const RESEND_SECONDS = 30;
const CODE_RESEND_SECONDS = 60;

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function strength(pw) {
  let s = 0;
  if (pw.length >= 8) s++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s++;
  if (/\d/.test(pw)) s++;
  if (/[^A-Za-z0-9]/.test(pw)) s++;
  return pw ? Math.max(1, s) : 0;
}
const STRENGTH = ["", "Weak", "Fair", "Good", "Strong"];

/* animates its own height when the step inside changes */
function Stage({ stepKey, dir, children }) {
  const outer = useRef(null);
  const inner = useRef(null);
  const [h, setH] = useState(null);
  useLayoutEffect(() => {
    if (!inner.current || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setH(inner.current.offsetHeight));
    ro.observe(inner.current);
    return () => ro.disconnect();
  }, []);
  return (
    <div className="si-stage" ref={outer} style={h ? { height: h + 12 } : undefined}>
      <div ref={inner}>
        <div key={stepKey} className={"si-step " + (dir < 0 ? "si-back" : "si-fwd")}>{children}</div>
      </div>
    </div>
  );
}

export function Spinner() {
  return <span className="si-spin" aria-hidden="true" />;
}

function Field({ id, label, error, hint, children, trailing }) {
  return (
    <div className={"si-field" + (error ? " si-invalid" : "")}>
      {label && <div className="si-label-row"><label htmlFor={id}>{label}</label>{trailing}</div>}
      {children}
      {error ? <p className="si-err" role="alert">{error}</p> : hint ? <p className="si-hint">{hint}</p> : null}
    </div>
  );
}

export function PasswordInput({ id, value, onChange, autoComplete, shake, invalid, onCaps }) {
  const [show, setShow] = useState(false);
  return (
    <div className={"si-pw si-input" + (shake ? " si-shake" : "")}>
      <input id={id} type={show ? "text" : "password"} autoComplete={autoComplete} value={value}
        aria-invalid={invalid || undefined}
        onKeyUp={(e) => onCaps?.(e.getModifierState?.("CapsLock"))}
        onChange={(e) => onChange(e.target.value)} />
      <button type="button" className="si-eye" aria-label={show ? "Hide password" : "Show password"} aria-pressed={show} onClick={() => setShow((s) => !s)}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" />
          <path className="si-eye-slash" d="M4 4l16 16" />
        </svg>
      </button>
    </div>
  );
}

/* Country chip + number. The chip opens a searchable list in the shop's own
   look (CountryPicker): type "india" or "91", Enter picks it. */
export function PhoneInput({ id, countries, country, onCountry, home, value, onChange, shake, invalid, placeholder, autoFocus, rule, floatLabel }) {
  const input = useRef(null);
  /* With the country's rule (lib/phoneRule.js) the box takes only what a
     mobile there can be: digits, the right first digit, the right length. */
  const clean = (v) => (rule ? cleanMobile(v, rule) : v.replace(/[^\d\s+()-]/g, ""));
  return (
    <div className={"si-phone si-input" + (floatLabel ? " si-float" : "") + (shake ? " si-shake" : "")}>
      {floatLabel && <label className="si-float-label" htmlFor={id}>{floatLabel}</label>}
      <CountryPicker countries={countries} value={country} onChange={onCountry} home={home}
        onPicked={() => input.current?.focus()} />
      <input ref={input} id={id} type="tel" inputMode={rule ? "numeric" : "tel"} autoComplete="tel-national" autoFocus={autoFocus}
        aria-invalid={invalid || undefined} placeholder={placeholder} maxLength={rule?.length ? rule.length + 6 : undefined}
        value={value} onChange={(e) => onChange(clean(e.target.value))} />
    </div>
  );
}

/* Six boxes; typing moves on, Backspace moves back, a pasted or autofilled
   code fills them all. */
export function CodeInput({ value, onChange, shake, onComplete, retry = 0 }) {
  const refs = useRef([]);
  /* A wrong code: keep the boxes and the digits (no remount, which used to
     throw the cursor back to the first box). Put the cursor on the last digit,
     selected, so typing replaces it and Backspace walks back. */
  const group = useRef(null);
  useEffect(() => {
    if (!retry) return;
    const g = group.current;
    if (g) { g.classList.remove("si-shake"); void g.offsetWidth; g.classList.add("si-shake"); }
    const last = refs.current[Math.max(0, Math.min(value.length, 6) - 1)];
    if (last) { last.focus(); last.select?.(); }
  }, [retry]); // eslint-disable-line react-hooks/exhaustive-deps
  const digits = (value + "      ").slice(0, 6).split("");
  const set = (next) => {
    const clean = next.replace(/\D/g, "").slice(0, 6);
    onChange(clean);
    if (clean.length === 6) onComplete?.(clean);
  };
  return (
    <div ref={group} className={"si-otp" + (shake ? " si-shake si-otp-bad" : "")} role="group" aria-label="6-digit code">
      {digits.map((d, i) => (
        <input key={i} ref={(el) => (refs.current[i] = el)} style={{ "--i": i }}
          className={d.trim() ? "si-filled" : ""} inputMode="numeric" maxLength={i === 0 ? 6 : 1}
          autoComplete={i === 0 ? "one-time-code" : "off"} autoFocus={i === 0 && !retry} aria-label={`Digit ${i + 1}`}
          onFocus={(e) => e.target.select()}
          value={d.trim()}
          onChange={(e) => {
            const typed = e.target.value.replace(/\D/g, "");
            if (typed.length > 1) { set(typed); refs.current[Math.min(typed.length, 5)]?.focus(); return; }
            const arr = value.split("");
            arr[i] = typed;
            set(arr.join("").slice(0, 6));
            if (typed && i < 5) refs.current[i + 1]?.focus();
          }}
          onKeyDown={(e) => {
            if (e.key === "Backspace" && !digits[i].trim() && i > 0) refs.current[i - 1]?.focus();
          }}
          onPaste={(e) => {
            const text = (e.clipboardData?.getData("text") || "").replace(/\D/g, "");
            if (text) { e.preventDefault(); set(text); refs.current[Math.min(text.length, 5)]?.focus(); }
          }} />
      ))}
    </div>
  );
}

const Check = () => (
  <span className="si-box" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg></span>
);
/* Mobile <-> Email or name: one small link under the field (was two tabs). */
function SignInSwitch({ mode, go }) {
  const toEmail = mode === "phone";
  return (
    <div className="si-switch">
      <button type="button" className="si-link" onClick={() => go(toEmail ? "email" : "phone", toEmail ? 1 : -1)}>
        {toEmail ? "Use email instead" : "Use mobile instead"}
      </button>
    </div>
  );
}

const BackIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>;

export function SignInCard({
  onPhoneForm = demo.phoneForm,
  onPhoneStart = demo.phoneStart,
  onPhoneVerify = demo.phoneVerify,
  onAddPhoneStart = demo.phoneStart,
  onAddPhoneVerify = demo.phoneVerify,
  onEmailSignIn = demo.emailSignIn,
  onPhonePasswordSignIn = demo.phonePasswordSignIn,
  onEmailCodeStart = demo.emailCodeStart,
  onEmailCodeVerify = demo.emailCodeVerify,
  onForgotPassword = demo.forgotPassword,
  onDone = () => {},
  onGuest,
  onModeChange,
  initialMode = "signin",
}) {
  const { name: shopName } = useBrand();
  /* phone | code | password | email | create | createemail | addphone | merge | setpw | joinpw | forgot | sent | done */
  const [mode, setMode] = useState(initialMode === "signin" ? "phone" : initialMode);
  const [dir, setDir] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState({ field: "", msg: "" });
  const [shakeKey, setShakeKey] = useState(0);
  const [notice, setNotice] = useState("");

  const [countries, setCountries] = useState([]);
  const [country, setCountry] = useState("");
  const [home, setHome] = useState(""); /* the shop's own country, pinned atop the list */
  const [hint, setHint] = useState(null);
  const [phone, setPhone] = useState("");
  const [purpose, setPurpose] = useState("signin"); /* signin | signup | add | email */
  const [otp, setOtp] = useState("");
  const [codeLeft, setCodeLeft] = useState(0);
  const [sentMsg, setSentMsg] = useState("");
  const [joined, setJoined] = useState(null);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [caps, setCaps] = useState(false);
  /* "Use password instead" on the mobile and e-mail steps; a code is the default. */
  const [usePw, setUsePw] = useState(false);
  const [agree, setAgree] = useState(true);
  const [left, setLeft] = useState(0);
  const [doneName, setDoneName] = useState("");
  const [code, setCode] = useState("");
  const [mergeText, setMergeText] = useState("");
  /* Has the typed number's / e-mail's account a password? Only then is
     "Use password instead" offered (4 Dec 2026). null: not asked yet. */
  const [hasPw, setHasPw] = useState(null);
  /* After joining two accounts: which password to keep ({ask, closed}). */
  const [joinAsk, setJoinAsk] = useState(null);
  /* Where the optional "Set a password" step goes next. */
  const [afterPw, setAfterPw] = useState("done");

  /* An invite link dropped the code here on its way past. Read it once the
     page is up rather than during render - localStorage does not exist on the
     server, and this component renders there first. */
  useEffect(() => {
    const saved = takeReferral();
    if (saved) setCode(saved);
  }, []);

  /* A refresh on the code step comes back to the code step, not the start:
     who the code went to, and the resend wait, kept for this tab only. A
     code is good for 10 minutes, so an older copy is dropped. Never the code
     itself or a password. */
  const restored = useRef(false);
  useEffect(() => {
    try {
      const s = JSON.parse(sessionStorage.getItem("si-code-step") || "null");
      if (s && Date.now() - s.at < 10 * 60 * 1000) {
        setPurpose(s.purpose || "signin");
        if (s.phone) setPhone(s.phone);
        if (s.country) setCountry(s.country);
        if (s.email) setEmail(s.email);
        if (s.name) setName(s.name);
        if (s.code) setCode(s.code);
        if (s.sentMsg) setSentMsg(s.sentMsg);
        setCodeLeft(Math.max(0, Math.ceil((s.until - Date.now()) / 1000)));
        setMode("code");
      } else sessionStorage.removeItem("si-code-step");
    } catch (e) { /* storage off: start at the beginning */ }
    restored.current = true;
  }, []);
  useEffect(() => {
    if (!restored.current) return;
    try {
      if (mode === "code") {
        const old = JSON.parse(sessionStorage.getItem("si-code-step") || "null");
        sessionStorage.setItem("si-code-step", JSON.stringify({
          purpose, phone, country, email, name, code, sentMsg,
          until: Date.now() + codeLeft * 1000,
          at: old && old.purpose === purpose && old.phone === phone && old.email === email ? old.at : Date.now(),
        }));
      } else sessionStorage.removeItem("si-code-step");
    } catch (e) { /* storage off */ }
  }, [mode, purpose, phone, country, email, name, code, sentMsg, codeLeft === 0]); // eslint-disable-line

  /* The default country comes from the shop's database (the company's
     country), never a hard-coded +91. */
  useEffect(() => {
    let live = true;
    Promise.resolve(onPhoneForm()).then((r) => {
      if (!live || !r?.ok) return;
      setCountries(r.countries || []);
      setCountry((c) => c || r.country?.code || "");
      setHome(r.country?.code || "");
      setHint(r.phone || null);
    }).catch(() => {});
    return () => { live = false; };
  }, [onPhoneForm]);

  /* The picked country's own rule (the first one comes with the form): the
     box then takes only a mobile that country can have. */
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

  const emailOk = EMAIL_RE.test(email.trim());
  /* Continue stays grey until the number looks complete for its country. */
  const phoneOk = !!phone.trim() && (rule ? !mobileError(phone.trim(), rule) : phone.replace(/\D/g, "").length >= 6);

  /* Ask the shop, a moment after typing stops, whether this account has a
     password. Unknown or no password: the code is the only way in. */
  useEffect(() => {
    const body = mode === "phone" && phoneOk ? { phone: phone.trim(), country }
      : mode === "email" && emailOk ? { email: email.trim() } : null;
    setHasPw(null);
    if (!body) return undefined;
    let live = true;
    const t = setTimeout(() => {
      fetch("/api/auth/has-password", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
        .then((r) => r.json()).then((d) => { if (live) setHasPw(!!d?.password); }).catch(() => {});
    }, 350);
    return () => { live = false; clearTimeout(t); };
  }, [mode, phone, country, email, phoneOk, emailOk]);
  /* A password box open for an account with none: back to the code. */
  useEffect(() => { if (hasPw === false && usePw) setUsePw(false); }, [hasPw]); // eslint-disable-line

  /* The page's coloured panel follows the step (e.g. "Check your WhatsApp"). */
  useEffect(() => { onModeChange?.(mode, purpose); }, [mode, purpose]); // eslint-disable-line

  useEffect(() => {
    if (mode !== "sent" || left <= 0) return;
    const t = setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [mode, left]);
  useEffect(() => {
    if (codeLeft <= 0) return;
    const t = setTimeout(() => setCodeLeft((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [codeLeft]);

  const go = (next, d = 1) => { setDir(d); setError({ field: "", msg: "" }); setNotice(""); setPassword(""); setUsePw(false); setMode(next); };
  const fail = (field, msg) => { setError({ field, msg }); setShakeKey((k) => k + 1); };
  const clear = () => { if (error.msg) setError({ field: "", msg: "" }); };
  const errFor = (f) => (error.field === f ? error.msg : "");
  const shakeK = (f) => f + (error.field === f ? shakeKey : 0);
  const dial = (countries.find((c) => c.code === country) || {}).dial || "";
  const shownNumber = `${dial} ${phone.trim()}`.trim();

  /* ---------------------------------------------------------- the code */

  async function sendCode(forPurpose) {
    if (forPurpose === "email" || forPurpose === "signupemail") {
      setBusy(true);
      const r = await onEmailCodeStart(forPurpose === "email" ? { email: email.trim() }
        : { email: email.trim(), purpose: "signup", name: name.trim() });
      setBusy(false);
      return r;
    }
    const body = { phone: phone.trim(), country, purpose: forPurpose };
    if (forPurpose === "signup") body.name = name.trim();
    setBusy(true);
    const r = forPurpose === "add" ? await onAddPhoneStart(body) : await onPhoneStart(body);
    setBusy(false);
    return r;
  }

  async function submitPhone(e) {
    e.preventDefault();
    if (usePw) return submitPhonePassword();
    return startPhoneCode();
  }

  async function startPhoneCode(note = "") {
    if (!phone.trim()) return fail("phone", "Enter your mobile number.");
    if (rule && mobileError(phone.trim(), rule)) return fail("phone", mobileError(phone.trim(), rule) + ".");
    const r = await sendCode("signin");
    if (!r?.ok) {
      if (r?.signup) setNotice("signup");
      return fail("phone", r?.error || "Couldn't send the code. Try again.");
    }
    setPurpose("signin"); setOtp(""); setSentMsg(note || r.message || ""); setCodeLeft(r.resendIn || CODE_RESEND_SECONDS);
    go("code");
  }

  async function submitCreate(e) {
    e.preventDefault();
    if (name.trim().length < 2) return fail("name", "Enter your name as it should appear on deliveries.");
    if (!phone.trim()) return fail("phone", "Enter your mobile number.");
    if (rule && mobileError(phone.trim(), rule)) return fail("phone", mobileError(phone.trim(), rule) + ".");
    if (!agree) return fail("agree", "Accept the Terms to create an account.");
    const r = await sendCode("signup");
    if (!r?.ok) {
      if (r?.signin) {
        /* Already a customer: straight to signing in, number filled in. */
        go("phone", -1);
        setNotice("signin");
        return;
      }
      return fail(r?.field || "phone", r?.error || "Couldn't send the code. Try again.");
    }
    setPurpose("signup"); setOtp(""); setSentMsg(r.message || ""); setCodeLeft(r.resendIn || CODE_RESEND_SECONDS);
    go("code");
  }

  async function submitAddPhone(e) {
    e.preventDefault();
    if (!phone.trim()) return fail("phone", "Enter your mobile number.");
    const r = await sendCode("add");
    if (!r?.ok) return fail("phone", r?.error || "Couldn't send the code. Try again.");
    setPurpose("add"); setOtp(""); setSentMsg(r.message || ""); setCodeLeft(r.resendIn || CODE_RESEND_SECONDS);
    go("code");
  }

  /* Create an account with an e-mail: name + e-mail -> code -> in. The mobile
     number is asked for next, and can be skipped for now. */
  async function submitCreateEmail(e) {
    e.preventDefault();
    if (name.trim().length < 2) return fail("name", "Enter your name as it should appear on deliveries.");
    if (!emailOk) return fail("email", "Enter your e-mail, like you@example.com.");
    if (!agree) return fail("agree", "Accept the Terms to create an account.");
    const r = await sendCode("signupemail");
    if (!r?.ok) {
      if (r?.field === "email") setNotice("emailtaken");
      return fail("email", r?.error || "Couldn't send the code. Try again.");
    }
    setPurpose("signupemail"); setOtp(""); setSentMsg(r.message || ""); setCodeLeft(r.resendIn || CODE_RESEND_SECONDS);
    go("code");
  }

  async function resend() {
    setError({ field: "", msg: "" });
    const r = await sendCode(purpose);
    if (!r?.ok) return fail("code", r?.error || "Couldn't send the code. Try again.");
    setOtp(""); setSentMsg(r.message || ""); setCodeLeft(r.resendIn || CODE_RESEND_SECONDS);
  }

  async function verify(value = otp, withPassword, merge) {
    if (value.length !== 6) return fail("code", "Enter the 6-digit code.");
    if (purpose === "email" || purpose === "signupemail") {
      const body = { email: email.trim(), code: value };
      if (purpose === "signupemail") {
        body.purpose = "signup"; body.name = name.trim();
        body.referral = code.trim().toUpperCase() || undefined;
      }
      setBusy(true);
      const r = await onEmailCodeVerify(body);
      setBusy(false);
      if (!r?.ok) return fail("code", r?.error || "That code is not right.");
      if (purpose === "signupemail") clearReferral();
      setDoneName(r.name || (purpose === "signupemail" ? name.trim() : ""));
      const next = r.needPhone ? "addphone" : "done";
      /* A new account: a password is offered once, and can be skipped. */
      if (purpose === "signupemail" && !r.hasPassword) { setAfterPw(next); go("setpw"); return; }
      /* An account with no proven number adds one before anything else. */
      if (r.needPhone) { setPhone(""); go("addphone"); return; }
      go("done");
      return;
    }
    const body = { phone: phone.trim(), country, purpose: purpose === "add" ? undefined : purpose, code: value };
    if (purpose === "signup") { body.name = name.trim(); body.referral = code.trim().toUpperCase() || undefined; }
    if (withPassword) body.password = withPassword;
    if (merge) body.merge = true;
    setBusy(true);
    const r = purpose === "add" ? await onAddPhoneVerify(body) : await onPhoneVerify(body);
    setBusy(false);
    if (!r?.ok) {
      /* The number already has an account: offer to carry on in that one. */
      if (r?.mergeOffer) { setMergeText(r.text || ""); go("merge"); return; }
      if (r?.needPassword) {
        if (mode !== "password") { go("password"); return; }
        return fail("password", r.error);
      }
      if (r?.field === "password") return fail("password", r.error);
      return fail("code", r?.error || "That code is not right.");
    }
    if (purpose === "signup") clearReferral();
    setJoined(r.joined || null);
    setDoneName(r.name || name.trim());
    /* Two accounts were joined, and a password is to be settled once. */
    if (r.password?.ask) { setJoinAsk(r.password); go("joinpw"); return; }
    /* A new account: a password is offered once, and can be skipped. */
    if (purpose === "signup" && r.created && !r.hasPassword) { setAfterPw("done"); go("setpw"); return; }
    go("done");
  }

  /* ---------------------------------------------------------- email */

  async function submitEmail(e) {
    e.preventDefault();
    if (!email.trim()) return fail("email", "Enter your email or name.");
    if (!password) return fail("password", "Enter your password.");
    setBusy(true);
    const r = await onEmailSignIn(email.trim(), password, true);
    setBusy(false);
    if (r?.noPassword && emailOk) { setUsePw(false); setHasPw(false); return startEmailCode(r.error); }
    if (!r?.ok) return fail("password", r?.error || "Email or password is incorrect.");
    setDoneName(r.name || "");
    /* An account with no proven number adds one before anything else. */
    if (r.needPhone) { setPhone(""); go("addphone"); return; }
    go("done");
  }

  /* Mobile number + password, for an account that has one. */
  async function submitPhonePassword() {
    if (!phone.trim()) return fail("phone", "Enter your mobile number.");
    if (rule && mobileError(phone.trim(), rule)) return fail("phone", mobileError(phone.trim(), rule) + ".");
    if (!password) return fail("password", "Enter your password.");
    setBusy(true);
    const r = await onPhonePasswordSignIn({ phone: phone.trim(), country, password, remember: true });
    setBusy(false);
    /* No password on this account: a code goes out instead, and says so. */
    if (r?.noPassword) { setUsePw(false); setHasPw(false); return startPhoneCode(r.error); }
    if (!r?.ok) return fail(r?.field === "phone" ? "phone" : "password", r?.error || "Wrong number or password.");
    setDoneName(r.name || "");
    if (r.needPhone) { setPhone(""); go("addphone"); return; }
    go("done");
  }

  const togglePw = () => { setUsePw((v) => !v); setPassword(""); setError({ field: "", msg: "" }); setNotice(""); };
  /* Only for an account that has a password (and while one is being typed). */
  const pwToggle = (hasPw || usePw) && (
    <div className="si-switch si-pw-switch">
      <button type="button" className="si-link" onClick={togglePw}>
        {usePw ? "Use a code instead" : "Use password instead"}
      </button>
    </div>
  );
  const pwField = (
    <Field id="si-pw" label="Password" error={errFor("password")} hint={caps ? "Caps Lock is on." : ""}
      trailing={<button type="button" className="si-link si-right" onClick={() => go("forgot")}>Forgot password?</button>}>
      <PasswordInput id="si-pw" key={shakeK("password")} value={password}
        shake={error.field === "password"} invalid={!!errFor("password")} autoComplete="current-password"
        onCaps={setCaps} onChange={(v) => { setPassword(v); clear(); }} />
    </Field>
  );

  /* E-mail sign-in, code first: the e-mail gets a 6-digit code. */
  async function submitEmailCode(e) {
    e?.preventDefault();
    return startEmailCode();
  }

  async function startEmailCode(note = "") {
    if (!emailOk) return fail("email", "Enter your email to get a code.");
    const r = await sendCode("email");
    if (!r?.ok) {
      /* No account with this e-mail: offer sign-up, like the mobile sign-in. */
      if (r?.signup) setNotice("signupemail");
      return fail("email", r?.error || "Couldn't send the code. Try again.");
    }
    setPurpose("email"); setOtp(""); setSentMsg(note || r.message || ""); setCodeLeft(r.resendIn || CODE_RESEND_SECONDS);
    go("code");
  }

  async function submitForgot(e) {
    e?.preventDefault();
    if (!emailOk) return fail("email", "Enter the email you signed up with.");
    setBusy(true);
    const r = await onForgotPassword(email.trim());
    setBusy(false);
    if (!r?.ok) return fail("email", r?.error || "Couldn't send the link. Try again.");
    setLeft(RESEND_SECONDS);
    if (mode !== "sent") go("sent");
  }

  const byEmail = purpose === "email" || purpose === "signupemail";
  const firstName = doneName.split(/\s+/)[0] || "";
  const phonePlaceholder = hint?.example || "Mobile number";

  const phoneField = (autoFocus, label = "Mobile number", float = false) => (
    <Field id="si-phone" label={float ? null : label} error={errFor("phone")}
      hint={countries.length ? `${rule ? mobileHint(rule) + ". " : ""}We'll send a 6-digit code to this number on WhatsApp.` : ""}>
      <PhoneInput id="si-phone" key={shakeK("phone")} countries={countries.length ? countries : [{ code: country, dial: "" }]}
        country={country} home={home} onCountry={(c) => { setCountry(c); clear(); }}
        value={phone} onChange={(v) => { setPhone(v); clear(); setNotice(""); }} rule={rule}
        shake={error.field === "phone"} invalid={!!errFor("phone")} placeholder={phonePlaceholder} autoFocus={autoFocus}
        floatLabel={float ? label : undefined} />
    </Field>
  );

  const emailField = (autoFocus, { label = "Email", loose = false } = {}) => (
    <Field id="si-email" label={label} error={errFor("email")}>
      <input id="si-email" key={shakeK("email")}
        className={"si-input" + (error.field === "email" ? " si-shake" : "")}
        type={loose ? "text" : "email"} autoComplete={loose ? "username" : "email"} autoFocus={autoFocus} placeholder={loose ? "you@example.com or your name" : "you@example.com"}
        value={email} onChange={(e) => { setEmail(e.target.value); clear(); if (notice === "signupemail") setNotice(""); }} />
    </Field>
  );

  return (
    <section className="si-card" aria-labelledby="si-title">
      <Stage stepKey={mode} dir={dir}>
        {mode === "phone" && (
          <>
            <header className="si-head si-head-sm">
              <h1 id="si-title">Sign in for the best experience</h1>
              <p>Enter your mobile number to continue</p>
            </header>
            {notice === "signin" && (
              <p className="si-note" role="status">You already have an account with this number. Sign in below.</p>
            )}
            <form onSubmit={submitPhone} noValidate className="si-form">
              {phoneField(true, "Mobile number", true)}
              <div className="si-ways">{pwToggle}<SignInSwitch mode={mode} go={go} /></div>
              {usePw && pwField}
              {notice === "signup" && (
                <button type="button" className="si-ghost" onClick={() => go("create")}>Create an account with this number</button>
              )}
              <p className="si-terms">
                By continuing, you agree to {shopName}'s <a href="/terms">Terms of Use</a> and <a href="/privacy">Privacy Policy</a>.
              </p>
              <button className="si-btn" type="submit" disabled={busy || !phoneOk || (usePw && !password)}>
                {busy ? <><Spinner />{usePw ? "Signing in…" : "Sending code…"}</> : usePw ? "Sign in" : "Continue"}
              </button>
            </form>
            <div className="si-or"><span>New to {shopName}?</span></div>
            <button type="button" className="si-ghost" onClick={() => go("create")}>Create an account</button>
            {onGuest && (
              <button type="button" className="si-guest" onClick={onGuest}>
                Checkout as guest <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
              </button>
            )}
          </>
        )}

        {mode === "code" && (
          <>
            <button type="button" className="si-back-btn"
              onClick={() => go(purpose === "signup" ? "create" : purpose === "signupemail" ? "createemail" : purpose === "add" ? "addphone" : purpose === "email" ? "email" : "phone", -1)}>
              <BackIcon />{byEmail ? "Change email" : "Change number"}
            </button>
            <header className="si-head">
              {!byEmail && (
                <span className="si-badge si-wa" aria-hidden="true">
                  <svg viewBox="0 0 24 24"><path d="M4 20l1.3-3.9A8 8 0 1 1 8 19z" /><path d="M9 9.5c0 3 2.5 5.5 5.5 5.5l1.2-1.4-2-1-1 1a4 4 0 0 1-2.3-2.3l1-1-1-2z" /></svg>
                </span>
              )}
              <h1 id="si-title">Enter the code</h1>
              {byEmail
                ? <p>{sentMsg || "We sent a 6-digit code to"} <b>{email.trim()}</b></p>
                : <p>{sentMsg || "We sent a 6-digit code to your WhatsApp."} <b>{shownNumber}</b></p>}
            </header>
            <form onSubmit={(e) => { e.preventDefault(); verify(); }} noValidate className="si-form">
              <CodeInput retry={error.field === "code" ? shakeKey : 0} value={otp} shake={error.field === "code"}
                onChange={(v) => { setOtp(v); clear(); }} onComplete={(v) => { if (!busy) verify(v); }} />
              {errFor("code") && <p className="si-err" role="alert">{errFor("code")}</p>}
              <button className="si-btn" type="submit" disabled={busy}>
                {busy ? <><Spinner />Checking…</> : purpose === "add" ? "Confirm number" : purpose === "signupemail" ? "Create account" : "Sign in"}
              </button>
            </form>
            <p className="si-resend" aria-live="polite">
              {codeLeft > 0 ? <>Resend code in <b>0:{String(codeLeft).padStart(2, "0")}</b></> :
                <>Didn't get it? <button type="button" className="si-link" disabled={busy} onClick={resend}>Send a new code</button></>}
            </p>
          </>
        )}

        {mode === "password" && (
          <>
            <button type="button" className="si-back-btn" onClick={() => go("code", -1)}><BackIcon />Back</button>
            <header className="si-head">
              <h1 id="si-title">Confirm it's your account</h1>
              <p>This number was saved on an account but never confirmed. Enter that account's password once - after this, your number is enough.</p>
            </header>
            <form onSubmit={(e) => { e.preventDefault(); if (!password) return fail("password", "Enter your password."); verify(otp, password); }}
              noValidate className="si-form">
              <Field id="si-cpw" label="Password" error={errFor("password")} hint={caps ? "Caps Lock is on." : ""}>
                <PasswordInput id="si-cpw" key={shakeK("password")} value={password}
                  shake={error.field === "password"} invalid={!!errFor("password")} autoComplete="current-password"
                  onCaps={setCaps} onChange={(v) => { setPassword(v); clear(); }} />
              </Field>
              <button className="si-btn" type="submit" disabled={busy}>
                {busy ? <><Spinner />Signing in…</> : "Sign in"}
              </button>
            </form>
          </>
        )}

        {mode === "email" && (
          <>
            <header className="si-head si-head-sm">
              <h1 id="si-title">{usePw ? "Sign in with email or name" : "Sign in with email"}</h1>
              <p>{usePw ? "For accounts made with an email. You'll add your mobile number next, once."
                : "We'll send a 6-digit code to your e-mail. You'll add your mobile number next, once."}</p>
            </header>
            {usePw ? (
              <form onSubmit={submitEmail} noValidate className="si-form">
                {emailField(true, { label: "Email or name", loose: true })}
                <div className="si-ways">{pwToggle}<SignInSwitch mode={mode} go={go} /></div>
                {pwField}
                <button className="si-btn" type="submit" disabled={busy}>
                  {busy ? <><Spinner />Signing in…</> : "Sign in"}
                </button>
              </form>
            ) : (
              <form onSubmit={submitEmailCode} noValidate className="si-form">
                {emailField(true)}
                <div className="si-ways">{pwToggle}<SignInSwitch mode={mode} go={go} /></div>
                {notice === "signupemail" && (
                  <button type="button" className="si-ghost" onClick={() => go("createemail")}>Create an account with this e-mail</button>
                )}
                <button className="si-btn" type="submit" disabled={busy || !emailOk}>
                  {busy ? <><Spinner />Sending code…</> : "Continue"}
                </button>
              </form>
            )}
          </>
        )}

        {mode === "addphone" && (
          <>
            <header className="si-head">
              <h1 id="si-title">Add your mobile number</h1>
              <p>Your number is how {shopName} knows you - on the website, the app and WhatsApp. Any orders you placed on WhatsApp join your account.</p>
            </header>
            <form onSubmit={submitAddPhone} noValidate className="si-form">
              {phoneField(true)}
              <button className="si-btn" type="submit" disabled={busy}>
                {busy ? <><Spinner />Sending code…</> : "Send code on WhatsApp"}
              </button>
              <button type="button" className="si-ghost" disabled={busy} onClick={() => go("done")}>Skip for now</button>
              <p className="si-hint si-center">You can add it later from your account. Order updates on WhatsApp need it.</p>
            </form>
          </>
        )}

        {mode === "merge" && (
          <>
            <header className="si-head">
              <h1 id="si-title">This number already has an account</h1>
              <p>{mergeText || `This mobile number already belongs to a ${shopName} account. Use that account from now on?`}</p>
            </header>
            <div className="si-form">
              {errFor("code") && <p className="si-err" role="alert">{errFor("code")}</p>}
              <button className="si-btn" type="button" disabled={busy} onClick={() => verify(otp, undefined, true)}>
                {busy ? <><Spinner />Joining…</> : "Yes, use my existing account"}
              </button>
              <button type="button" className="si-ghost" disabled={busy} onClick={() => { setPhone(""); go("addphone", -1); }}>Cancel</button>
            </div>
          </>
        )}

        {mode === "setpw" && (
          <>
            <header className="si-head">
              <h1 id="si-title">Set a password (optional)</h1>
              <p>You can always sign in with a code. A password is a second way in.</p>
            </header>
            <SetPasswordForm onDone={() => (afterPw === "addphone" ? (setPhone(""), go("addphone")) : go("done"))}
              onSkip={() => (afterPw === "addphone" ? (setPhone(""), go("addphone")) : go("done"))} />
          </>
        )}

        {mode === "joinpw" && (
          <>
            <header className="si-head">
              <h1 id="si-title">Your accounts are joined</h1>
              <p>Sign in with your number, your e-mail, or your password.</p>
            </header>
            <JoinPasswordStep ask={joinAsk} onDone={() => go("done")} />
          </>
        )}

        {mode === "createemail" && (
          <>
            <button type="button" className="si-back-btn" onClick={() => go("create", -1)}><BackIcon />Use mobile instead</button>
            <header className="si-head">
              <h1 id="si-title">Create your account</h1>
              <p>Your name and e-mail. We'll send a 6-digit code to your e-mail.</p>
            </header>
            <form onSubmit={submitCreateEmail} noValidate className="si-form">
              <Field id="si-name" label="Full name" error={errFor("name")}>
                <input id="si-name" key={shakeK("name")}
                  className={"si-input" + (error.field === "name" ? " si-shake" : "")}
                  autoComplete="name" autoFocus placeholder="As on your delivery label"
                  value={name} onChange={(e) => { setName(e.target.value); clear(); setNotice(""); }} />
              </Field>
              {emailField(false)}
              {notice === "emailtaken" && (
                <button type="button" className="si-ghost" onClick={() => go("email")}>Sign in instead</button>
              )}
              <Field id="si-code" label="Referral code" error={errFor("ref")}
                hint="Optional. If a friend invited you, their reward lands when you order.">
                <input id="si-code" className="si-input si-code" autoComplete="off" placeholder="369ABCD"
                  value={code} onChange={(e) => { setCode(e.target.value.toUpperCase()); clear(); }} />
              </Field>
              <label className={"si-check" + (error.field === "agree" ? " si-check-err" : "")}>
                <input type="checkbox" checked={agree} onChange={(e) => { setAgree(e.target.checked); clear(); }} />
                <Check />
                <span>I agree to the <a href="/terms">Terms of Use</a> and <a href="/privacy">Privacy Policy</a></span>
              </label>
              {errFor("agree") && <p className="si-err" role="alert">{errFor("agree")}</p>}
              <button className="si-btn" type="submit" disabled={busy || !emailOk}>
                {busy ? <><Spinner />Sending code…</> : "Continue"}
              </button>
            </form>
          </>
        )}

        {mode === "create" && (
          <>
            <button type="button" className="si-back-btn" onClick={() => go("phone", -1)}><BackIcon />Sign in instead</button>
            <header className="si-head">
              <h1 id="si-title">Create your account</h1>
              <p>Your name and mobile number. Already ordered on WhatsApp? Those orders come with you.</p>
            </header>
            <form onSubmit={submitCreate} noValidate className="si-form">
              <Field id="si-name" label="Full name" error={errFor("name")}>
                <input id="si-name" key={shakeK("name")}
                  className={"si-input" + (error.field === "name" ? " si-shake" : "")}
                  autoComplete="name" autoFocus placeholder="As on your delivery label"
                  value={name} onChange={(e) => { setName(e.target.value); clear(); }} />
              </Field>
              {phoneField(false)}
              <div className="si-switch">
                <button type="button" className="si-link" onClick={() => go("createemail", 1)}>Use email instead</button>
              </div>
              <Field id="si-code" label="Referral code" error={errFor("code")}
                hint="Optional. If a friend invited you, their reward lands when you order.">
                <input id="si-code" className="si-input si-code"
                  autoComplete="off" placeholder="369ABCD"
                  value={code}
                  onChange={(e) => { setCode(e.target.value.toUpperCase()); clear(); }} />
              </Field>
              <label className={"si-check" + (error.field === "agree" ? " si-check-err" : "")}>
                <input type="checkbox" checked={agree} onChange={(e) => { setAgree(e.target.checked); clear(); }} />
                <Check />
                <span>I agree to the <a href="/terms">Terms of Use</a> and <a href="/privacy">Privacy Policy</a></span>
              </label>
              {errFor("agree") && <p className="si-err" role="alert">{errFor("agree")}</p>}
              <button className="si-btn" type="submit" disabled={busy}>
                {busy ? <><Spinner />Sending code…</> : "Continue"}
              </button>
            </form>
          </>
        )}

        {mode === "forgot" && (
          <>
            <button type="button" className="si-back-btn" onClick={() => go("email", -1)}><BackIcon />Back to sign in</button>
            <header className="si-head">
              <span className="si-badge" aria-hidden="true">
                <svg viewBox="0 0 24 24"><rect x="4" y="10" width="16" height="11" rx="2.5" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></svg>
              </span>
              <h1 id="si-title">Reset your password</h1>
              <p>Enter your account email and we'll send you a link to set a new password. Or <button type="button" className="si-link" onClick={() => go("phone", -1)}>sign in with your mobile number</button> - no password needed.</p>
            </header>
            <form onSubmit={submitForgot} noValidate className="si-form">
              {emailField(true)}
              <button className="si-btn" type="submit" disabled={busy}>
                {busy ? <><Spinner />Sending link…</> : "Send reset link"}
              </button>
            </form>
          </>
        )}

        {mode === "sent" && (
          <div className="si-done">
            <span className="si-badge si-mail" aria-hidden="true">
              <svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="M3.5 6.5l8.5 6.5 8.5-6.5" /></svg>
            </span>
            <h1 id="si-title">Check your inbox</h1>
            <p>We sent a reset link to <b>{email.trim()}</b>.</p>
            <button className="si-btn" type="button" onClick={() => go("email", -1)}>Back to sign in</button>
            <p className="si-resend" aria-live="polite">
              {left > 0 ? <>Resend link in <b>0:{String(left).padStart(2, "0")}</b></> :
                <>Didn't get it? Check spam, or <button type="button" className="si-link" onClick={() => submitForgot()}>resend link</button></>}
            </p>
          </div>
        )}

        {mode === "done" && (
          <div className="si-done">
            <svg className="si-done-mark" viewBox="0 0 64 64" aria-hidden="true">
              <circle cx="32" cy="32" r="28" /><path d="M20 33l8 8 16-17" />
            </svg>
            <h1 id="si-title">{firstName ? `You're in, ${firstName}` : "You're signed in"}</h1>
            {joined && (joined.orders > 0 || joined.addresses > 0) ? (
              <p>We found {plural(joined.orders, "WhatsApp order", "WhatsApp orders")} and {plural(joined.addresses, "address", "addresses")} - they're in your account now.</p>
            ) : (
              <p>Your cart, orders and saved addresses now follow you on every device.</p>
            )}
            <button className="si-btn" type="button" onClick={onDone}>Continue shopping</button>
          </div>
        )}
      </Stage>

      {(mode === "create" || mode === "createemail") && (
        <p className="si-legal">
          By continuing you agree to {shopName}'s <a href="/terms">Terms of Use</a> and <a href="/privacy">Privacy Policy</a>.
        </p>
      )}
    </section>
  );
}

/* Three of the shop's own products, from the feed the home page loads - the
   panel used to show three made-up ones (coffee beans in a computer shop).
   Ones with a photo first; a shop that cannot be reached, or has nothing on
   sale, shows no tiles rather than invented ones. */
function useShowcase() {
  const { data: feed } = useResource("/home");
  useEffect(() => { if (feed?.currency) setCurrency(feed.currency); }, [feed]);
  useCurrency();
  return useMemo(() => {
    const { currency, ...modes } = feed || {};
    const seen = new Set();
    const items = Object.values(modes)
      .flatMap((m) => (m?.sections || []).flatMap((s) => s.items || []))
      .filter((p) => p?.id != null && Number(p.price) > 0 && p.stock !== 0 && !seen.has(p.id) && seen.add(p.id));
    return [...items.filter(firstImage), ...items.filter((p) => !firstImage(p))].slice(0, 3);
  }, [feed]);
}

export function SignInAside() {
  const { name: shopName } = useBrand();
  const tiles = useShowcase();
  return (
    <aside className="si-aside" aria-label="Why sign in">
      <div className="si-aside-copy">
        <p className="si-eyebrow">{shopName} account</p>
        <h2>One number for the website and WhatsApp.</h2>
        <ul className="si-perks">
          <li><span><svg viewBox="0 0 24 24"><path d="M3 7h11v9H3zM14 10h4l3 3v3h-7" /><circle cx="7" cy="17.5" r="1.8" /><circle cx="17" cy="17.5" r="1.8" /></svg></span>Track every order live, from packing to your door</li>
          <li><span><svg viewBox="0 0 24 24"><path d="M5 4h14v16l-3-2-2 2-2-2-2 2-2-2-3 2z" /><path d="M9 9h6M9 13h4" /></svg></span>Orders placed on WhatsApp show up in My Orders</li>
          <li><span><svg viewBox="0 0 24 24"><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.5" /></svg></span>Home, Work and other addresses saved for checkout</li>
          <li><span><svg viewBox="0 0 24 24"><path d="M4 12a8 8 0 1 0 2.4-5.7" /><path d="M4 4v4.5h4.5" /></svg></span>Buy again from past orders in one tap</li>
        </ul>
      </div>
      {tiles.length > 0 && (
        <div className="si-tiles" aria-hidden="true">
          {tiles.map((p, n) => (
            <div className="si-tile" key={p.id} style={{ "--n": n }}>
              <div className="si-tile-img"><Thumb p={p} /></div>
              <div className="si-tile-txt"><span>{p.name}</span><strong>{money(p.price)}</strong></div>
            </div>
          ))}
        </div>
      )}
      <p className="si-trust">
        <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10" width="14" height="10" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></svg>
        Sign in with a code sent to your WhatsApp. We never share or sell your number.
      </p>
    </aside>
  );
}

/* What the coloured panel says on each step. */
function panelText(mode, purpose, shopName = "369 Mart") {
  switch (mode) {
    case "code": return purpose === "email" || purpose === "signupemail"
      ? ["Check your e-mail", "We've sent you a 6-digit code. Type it in to continue."]
      : ["Check your WhatsApp", "We've sent you a 6-digit code. Type it in to continue."];
    case "password": return ["Almost there", "One quick check that this account is yours."];
    case "merge": return ["One account", "Keep your orders, addresses and wallet together."];
    case "createemail": return [`Join ${shopName}`, "Sign up with your e-mail. Add your mobile number next for WhatsApp updates."];
    case "create": return [`Join ${shopName}`, "One account for the website, the app and your WhatsApp orders."];
    case "addphone": return ["One last step", "Add your mobile number so your orders and updates reach you. You can skip it for now."];
    case "forgot": case "sent": return ["Forgot your password?", "No problem - we'll help you back in."];
    case "done": return ["Welcome", "Happy shopping!"];
    default: return ["Sign in", "Sign in to see your orders, offers, rewards and saved addresses."];
  }
}

const PANEL_PICS = ["a-audio", "a-baskets", "a-chargers", "a-lighting"];

/* Two-panel card: brand-colour panel on the left (logo, heading, a few of
   the shop's own category pictures), the sign-in steps on the right. On a
   phone the panel becomes a slim strip above the form. */
export default function SignInPage({ banner, ...props }) {
  const [step, setStep] = useState(["phone", "signin"]);
  const { name: shopName } = useBrand();
  const [title, line] = panelText(step[0], step[1], shopName);
  return (
    <div className="sp-page">
      <div className="sp-card">
        <aside className="sp-panel" aria-label={`${shopName} account`}>
          <a className="sp-logo" href="/" aria-label={`${shopName} home`}>
            <Logo onDark />
          </a>
          <div className="sp-copy" aria-live="polite">
            <h2>{title}</h2>
            <p>{line}</p>
          </div>
          <div className="sp-pics" aria-hidden="true">
            {PANEL_PICS.map((n) => <span key={n}><img src={`/images/categories/${n}.svg`} alt="" /></span>)}
          </div>
        </aside>
        <main className="sp-main">
          <div className="si-page">
            {banner}
            <SignInCard {...props} onModeChange={(m, p) => setStep([m, p])} />
            <a className="sp-back" href="/">← Back to the store</a>
          </div>
        </main>
      </div>
    </div>
  );
}
