import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { odooFetch, SESSION_COOKIE, sessionCookie } from "@/lib/odoo";

/* The code proves the new number; the same person's WhatsApp orders join. */
export async function POST(req) {
  const session = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!session) return NextResponse.json({ ok: false, error: "Please sign in again." }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const { status, data, session: fresh } = await odooFetch("/369mart/auth/phone/add-verify", {
    method: "POST", body, session,
  });
  const res = NextResponse.json(data, { status: status >= 300 && status < 400 ? 401 : status });
  /* "Yes, use my existing account": the shop signed this browser in to the
     old account, which is a new session. Without it the browser keeps the
     session of the account that was just folded away, and is signed out. */
  if (data?.ok && data?.merged && fresh) res.cookies.set(sessionCookie(fresh, { remember: true }));
  return res;
}
