import { AppShell } from "@/components/shell/app-shell";
import { businessDate, formatDisplayDate } from "@/lib/dates";
import { requireStaff } from "@/server/auth/page-guard";
import { navFor } from "@/server/nav";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireStaff();
  return (
    <AppShell
      nav={navFor(ctx).map(({ href, labelKey, icon }) => ({ href, labelKey, icon }))}
      user={{ name: ctx.user.name, email: ctx.user.email }}
      roleName={ctx.role.name}
      organizationName={ctx.organization.name}
      branches={ctx.branches.map(({ id, code, name }) => ({ id, code, name }))}
      currentBranchId={ctx.currentBranch?.id ?? null}
      businessDate={formatDisplayDate(businessDate(new Date()))}
    >
      {children}
    </AppShell>
  );
}
