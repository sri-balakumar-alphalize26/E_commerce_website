import { NextResponse } from "next/server";
import { clientIp, odooFetch } from "@/lib/odoo";

/* Has this number's (or e-mail's) account a password? The sign-in page shows
   "Use password instead" only when it has. Never what the password is. */
export async function POST(req) {
  const body = await req.json().catch(() => ({}));
  const { status, data } = await odooFetch("/369mart/auth/has-password", {
    method: "POST", body, forwardFor: clientIp(req),
  });
  return NextResponse.json(data, { status: status >= 500 ? 502 : status });
}
