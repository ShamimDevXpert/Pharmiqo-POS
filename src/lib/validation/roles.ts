import { z } from "zod";

export const RoleInput = z.object({
  name: z.string().trim().min(1, "Role name is required").max(60, "At most 60 characters"),
  permissions: z.array(z.string().max(64)).max(200),
});
export const UpdateRoleInput = RoleInput.extend({
  expectedUpdatedAt: z.iso.datetime({ offset: true }),
});
export type RoleInput = z.infer<typeof RoleInput>;
export type UpdateRoleInput = z.infer<typeof UpdateRoleInput>;

export const RoleListQuery = z.object({
  q: z.string().trim().max(100).optional().default(""),
  page: z.coerce.number().int().min(1).max(100000).optional().default(1),
  pageSize: z.coerce
    .number()
    .int()
    .refine((n) => [10, 25, 50, 100].includes(n), "Invalid page size")
    .optional()
    .default(25),
  dir: z.enum(["asc", "desc"]).optional().default("asc"),
});
export type RoleListQuery = z.infer<typeof RoleListQuery>;
