import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Forbidden } from "@/components/forbidden";
import { UserForm } from "@/components/users/user-form";
import { t } from "@/lib/i18n";
import { formatPercentBp } from "@/lib/percent";
import { requireStaffWith } from "@/server/auth/page-guard";
import { DomainError } from "@/server/domain/errors";
import { assignableOptions, getStaff } from "@/server/domain/users";

export const metadata: Metadata = { title: "Edit user" };
export const dynamic = "force-dynamic";

export default async function EditUserPage(props: { params: Promise<{ id: string }> }) {
  const ctx = await requireStaffWith("users.manage");
  if (!ctx) return <Forbidden />;
  const { id } = await props.params;
  if (!z.uuid().safeParse(id).success) notFound();
  const user = await getStaff(ctx, id).catch((e: unknown) => {
    if (e instanceof DomainError && e.status === 404) notFound();
    throw e;
  });
  if (user.role.isSystem && !ctx.role.isSystem) return <Forbidden />;
  const options = await assignableOptions(ctx);
  // Keeping the user's current role is always allowed, even if the editor could not grant it.
  if (!options.roles.some((r) => r.id === user.role.id)) {
    options.roles.push({ id: user.role.id, name: user.role.name, isSystem: user.role.isSystem });
  }
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <h1 className="text-2xl font-semibold text-navy">
        {t("users.editTitle")}: <span className="font-normal">{user.username}</span>
      </h1>
      <UserForm
        mode="edit"
        id={user.id}
        expectedUpdatedAt={user.updatedAt}
        hasPassword={user.hasPassword}
        isSelf={user.userId === ctx.user.id}
        options={options}
        initial={{
          prefix: user.prefix ?? "",
          firstName: user.firstName,
          lastName: user.lastName ?? "",
          email: user.email,
          mobile: user.mobile ?? "",
          isActive: user.status === "active",
          loginEnabled: user.loginEnabled,
          username: user.username ?? "",
          password: "",
          confirmPassword: "",
          roleId: user.role.id,
          allBranches: user.allBranches,
          branchIds: user.branches.map((b) => b.id),
          commissionPercent: formatPercentBp(user.commissionBp),
          maxDiscountPercent:
            user.maxDiscountBp === null ? "" : formatPercentBp(user.maxDiscountBp),
        }}
      />
    </div>
  );
}
