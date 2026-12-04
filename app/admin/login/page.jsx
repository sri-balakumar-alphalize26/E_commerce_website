import StaffSignIn from "@/components/admin/StaffSignIn";
import { getBrand } from "@/lib/brand";

/* The staff console's sign-in - the one console page anyone may open
   (middleware.js, AdminGate.jsx). */
export async function generateMetadata() {
  const { name } = await getBrand();
  return { title: { absolute: `${name} · Staff sign in` }, robots: { index: false, follow: false } };
}

export default function StaffSignInRoute() {
  return <StaffSignIn />;
}
