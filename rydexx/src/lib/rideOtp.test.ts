// @vitest-environment node
import { expect, it, vi, beforeAll, afterAll } from "vitest";
import mongoose, { Types } from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import Booking from "@/models/booking.model";
import { rideOtp } from "./rideOtp";

const driver = new Types.ObjectId();
vi.mock("@/lib/auth", () => ({ auth: () => ({ user: { id: String(driver) } }) }));
vi.mock("@/lib/db", () => ({ default: vi.fn() }));
vi.mock("@/lib/bookingEvents", () => ({ emitBookingUpdated: vi.fn() }));
let db: MongoMemoryServer;
beforeAll(async () => {
  db = await MongoMemoryServer.create();
  await mongoose.connect(db.getUri());
});
afterAll(async () => { await mongoose.disconnect(); await db.stop(); });

it("limits guesses, enforces expiration and allows one transition per code", async () => {
  const ride = await Booking.create({
    user: new Types.ObjectId(), driver, status: "arriving", fare: 40,
    pickupAddress: "A", dropAddress: "B", pickupLocation: { coordinates: [74,34] },
    dropLocation: { coordinates: [74.1,34.1] }, userMobileNumber: "1234567890",
  });
  const call = (otp?: string) => rideOtp(new Request("http://localhost", {
    method: "POST", body: JSON.stringify({ bookingId: String(ride._id), otp }),
  }), "pickup", otp ? "verify" : "send");
  expect((await call()).status).toBe(200);
  expect((await call()).status).toBe(429);
  const code = (await Booking.findById(ride._id))!.pickupOtp;
  for (let i = 0; i < 5; i++) expect((await call("0000")).status).toBe(400);
  expect((await call(code)).status).toBe(400);
  await Booking.updateOne({ _id: ride._id }, { pickupOtpExpires: new Date(0), rideOtpAttempts: 0 });
  expect((await call(code)).status).toBe(400);
  await call();
  const next = (await Booking.findById(ride._id))!.pickupOtp;
  const results = await Promise.all([call(next), call(next)]);
  expect(results.filter(r => r.ok)).toHaveLength(1);
  expect((await Booking.findById(ride._id))!.status).toBe("started");
});
