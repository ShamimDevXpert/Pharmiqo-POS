import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "@/server/auth/auth";

/** Current Better Auth session for this request, or null. */
export async function getSession() {
  return getAuth().api.getSession({ headers: await headers() });
}

/** Page guard: signed-in session or redirect to sign-in. */
export async function requireSession() {
  const s = await getSession();
  if (!s) redirect("/sign-in");
  return s;
}
