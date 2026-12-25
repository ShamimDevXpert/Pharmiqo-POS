import "server-only";
import { redirect } from "next/navigation";
import { getStaffContext, type StaffContext } from "@/server/auth/context";
import type { Permission } from "@/server/auth/permissions";

/** Page guard: signed-in staff (else redirect to sign-in). */
export async function requireStaff(): Promise<StaffContext> {
  const ctx = await getStaffContext();
  if (!ctx) redirect("/sign-in");
  return ctx;
}

/** Page guard with permission: returns ctx, or null when the page must render the forbidden state. */
export async function requireStaffWith(permission: Permission): Promise<StaffContext | null> {
  const ctx = await requireStaff();
  return ctx.permissions.has(permission) ? ctx : null;
}
