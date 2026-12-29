import { eq } from "drizzle-orm";
import { z } from "zod";
import { LOCALE_COOKIE, LOCALES } from "@/lib/i18n/locale";
import { getDb } from "@/server/db/client";
import { user } from "@/server/db/schema";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

const Body = z.object({ locale: z.enum(LOCALES) });

/** PUT /api/v1/me/locale: the language of the screens, kept with the user and in this browser. */
export const PUT = apiRoute({}, async ({ request, ctx }) => {
  const { locale } = Body.parse(await request.json());
  await getDb().update(user).set({ locale }).where(eq(user.id, ctx.user.id));
  const res = Response.json({ locale });
  res.headers.append(
    "Set-Cookie",
    `${LOCALE_COOKIE}=${locale}; Path=/; SameSite=Lax; Max-Age=${60 * 60 * 24 * 365}`,
  );
  return res;
});
