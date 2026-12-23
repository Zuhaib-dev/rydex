// @vitest-environment node
import { it, vi, beforeAll, afterAll, expect } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import User from "@/models/user.model";
import Booking from "@/models/booking.model";
import { emitBookingUpdated } from "./bookingEvents";
import { emitToSocketServer } from "./socketServer";

vi.mock("./db", () => ({ default: vi.fn() }));
vi.mock("./adminEvents", () => ({ notifyAdminDashboard: vi.fn() }));
vi.mock("./socketServer", () => ({ emitToSocketServer: vi.fn() }));
let db: MongoMemoryServer;
beforeAll(async () => {
  db = await MongoMemoryServer.create();
  await mongoose.connect(db.getUri());
});
afterAll(async () => { await mongoose.disconnect(); await db.stop(); });

it("keeps credentials out of ordinary queries and rider codes out of driver events", async () => {
  const rider = await User.create({
    name: "Rider", email: "r@example.test", password: "hash", otp: "secret", fcmTokens: ["secret"],
  });
  const driver = await User.create({ name: "Driver", email: "d@example.test", role: "partner" });
  const plain = await User.findById(rider._id).lean();
  for (const field of ["password", "otp", "fcmTokens", "activeSessions"]) expect(plain).not.toHaveProperty(field);
  expect((await User.findById(rider._id).select("email password")).password).toBe("hash");
  expect((await User.findById(rider._id).select("+otp")).otp).toBe("secret");
  const ride = await Booking.create({
    user: rider._id, driver: driver._id, status: "arrived", pickupOtp: "1234",
    userMobileNumber: "1234567890", fare: 100, pickupAddress: "A", dropAddress: "B",
  });
  await emitBookingUpdated(ride);
  const calls = vi.mocked(emitToSocketServer).mock.calls.map(([payload]) => payload);
  expect(calls.find(p => p.userId === String(rider._id))?.data).toHaveProperty("pickupOtp", "1234");
  const delivery = calls.find(p => p.userId === String(driver._id));
  expect(delivery?.data).toHaveProperty("status", "arrived");
  expect(delivery?.data).not.toHaveProperty("pickupOtp");
});
