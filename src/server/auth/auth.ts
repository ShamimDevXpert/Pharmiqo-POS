import "server-only";
import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { username } from "better-auth/plugins";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { env } from "@/server/env";

/** Sign-in attempts allowed per client IP per minute (D17). A pharmacy's staff often share one IP. */
function signInRateMax(): number {
  const raw = Number(process.env.AUTH_SIGNIN_RATE_MAX ?? 10);
  return Number.isInteger(raw) && raw > 0 ? raw : 10;
}

function createAuth() {
  const db = getDb();
  const signInMax = signInRateMax();
  const { BETTER_AUTH_SECRET, BETTER_AUTH_URL } = env();
  return betterAuth({
    appName: "Pharmiqo POS",
    secret: BETTER_AUTH_SECRET,
    baseURL: BETTER_AUTH_URL,
    trustedOrigins: [BETTER_AUTH_URL],
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: {
        user: schema.user,
        session: schema.session,
        account: schema.account,
        verification: schema.verification,
        rateLimit: schema.rateLimit,
      },
    }),
    emailAndPassword: {
      enabled: true,
      // Staff are invited by an owner/manager (M02); there is no public sign-up.
      disableSignUp: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
    },
    session: {
      expiresIn: 60 * 60 * 12, // a working shift
      updateAge: 60 * 60, // slide expiry at most hourly
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 100,
      customRules: {
        "/sign-in/email": { window: 60, max: signInMax },
        "/sign-in/username": { window: 60, max: signInMax },
      },
    },
    advanced: {
      cookiePrefix: "pharmiqo",
      useSecureCookies: BETTER_AUTH_URL.startsWith("https://"),
    },
    databaseHooks: {
      session: {
        create: {
          // Only staff with an active membership that allows login may obtain a session.
          before: async (s) => {
            const active = await db
              .select({ id: schema.membership.id })
              .from(schema.membership)
              .where(
                and(
                  eq(schema.membership.userId, s.userId),
                  eq(schema.membership.status, "active"),
                  eq(schema.membership.loginEnabled, true),
                ),
              )
              .limit(1);
            if (active.length === 0) {
              // 403 (not 500): the credentials were valid but the staff account is disabled.
              throw new APIError("FORBIDDEN", {
                message: "This account is disabled",
                code: "ACCOUNT_DISABLED",
              });
            }
          },
        },
      },
    },
    plugins: [username({ minUsernameLength: 3, maxUsernameLength: 32 }), nextCookies()],
  });
}

type Auth = ReturnType<typeof createAuth>;
const g = globalThis as unknown as { pharmiqoAuth?: Auth };

export function getAuth(): Auth {
  g.pharmiqoAuth ??= createAuth();
  return g.pharmiqoAuth;
}
