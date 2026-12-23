// @vitest-environment node
import { NextRequest } from "next/server";
import { expect, it, vi, afterEach } from "vitest";
import { middleware } from "./middleware";

vi.mock("next-auth/jwt", () => ({ getToken: () => null }));
afterEach(() => { vi.unstubAllEnvs(); });
it("admits matching worker requests without a session and fails closed", async () => {
  const run = (path: string, key: string) => middleware(new NextRequest("http://localhost/api/booking/" + path, {
    method: "POST", headers: { "x-cascade-secret": key },
  }));
  vi.stubEnv("CASCADE_INTERNAL_SECRET", "job-key");
  for (const route of ["expire-stale", "dispatch-scheduled", "a".repeat(24) + "/cascade"]) {
    expect((await run(route, "job-key")).status).toBe(200);
    expect((await run(route, "wrong")).status).toBe(401);
  }
  expect((await run("create", "job-key")).status).toBe(401);
  vi.stubEnv("CASCADE_INTERNAL_SECRET", "");
  expect((await run("expire-stale", "")).status).toBe(401);
});
