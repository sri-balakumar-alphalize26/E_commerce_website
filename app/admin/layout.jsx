import "@/components/admin/admin.css";
import AdminGate from "@/components/admin/AdminGate";

import { getBrand } from "@/lib/brand";

export async function generateMetadata() {
  const { name } = await getBrand();
  return { title: { absolute: `${name} · Admin console` }, robots: { index: false, follow: false } };
}

/* Every /admin page goes through the gate: staff get the console, everyone
   else is sent to sign in or told the area is not theirs. */
export default function AdminLayout({ children }) {
  return <AdminGate>{children}</AdminGate>;
}
