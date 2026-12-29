import { AppShell } from "@/components/shell/app-shell";
import { LanguageSync } from "@/components/shell/language-switch";
import { businessDate, formatDisplayDate } from "@/lib/dates";
import { localName } from "@/lib/i18n/locale";
import { requireStaff } from "@/server/auth/page-guard";
import { navFor } from "@/server/nav";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireStaff();
  return (
    <AppShell
      nav={navFor(ctx)}
      user={{ name: ctx.user.name, email: ctx.user.email }}
      roleName={ctx.role.name}
      organizationName={localName(ctx.organization)}
      branches={ctx.branches.map((b) => ({ id: b.id, code: b.code, name: localName(b) }))}
      currentBranchId={ctx.currentBranch?.id ?? null}
      canSell={ctx.permissions.has("pos.sell")}
      businessDate={formatDisplayDate(businessDate(new Date()))}
    >
      <LanguageSync locale={ctx.locale} />
      {children}
    </AppShell>
  );
}
