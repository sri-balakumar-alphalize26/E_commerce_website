import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { odooFetch, SESSION_COOKIE } from "@/lib/odoo";

/* Set (or change) the signed-in account's password. Optional: a code always works. */
export async function POST(req) {
  const session = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!session) return NextResponse.json({ ok: false, error: "Please sign in again." }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const { status, data } = await odooFetch("/369mart/auth/password/set", { method: "POST", body, session });
  return NextResponse.json(data, { status: status >= 300 && status < 400 ? 401 : status >= 500 ? 502 : status });
}
