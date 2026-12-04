import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { odooFetch, SESSION_COOKIE } from "@/lib/odoo";

/* Right after two accounts were joined: the closed account's password, typed once, is kept. */
export async function POST(req) {
  const session = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!session) return NextResponse.json({ ok: false, error: "Please sign in again." }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const { status, data } = await odooFetch("/369mart/auth/password/carry", { method: "POST", body, session });
  return NextResponse.json(data, { status: status >= 300 && status < 400 ? 401 : status >= 500 ? 502 : status });
}
