import { expect, it, vi } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, existsSync, rmdirSync } from "node:fs";
import { Redis } from "ioredis";
import { follows, recordFix, validateFix } from "../src/services/tracking.js";

let redis: Redis;
const update = vi.fn();
vi.mock("../src/services/redis.js", () => ({ get redisPub() { return redis; } }));
vi.mock("../models/user.models.js", () => ({ default: {
  findOne: () => ({ select: () => ({ lean: () => ({ isOnline: true, isPartnerAvailable: true }) }) }),
  updateOne: (...args: unknown[]) => update(...args),
} }));
vi.mock("../models/booking.models.js", () => ({ default: {
  findOne: () => ({ select: () => ({ lean: () => null }) }),
} }));

it("filters bad fixes, jumps and reordered samples, then reacquires after a gap", () => {
  const first = { at: 50000, latitude: 34, longitude: 74 };
  expect(validateFix({ ...first, accuracy: 200 }, first.at)).toBeNull();
  expect(validateFix(first, first.at + 21000)).toBeNull();
  expect(follows(first, first)).toBe(false);
  expect(follows(first, { ...first, latitude: 35, at: 51000 })).toBe(false);
  expect(follows(first, { ...first, latitude: 35, at: 80000 })).toBe(true);
});

it.skipIf(spawnSync("redis-server", ["--version"]).status !== 0)("serializes concurrent fixes and GEO writes on a temporary Redis server", async () => {
  const dir = mkdtempSync("/tmp/rydex-geo-");
  const path = dir + "/socket";
  const server = spawn("redis-server", ["--port", "0", "--unixsocket", path, "--save", "", "--appendonly", "no", "--dir", dir]);
  try {
    await vi.waitFor(() => expect(existsSync(path)).toBe(true));
    redis = new Redis({ path });
    const now = Date.now();
    const first = { latitude: 34, longitude: 74, at: now - 3000 };
    const next = { latitude: 34.0001, longitude: 74, at: now - 1500 };
    await recordFix("driver", first);
    const results = await Promise.all([recordFix("driver", next), recordFix("driver", next)]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await recordFix("driver", first)).toBeUndefined();
    const [point] = await redis.geopos("driver:locations:active", "driver");
    expect(Number(point![1])).toBeCloseTo(next.latitude, 4);
    expect(await redis.ttl("tracking:driver:driver")).toBeGreaterThan(0);
    expect(update).toHaveBeenCalledTimes(1);
  } finally {
    redis?.disconnect();
    server.kill();
    await new Promise(resolve => server.once("exit", resolve));
    rmdirSync(dir);
  }
});
