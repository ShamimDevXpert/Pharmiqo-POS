import type { Metadata } from "next";
import { Forbidden } from "@/components/forbidden";
import { RoleForm } from "@/components/roles/role-form";
import { t } from "@/lib/i18n";
import { requireStaffWith } from "@/server/auth/page-guard";
import { permissionGroups } from "@/server/domain/roles";

export const metadata: Metadata = { title: "Add role" };
export const dynamic = "force-dynamic";

export default async function NewRolePage() {
  const ctx = await requireStaffWith("roles.manage");
  if (!ctx) return <Forbidden />;
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <h1 className="text-2xl font-semibold text-navy">{t("roles.addTitle")}</h1>
      <RoleForm
        mode="create"
        catalog={permissionGroups()}
        grantable={[...ctx.permissions]}
        initial={{ name: "", permissions: ["dashboard.view"] }}
      />
    </div>
  );
}
