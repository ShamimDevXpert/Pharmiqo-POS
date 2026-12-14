import type { Metadata } from "next";
import { Forbidden } from "@/components/forbidden";
import { UserForm } from "@/components/users/user-form";
import { t } from "@/lib/i18n";
import { requireStaffWith } from "@/server/auth/page-guard";
import { assignableOptions } from "@/server/domain/users";

export const metadata: Metadata = { title: "Add user" };
export const dynamic = "force-dynamic";

export default async function NewUserPage() {
  const ctx = await requireStaffWith("users.manage");
  if (!ctx) return <Forbidden />;
  const options = await assignableOptions(ctx);
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <h1 className="text-2xl font-semibold text-navy">{t("users.addTitle")}</h1>
      <UserForm
        mode="create"
        options={options}
        initial={{
          prefix: "",
          firstName: "",
          lastName: "",
          email: "",
          mobile: "",
          isActive: true,
          loginEnabled: true,
          username: "",
          password: "",
          confirmPassword: "",
          roleId: options.roles.find((r) => r.name === "Cashier")?.id ?? "",
          allBranches: false,
          branchIds: options.branches.length === 1 ? [options.branches[0]!.id] : [],
          commissionPercent: "",
          maxDiscountPercent: "",
        }}
      />
    </div>
  );
}
