// @vitest-environment node
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose, { Types } from "mongoose";
import Booking from "@/models/booking.model";
import { POST } from "./route";
import { dispatchBookingToPartner } from "@/lib/matching/dispatch";

vi.mock("@/lib/db", () => ({ default: vi.fn() }));
vi.mock("@/lib/adminEvents", () => ({ notifyAdminDashboard: vi.fn() }));
vi.mock("@/lib/matching/dispatch", () => ({ dispatchBookingToPartner: vi.fn() }));
vi.mock("@/lib/matching/findPartner", () => ({
  findPartnerWithRadiusExpansion: () => ({
    match: { partnerId: String(new Types.ObjectId()), vehicleId: String(new Types.ObjectId()) },
    radiusMeters: 5000, tierIndex: 0,
  }),
}));
let db: MongoMemoryServer;
beforeAll(async () => {
  vi.stubEnv("CASCADE_INTERNAL_SECRET", "test");
  db = await MongoMemoryServer.create();
  await mongoose.connect(db.getUri());
});
afterAll(async () => { vi.unstubAllEnvs(); await mongoose.disconnect(); await db.stop(); });

it("only dispatches due reservations once across overlapping workers", async () => {
  const ride = {
    user: new Types.ObjectId(), pickupAddress: "A", dropAddress: "B", fare: 100,
    status: "scheduled", userMobileNumber: "1234567890", pickupLocation: { coordinates: [74, 34] },
  };
  for (const minutes of [-20, 5, 60]) {
    await Booking.create({ ...ride, scheduledAt: new Date(Date.now() + minutes * 60000) });
  }
  const run = () => POST(new NextRequest("http://localhost", { method: "POST", headers: { "x-cascade-secret": "test" } }));
  await Promise.all([run(), run()]);
  expect(dispatchBookingToPartner).toHaveBeenCalledTimes(1);
  expect(await Booking.countDocuments({ status: "scheduled" })).toBe(1);
  expect(await Booking.countDocuments({ status: "expired" })).toBe(1);
  expect(await Booking.countDocuments({ status: "requested" })).toBe(1);
});
