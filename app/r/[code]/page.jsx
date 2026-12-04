/* An invite link.
 *
 * `/369mart/referrals` hands a shopper `369mart.in/r/<their code>`, which had
 * nowhere to land - so an invite could be sent but never followed, and the
 * referral it was meant to start could never happen.
 *
 * The code has to survive the hop to sign-up, so it is remembered before the
 * redirect rather than carried in the URL: a shopper often browses first and
 * signs up later, and a query string does not last that long.
 */
"use client";

import { useEffect, useState } from "react";
import { useBrand } from "@/lib/brandClient";
import { useParams, useRouter } from "next/navigation";
import { rememberReferral } from "@/lib/referral";

/* A code is letters, digits, - or _; anything else (or nothing) is a broken link. */
const cleanCode = (raw) => {
  let c = Array.isArray(raw) ? raw[0] : raw;
  try { c = decodeURIComponent(c || ""); } catch (e) { c = ""; }
  c = c.trim();
  return /^[A-Za-z0-9_-]{3,40}$/.test(c) ? c : "";
};

export default function ReferralLanding() {
  const { name: shopName } = useBrand();
  const { code } = useParams();
  const router = useRouter();
  const good = cleanCode(code);
  const [stalled, setStalled] = useState(false);

  useEffect(() => {
    if (!good) return undefined;
    rememberReferral(good);
    /* Replace, not push: the back button should take them where they came
       from, not round this redirect again. */
    router.replace("/login?new=1");
    /* If the hop has not happened after a few seconds, offer a plain link. */
    const t = setTimeout(() => setStalled(true), 4000);
    return () => clearTimeout(t);
  }, [good, router]);

  const link = { display: "inline-flex", alignItems: "center", minHeight: 44, padding: "0 20px", borderRadius: 999, background: "#0a78ab", color: "#fff", fontWeight: 700, textDecoration: "none" };
  if (!good) {
    return (
      <main className="hm-page" style={{ padding: "48px 20px", textAlign: "center" }}>
        <p style={{ fontWeight: 700 }}>This invite link doesn&apos;t look right.</p>
        <p>Ask your friend to send it again, or start shopping now.</p>
        <p><a href="/" style={link}>Go to {shopName}</a></p>
      </main>
    );
  }
  return (
    <main className="hm-page" style={{ padding: "48px 20px", textAlign: "center" }} aria-busy={!stalled}>
      <style>{"@keyframes r-spin{to{transform:rotate(360deg)}}@media (prefers-reduced-motion: reduce){.r-spin{animation:none!important}}"}</style>
      <span className="r-spin" aria-hidden="true" style={{ display: "inline-block", width: 32, height: 32, border: "3px solid #d5dee5", borderTopColor: "#0a78ab", borderRadius: "50%", animation: "r-spin 0.9s linear infinite" }} />
      <p role="status">Taking you to sign up…</p>
      {stalled && <p><a href="/login?new=1" style={link}>Continue</a></p>}
    </main>
  );
}
