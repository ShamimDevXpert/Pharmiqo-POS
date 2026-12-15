import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Forbidden } from "@/components/forbidden";
import { RoleForm } from "@/components/roles/role-form";
import { t } from "@/lib/i18n";
import { requireStaffWith } from "@/server/auth/page-guard";
import { DomainError } from "@/server/domain/errors";
import { getRole, permissionGroups } from "@/server/domain/roles";

export const metadata: Metadata = { title: "Edit role" };
export const dynamic = "force-dynamic";

export default async function EditRolePage(props: { params: Promise<{ id: string }> }) {
  const ctx = await requireStaffWith("roles.manage");
  if (!ctx) return <Forbidden />;
  const { id } = await props.params;
  if (!z.uuid().safeParse(id).success) notFound();
  const r = await getRole(ctx, id).catch((e: unknown) => {
    if (e instanceof DomainError && e.status === 404) notFound();
    throw e;
  });
  if (!r.manageable) return <Forbidden />;
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <h1 className="text-2xl font-semibold text-navy">
        {t("roles.editTitle")}: <span className="font-normal">{r.name}</span>
      </h1>
      <RoleForm
        mode="edit"
        id={r.id}
        expectedUpdatedAt={r.updatedAt}
        catalog={permissionGroups()}
        grantable={[...ctx.permissions]}
        initial={{ name: r.name, permissions: r.permissions }}
      />
    </div>
  );
}
