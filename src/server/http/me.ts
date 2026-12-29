import "server-only";
import type { StaffContext } from "@/server/auth/context";

export function serializeMe(ctx: StaffContext) {
  return {
    user: ctx.user,
    locale: ctx.locale,
    organization: ctx.organization,
    role: ctx.role,
    permissions: [...ctx.permissions].sort(),
    branches: ctx.branches,
    currentBranch: ctx.currentBranch,
  };
}
