import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { clearSessionCookie, odooFetch, SESSION_COOKIE } from "@/lib/odoo";

export async function GET() {
  const session = (await cookies()).get(SESSION_COOKIE)?.value;
  /* No sign-in at all: a guest, not someone whose sign-in ran out. */
  if (!session) return NextResponse.json({ ok: false, guest: true }, { status: 401 });
  const { status, data, location } = await odooFetch("/369mart/auth/me", { session });
  /* The store not answering is not the customer being signed out: keep the
     cookie, so a restart of Odoo doesn't sign everybody out with it. */
  if (status >= 500) return NextResponse.json({ ok: false, error: data?.error || "Can't reach the store." }, { status: 503 });
  /* Signed out only when the shop says so: 401, or the redirect to its login
     page. While Odoo restarts or upgrades it can answer 404 / 400 ("request
     ignored during test") for a moment - that dropped everybody's sign-in
     after every upgrade (4 Dec 2026). Keep the cookie for those. */
  const signedOut = status === 401 || (status === 200 && data && data.ok === false)
    || (status >= 300 && status < 400 && /\/web\/login/.test(location || ""));
  if (!signedOut && status !== 200) {
    return NextResponse.json({ ok: false, error: data?.error || "Can't reach the store." }, { status: 503 });
  }
  if (status !== 200 || !data?.ok) {
    const res = NextResponse.json({ ok: false }, { status: 401 });
    res.cookies.set(clearSessionCookie()); /* stale cookie: drop it */
    return res;
  }
  return NextResponse.json(data);
}
