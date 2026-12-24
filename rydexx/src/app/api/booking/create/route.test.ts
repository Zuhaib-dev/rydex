// @vitest-environment node
import { beforeAll, afterAll, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose, { Types } from "mongoose";
import Booking from "@/models/booking.model";
import Quote from "@/models/bookingQuote.model";
import User from "@/models/user.model";
import Vehicle from "@/models/vehicle.model";
import { POST as nearby } from "../../vehicles/nearby/route";
import { POST as create } from "./route";
import { POST as accept } from "../[id]/accept/route";
import { POST as cash } from "../[id]/confirm-payment/route";
import { POST as start } from "../[id]/start/route";
import { POST as complete } from "../[id]/complete/route";
import { GET as details } from "../[id]/route";
import { GET as history } from "../../user/bookings/route";
import { GET as active } from "../../partner/bookings/active/route";
import { rideOtp } from "@/lib/rideOtp";
import { emitToSocketServer } from "@/lib/socketServer";

import { findClosestEligiblePartner } from "@/lib/matching/findPartner";

const rider = new Types.ObjectId();
const driver = new Types.ObjectId();
const vehicle = new Types.ObjectId();
let caller = String(rider);
vi.mock("@/lib/auth", () => ({ auth: () => ({ user: { id: caller } }) }));
vi.mock("@/lib/db", () => ({ default: vi.fn() }));
vi.mock("@/lib/adminEvents", () => ({ notifyAdminDashboard: vi.fn() }));
vi.mock("@/lib/socketServer", () => ({ emitToSocketServer: vi.fn() }));
const lock = vi.fn(async (): Promise<string | null> => { throw new Error("ENOTFOUND"); });
vi.mock("@/lib/redis", () => ({ getRedisClient: () => ({
  get: async () => null, del: vi.fn(), set: lock,
  // A valid mobile fix can exist in MongoDB while the secondary geo index is empty.
  geosearch: async () => [],
  pipeline: () => ({ get: vi.fn(), exec: async () => [[null, null]] }),
}) }));
let db: MongoMemoryServer;
beforeAll(async () => {
  db = await MongoMemoryServer.create();
  await mongoose.connect(db.getUri());
  await Booking.init();
});
afterAll(async () => { await mongoose.disconnect(); await db.stop(); });

it("books once, accepts, selects cash and completes both OTP legs with private responses", async () => {
  await User.create({ _id: rider, name: "Rider", email: "r@test.example", mobileNumber: "1234567890" });
  await User.create({
    _id: driver, name: "Driver", email: "d@test.example", mobileNumber: "9876543210",
    role: "partner", partnerStatus: "approved", isOnline: true, isPartnerAvailable: true,
    activeVehicleId: vehicle, lastLocationAt: new Date(), location: { type: "Point", coordinates: [74,34] },
  });
  await Vehicle.create({
    _id: vehicle, owner: driver, vehicleModel: "Cab", vehicleNumber: "ABC123", type: "car",
    baseFare: 10, perKmRate: 10, waitingCharge: 2, status: "approved", isActive: true,
  });
  const quote = await Quote.create({
    user: rider, vehicleType: "car", vehicleId: vehicle, fare: 20,
    pickupAddress: "A", dropAddress: "B", pickupLocation: { coordinates: [74,34] },
    dropLocation: { coordinates: [74,34.01] }, tripDistanceKm: 1, durationMinutes: 4,
    pricingSnapshot: { baseFare: 10 }, routePolyline: { type: "LineString", coordinates: [[74,34],[74,34.01]] },
    expiresAt: new Date(Date.now() + 60000),
  });
  const request = (data: object = {}) => new NextRequest("http://localhost", { method: "POST", body: JSON.stringify(data) });
  const preview = async () => (await nearby(request({latitude: 34, longitude: 74, vehicleType: "car"}))).json();
  const search = async (latitude: number, vehicleType = "car") =>
    (await nearby(request({latitude, longitude:74, vehicleType}))).json();
  expect(await search(34.2)).toMatchObject({nearbyCount:0});
  expect(await search(34, "bike")).toMatchObject({nearbyCount:0});
  await User.updateOne({_id:driver}, {lastLocationAt:new Date(Date.now()-60000)});
  expect(await preview()).toMatchObject({nearbyCount:0});
  await User.updateOne({_id:driver}, {lastLocationAt:new Date()});
  await User.updateOne({_id:driver}, {isPartnerAvailable:false});
  expect(await preview()).toMatchObject({nearbyCount:0});
  await User.updateOne({_id:driver}, {isPartnerAvailable:true, isPartnerBlocked:true});
  expect(await preview()).toMatchObject({nearbyCount:0});
  await User.updateOne({_id:driver}, {isPartnerBlocked:false});
  expect(await search(34.06)).toMatchObject({nearbyCount:1,searchRadiusKm:7});
  const available = await preview();
  expect(available.nearbyCount).toBe(1);
  expect(available.areas).toEqual([{latitude: 34.002, longitude: 74.002, count: 1}]);
  expect(JSON.stringify(available)).not.toContain(String(driver));
  expect(JSON.stringify(available)).not.toContain("ABC123");
  const match = () => findClosestEligiblePartner({pickupCoordinates:[74,34],vehicleType:"car",radiusMeters:5000});
  lock.mockResolvedValueOnce(null);
  expect(await match()).toBeNull();
  const indexes = vi.spyOn(Booking.collection,"indexes").mockResolvedValueOnce([]);
  try {
    await expect(match()).rejects.toThrow("Driver uniqueness constraint unavailable");
  } finally {indexes.mockRestore();}
  const book = () => create(request({ quoteId: String(quote._id), driverId: String(rider) }));
  vi.mocked(emitToSocketServer).mockRejectedValueOnce(new Error("Socket delivery unavailable"));
  const [first, second] = await Promise.all([book(), book()]);
  const { booking } = await first.json();
  expect(booking.status).toBe("requested");
  expect(booking.matchRadiusMeters).toBe(5000);
  expect(Date.parse(booking.driverAssignedAt)).toBeGreaterThan(0);
  expect(await preview()).toMatchObject({nearbyCount: 0, areas: [], vehicles: []});
  expect((await second.json()).booking._id).toBe(booking._id);
  expect(vi.mocked(emitToSocketServer).mock.calls.filter(([e]) => e.event === "new-booking")).toHaveLength(1);
  const pending = (await (await history(request())).json()).bookings[0];
  expect(pending).not.toHaveProperty("driverMobileNumber");
  expect(pending).not.toHaveProperty("driver");
  const context = { params: Promise.resolve({ id: booking._id }) };
  expect((await accept(request(), context)).ok).toBe(false);
  caller = String(driver);
  await Booking.updateOne({_id:booking._id}, {driverAssignedAt:new Date(Date.now()-41000)});
  expect((await accept(request(), context)).status).toBe(409);
  await Booking.updateOne({_id:booking._id}, {driverAssignedAt:new Date()});
  expect((await accept(request(), context)).ok).toBe(true);
  caller = String(rider);
  expect((await cash(request({ method: "cash" }), context)).ok).toBe(true);
  for (const leg of ["pickup", "drop"] as const) {
    caller = String(driver);
    expect((await rideOtp(request({ bookingId: booking._id }), leg, "send")).ok).toBe(true);
    const code = leg + "Otp";
    expect(await (await active()).json()).not.toHaveProperty(code);
    expect(await (await details(request(), context)).json()).not.toHaveProperty(code);
    caller = String(rider);
    const otp = (await (await details(request(), context)).json())[code];
    expect(otp).toMatch(/^\d{4}$/);
    caller = String(driver);
    const transition = leg === "pickup" ? start : complete;
    expect((await transition(request(), context)).ok).toBe(false);
    expect((await transition(request({ otp }), context)).ok).toBe(true);
  }
  expect((await Booking.findById(booking._id)).status).toBe("completed");
  caller = String(rider);
  expect((await (await details(request(), context)).json()).driver).not.toHaveProperty("location");
});
