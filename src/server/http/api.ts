import "server-only";
import { ZodError } from "zod";
import {
  AuthError,
  BRANCH_COOKIE,
  loadStaffContext,
  requirePermission,
  type StaffContext,
} from "@/server/auth/context";
import type { Permission } from "@/server/auth/permissions";
import { DomainError } from "@/server/domain/errors";
import { env } from "@/server/env";

export type ApiErrorBody = { error: { code: string; message: string; details?: unknown } };

export function apiError(status: number, code: string, message: string, details?: unknown) {
  return Response.json({ error: { code, message, details } } satisfies ApiErrorBody, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Cookie-authenticated state changes must come from our own origin (CSRF defence).
 * Requests without cookies (future bearer-token Android client) are not subject to this check.
 */
function sameOriginOk(request: Request): boolean {
  if (SAFE_METHODS.has(request.method)) return true;
  if (!request.headers.get("cookie")) return true;
  const origin = request.headers.get("origin");
  if (!origin) return false;
  return origin === new URL(env().BETTER_AUTH_URL).origin;
}

function readCookie(request: Request, name: string): string | undefined {
  const header = request.headers.get("cookie");
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return undefined;
}

type Handler<P> = (args: { request: Request; ctx: StaffContext; params: P }) => Promise<Response>;

/**
 * Wrap a /api/v1 route: CSRF check, authentication, optional permission, uniform JSON errors.
 * Authorization is decided here on the server from trusted membership data — never from the client.
 */
export function apiRoute<P = Record<string, string>>(
  options: { permission?: Permission },
  handler: Handler<P>,
) {
  return async (request: Request, route: { params: Promise<P> }) => {
    try {
      if (!sameOriginOk(request)) {
        return apiError(403, "CSRF", "Cross-site request rejected.");
      }
      const selected = readCookie(request, BRANCH_COOKIE);
      const ctx = await loadStaffContext(request.headers, selected);
      if (!ctx) return apiError(401, "UNAUTHENTICATED", "Sign in to continue.");
      if (options.permission) requirePermission(ctx, options.permission);
      const res = await handler({ request, ctx, params: await route.params });
      res.headers.set("Cache-Control", "no-store");
      return res;
    } catch (err) {
      if (err instanceof AuthError) return apiError(err.status, err.code, err.message);
      if (err instanceof DomainError)
        return apiError(err.status, err.code, err.message, err.details);
      if (err instanceof ZodError) {
        return apiError(
          422,
          "VALIDATION",
          "Some fields are invalid.",
          err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
        );
      }
      if (err instanceof SyntaxError)
        return apiError(400, "BAD_JSON", "Request body is not valid JSON.");
      console.error(
        "Unhandled API error:",
        err instanceof Error ? `${err.name}: ${err.message}` : "unknown",
      );
      return apiError(500, "INTERNAL", "Something went wrong. Please try again.");
    }
  };
}
