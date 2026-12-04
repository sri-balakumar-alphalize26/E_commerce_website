/* The browser tab's icon: the logo uploaded in the console (/369mart/logo).
   None uploaded, or the shop not reachable: the icon the site ships with
   (public/brand/site-icon.png, once app/icon.png). app/favicon.ico stays as
   the last fallback for browsers that only ask for /favicon.ico. */
import { odooPassthrough } from "@/lib/odoo";

export const dynamic = "force-dynamic";

export async function GET(req) {
  const res = await odooPassthrough(req, "/369mart/logo");
  if (!(res.ok || res.status === 304)) {
    return Response.redirect(new URL("/brand/site-icon.png", req.url), 302);
  }
  const headers = new Headers(res.headers);
  headers.set("cache-control", "public, max-age=300");
  return new Response(res.body, { status: res.status, headers });
}
