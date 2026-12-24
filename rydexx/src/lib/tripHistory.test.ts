// @vitest-environment node
import { beforeAll, afterAll, it, expect, vi } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose, { Types } from "mongoose";
import Booking from "@/models/booking.model";
import User from "@/models/user.model";
import { tripHistory } from "./tripHistory";
import { GET as repeat } from "@/app/api/booking/[id]/repeat/route";
import { GET as receipt } from "@/app/api/booking/[id]/receipt/route";

const user = new Types.ObjectId(), driver = new Types.ObjectId();
const id = new Types.ObjectId(), other = new Types.ObjectId();
let actor = String(user);
vi.mock("./auth", () => ({ auth: () => ({ user: { id: actor } }) }));
vi.mock("./db", () => ({ default: vi.fn() }));
let db: MongoMemoryServer;
beforeAll(async () => {
  db = await MongoMemoryServer.create();
  await mongoose.connect(db.getUri());
  await User.collection.insertOne({ _id: driver, name: "Test", mobileNumber: "private" });
  const trip = {
    user, driver, fare: 48.75, status: "completed", pickupAddress: "A", dropAddress: "B",
    pickupLocation: { coordinates: [74,34] }, dropLocation: { coordinates: [74.1,34.1] },
    vehicleType: "car", passengers: 2, paymentStatus: "paid", paymentMethod: "wallet",
    pickupOtp: "private", driverMobileNumber: "private", createdAt: new Date(), completedAt: new Date(),
  };
  await Booking.collection.insertMany([
    { ...trip, _id: id }, { ...trip, driver: other, status: "requested" },
    { ...trip, _id: other, user: other }, { ...trip, status: "expired" },
  ]);
});
afterAll(async () => { await mongoose.disconnect(); await db.stop(); });

const req = (params = "") => new Request("http://localhost/?" + params);
const ctx = (value: Types.ObjectId) => ({ params: Promise.resolve({ id: String(value) }) });
it("scopes both histories, paginates ties and limits sensitive fields", async () => {
  const history = async (query: string) => (await tripHistory(req(query), "user")).json();
  const result = await history("group=completed");
  expect(result.pagination.total).toBe(1);
  expect(result.bookings[0].driver).toEqual({ name: "Test" });
  expect(JSON.stringify(result)).not.toContain("private");
  expect((await history("group=active")).bookings[0].driver).toBeUndefined();
  expect((await history("group=cancelled")).pagination.total).toBe(1);
  const pages = await Promise.all([1,2,3].map(page => history("limit=1&page=" + page)));
  expect(new Set(pages.map(p => p.bookings[0]._id)).size).toBe(3);
  for (const query of ["page=-1","limit=0","limit=100000","group=bad"]) {
    expect((await tripHistory(req(query), "user")).status).toBe(400);
  }
  actor = String(driver);
  expect((await (await tripHistory(req(), "driver")).json()).pagination.total).toBe(3);
  actor = String(user);
});

it("only issues receipts to the paying rider", async () => {
  const res = await receipt(req(), ctx(id));
  expect(res.headers.get("cache-control")).toContain("no-store");
  const text = await res.text();
  expect(text).toContain("48.75");
  expect(text).toContain("wallet");
  expect(text).not.toContain("private");
  expect((await receipt(req(), ctx(other))).status).toBe(404);
  actor = "";
  expect((await receipt(req(), ctx(id))).status).toBe(401);
  actor = String(user);
});

it("reuses only editable route preferences, including reversed coordinates", async () => {
  expect(await (await repeat(req(), ctx(id))).json()).toEqual({
    pickup: "A", pickupLng: "74", pickupLat: "34", drop: "B", dropLng: "74.1", dropLat: "34.1",
    passengers: "2", vehicle: "car",
  });
  expect(await (await repeat(req("return=1"), ctx(id))).json()).toMatchObject({
    pickup: "B", pickupLng: "74.1", pickupLat: "34.1", drop: "A", dropLng: "74", dropLat: "34",
  });
  expect((await repeat(req(), ctx(other))).status).toBe(404);
  const active = await Booking.findOne({ status: "requested" });
  expect((await repeat(req(), ctx(active!._id))).status).toBe(404);
});
