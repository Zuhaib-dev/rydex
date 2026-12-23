// @vitest-environment node
import { expect, it, vi, afterEach } from "vitest";
import { POST } from "./route";
const exists = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({ auth: () => ({ user: { id: "a".repeat(24), role: "partner" } }) }));
vi.mock("@/lib/db", () => ({ default: vi.fn() }));
vi.mock("@/models/user.model", () => ({ default: { exists } }));
afterEach(() => { vi.unstubAllEnvs(); });
it("only issues video tokens to the assigned room and never returns the secret", async () => {
  const secret = "test".repeat(8);
  vi.stubEnv("ZEGO_SERVER_SECRET", secret);
  vi.stubEnv("NEXT_PUBLIC_ZEGO_APP_ID", "1234");
  const join = (id: string) => POST(new Request("http://localhost", {
    method: "POST", body: JSON.stringify({ room: "kyc-" + id.repeat(24) + "-123" }),
  }));
  expect((await join("b")).status).toBe(403);
  exists.mockResolvedValueOnce(null).mockResolvedValueOnce(true);
  expect((await join("a")).status).toBe(404);
  const res = await join("a");
  expect(res.ok).toBe(true);
  const data = await res.json();
  expect(data.token).toMatch(/^04/);
  expect(JSON.stringify(data)).not.toContain(secret);
});
