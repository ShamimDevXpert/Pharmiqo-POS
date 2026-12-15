import { describe, expect, it } from "vitest";
import { GET } from "@/app/api/v1/health/route";

describe("GET /api/v1/health", () => {
  it("reports ok against the real test database", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ status: "ok", db: "ok" });
  });
});

describe("GET /api/v1/health when the database is down", () => {
  it("returns 503 without leaking connection details", async () => {
    const { vi } = await import("vitest");
    const saved = process.env.DATABASE_URL;
    const g = globalThis as Record<string, unknown>;
    const savedDb = g.pharmiqoDb;
    try {
      process.env.DATABASE_URL = "postgres://nobody:wrong@127.0.0.1:1/none_test";
      delete g.pharmiqoDb;
      vi.resetModules();
      const mod = await import("@/app/api/v1/health/route");
      const res = await mod.GET();
      expect(res.status).toBe(503);
      const body = JSON.stringify(await res.json());
      expect(body).toBe('{"status":"degraded","db":"unreachable"}');
      expect(body).not.toContain("127.0.0.1");
    } finally {
      process.env.DATABASE_URL = saved;
      g.pharmiqoDb = savedDb;
    }
  });
});
