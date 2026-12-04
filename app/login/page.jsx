"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import SignInPage from "@/components/signin/SignIn";

/* Every call goes to our own /api/auth/* routes, which talk to Odoo server-side.
   The answers already have the shape the sign-in card expects. */
const api = async (path, body) => {
  try {
    const r = await fetch(`/api/auth/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return await r.json();
  } catch (e) {
    return { ok: false, error: "Can't reach the server. Try again." };
  }
};

/* The country picker: default country and list from the shop's database. */
const phoneForm = async () => {
  try {
    const r = await fetch("/api/auth/phone-form");
    return await r.json();
  } catch (e) {
    return { ok: false };
  }
};

export default function LoginRoute() {
  const router = useRouter();
  /* ?add=phone: a signed-in account with no proven number lands here first. */
  const [addPhone, setAddPhone] = useState(false);
  /* ?again=1: the shop no longer accepted this browser's sign-in. */
  const [again, setAgain] = useState(false);
  /* ?mode=email: "Sign in with that e-mail" from the add-e-mail box. */
  const [byEmail, setByEmail] = useState(false);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    setAddPhone(q.get("add") === "phone");
    setAgain(q.get("again") === "1");
    setByEmail(q.get("mode") === "email");
  }, []);
  const after = () => {
    const next = new URLSearchParams(window.location.search).get("next");
    /* Only a path on this site. "//evil.com" also starts with "/", and a
       browser reads it as another host - as it does "/\evil.com". */
    const safe = next && next.startsWith("/") && !next.startsWith("//") && !next.includes("\\");
    /* After signing in: always the home page (4 Dec 2026), except a basket
       on its way to paying, which goes back to the checkout or cart. */
    const keep = safe && /^\/(checkout|cart)(\/|\?|$)/.test(next);
    router.push(keep ? next : "/");
  };
  return (
    <SignInPage
        key={addPhone ? "add" : byEmail ? "email" : "in"}
        banner={again && !addPhone && (
          <p className="lg-again" role="status">You were signed out. Please sign in again to see your account.</p>
        )}
        initialMode={addPhone ? "addphone" : byEmail ? "email" : "signin"}
        onGuest={() => router.push("/cart")}
        onDone={after}
        onPhoneForm={phoneForm}
        onPhoneStart={(body) => api("phone/start", body)}
        onPhoneVerify={(body) => api("phone/verify", body)}
        onAddPhoneStart={(body) => api("phone/add-start", body)}
        onAddPhoneVerify={(body) => api("phone/add-verify", body)}
        onEmailCodeStart={(body) => api("email/start", body)}
        onEmailCodeVerify={(body) => api("email/verify", body)}
        onEmailSignIn={(login, password, remember) => api("login", { login, password, remember })}
        onPhonePasswordSignIn={(body) => api("login", body)}
        onForgotPassword={(email) => api("forgot", { email })}
      />
  );
}
