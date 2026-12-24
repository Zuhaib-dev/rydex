// @vitest-environment node
import { expect, it, vi } from "vitest";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import SearchLog from "@/models/searchLog.model";
import { GET } from "./route";
import { acceptFix, coordinateCounts } from "@/lib/towerPositions";

const user = { role: "user" };
vi.mock("@/lib/auth", () => ({ auth: () => ({ user }) }));
vi.mock("@/lib/db", () => ({ default: vi.fn() }));

it("groups nearby searches and excludes old locations and private identifiers", async () => {
  expect((await GET()).status).toBe(401);
  user.role = "admin";
  const db = await MongoMemoryServer.create();
  try {
    await mongoose.connect(db.getUri());
    const row = (lng: number, createdAt = new Date()) => ({
      location: { type: "Point", coordinates: [lng, 34.12321] }, createdAt,
    });
    await SearchLog.collection.insertMany([row(74.12341), row(74.12312), row(74.2, new Date(0))]);
    expect((await (await GET()).json()).data).toEqual([{ location: { coordinates: [74.123,34.123] }, weight: 2 }]);
  } finally {
    await mongoose.disconnect();
    await db.stop();
  }
});

it("drops stale and out-of-order fixes and indexes duplicate marker positions", () => {
  const p = { driverId: "a", at: Date.now(), latitude: 34, longitude: 74 };
  expect(acceptFix(p, p.at)).toBe(true);
  expect(acceptFix(p, p.at + 46000)).toBe(false);
  expect(acceptFix(p, p.at, p.at + 1)).toBe(false);
  expect(acceptFix({ ...p, latitude: NaN }, p.at)).toBe(false);
  const positions = Array.from({ length: 10000 }, (_, i) => ({ location: { coordinates: [74, i % 50] } }));
  const counts = coordinateCounts(positions);
  expect(counts.size).toBe(50);
  expect(counts.get("74,34")).toBe(200);
});
