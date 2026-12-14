import { GET, POST } from "@/app/api/auth/[...all]/route";

const BASE = `${new URL(process.env.BETTER_AUTH_URL ?? "http://localhost:3000").origin}/api/auth`;
let ipCounter = 10;

/** A distinct client IP per caller so rate-limit tests don't interfere with each other. */
export function freshIp(): string {
  ipCounter += 1;
  return `203.0.113.${ipCounter}`;
}

export async function authPost(path: string, body: unknown, opts: { ip: string; cookie?: string }) {
  return POST(
    new Request(`${BASE}${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: new URL(process.env.BETTER_AUTH_URL ?? "http://localhost:3000").origin,
        "x-forwarded-for": opts.ip,
        ...(opts.cookie ? { cookie: opts.cookie } : {}),
      },
      body: JSON.stringify(body),
    }),
  );
}

export async function authGet(path: string, opts: { ip: string; cookie?: string }) {
  return GET(
    new Request(`${BASE}${path}`, {
      headers: { "x-forwarded-for": opts.ip, ...(opts.cookie ? { cookie: opts.cookie } : {}) },
    }),
  );
}

/** Turn Set-Cookie response headers into a Cookie request header. */
export function cookieFrom(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
}
