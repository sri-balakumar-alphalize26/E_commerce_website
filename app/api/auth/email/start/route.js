import { NextResponse } from "next/server";
import { clientIp, odooFetch } from "@/lib/odoo";

/* Send a sign-in code to a customer's e-mail. An e-mail with no account
   answers 404 with `signup`, like the mobile sign-in. */
export async function POST(req) {
  const body = await req.json().catch(() => ({}));
  const { status, data } = await odooFetch("/369mart/auth/email/start", {
    method: "POST", body, forwardFor: clientIp(req),
  });
  return NextResponse.json(data, { status: status >= 500 && status !== 503 ? 502 : status });
}
