/* The shop's logo for dark backgrounds: the copy uploaded in the console next
   to the normal logo, served by Odoo at /369mart/logo-dark. None uploaded, or
   the shop not reachable: the on-dark logo that ships with the website. */
import { odooPassthrough } from "@/lib/odoo";

export const dynamic = "force-dynamic";

export async function GET(req) {
  const res = await odooPassthrough(req, "/369mart/logo-dark");
  if (!(res.ok || res.status === 304)) {
    return Response.redirect(new URL("/brand/369mart-logo-onblue.png", req.url), 302);
  }
  const headers = new Headers(res.headers);
  headers.set("cache-control", "public, max-age=300");
  return new Response(res.body, { status: res.status, headers });
}
