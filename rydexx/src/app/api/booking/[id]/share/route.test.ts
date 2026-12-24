// @vitest-environment node
import { it, expect, beforeEach, beforeAll, afterAll, vi } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose, { Types } from "mongoose";
import Booking from "@/models/booking.model";
import User from "@/models/user.model";
import TripShare from "@/models/tripShare.model";
import { GET, POST, DELETE } from "./route";

const rider = new Types.ObjectId();
const driver = new Types.ObjectId();
let actor = String(rider);
vi.mock("@/lib/auth", () => ({ auth: () => ({ user: { id: actor } }) }));
vi.mock("@/lib/db", () => ({ default: vi.fn() }));
let db: MongoMemoryServer;
beforeAll(async () => {
  db = await MongoMemoryServer.create();
  await mongoose.connect(db.getUri());
  await TripShare.init();
  await User.collection.insertOne({
    _id: driver, name: "Joe Driver", mobileNumber: "1234567890",
    location: { type: "Point", coordinates: [74,34] }, lastLocationAt: new Date(),
  });
});
afterAll(async () => { await mongoose.disconnect(); await db.stop(); });

beforeEach(async () => { await Booking.deleteMany({}); });
const create = (status = "started") => Booking.create({
  user: rider, driver, fare: 120, pickupAddress: "A", dropAddress: "B", status,
  userMobileNumber: "1234567890", pickupLocation: { coordinates: [74,34] },
  dropLocation: { coordinates: [74.1,34.1] },
});
const req = new Request("http://localhost");
const context = (id: string) => ({ params: Promise.resolve({ id }) });
const read = (token: string) => GET(new Request(req, { headers: { "x-trip-share": token } }), context("live"));

it("rejects invalid, missing, inactive, anonymous and non-owner requests", async () => {
  expect((await POST(req, context("bad"))).status).toBe(404);
  expect((await POST(req, context(String(new Types.ObjectId())))).status).toBe(404);
  const ctx = context(String((await create("requested"))._id));
  expect((await POST(req, ctx)).status).toBe(410);
  expect((await GET(req, ctx)).status).toBe(410);
  actor = String(driver);
  expect((await POST(req, ctx)).status).toBe(404);
  expect((await DELETE(req, ctx)).status).toBe(404);
  actor = "";
  expect((await POST(req, ctx)).status).toBe(401);
  actor = String(rider);
});

it("shares only fresh GPS and limited fields, and hides GPS immediately on completion", async () => {
  const ride = await create();
  const { token } = await (await POST(req, context(String(ride._id)))).json();
  const { booking } = await (await read(token)).json();
  expect(booking.driver.location.coordinates).toEqual([74,34]);
  expect(booking.driver.name).toBe("Joe");
  for (const key of ["_id", "fare", "user", "userMobileNumber"]) expect(booking).not.toHaveProperty(key);
  expect(booking.driver).not.toHaveProperty("mobileNumber");
  await User.updateOne({ _id: driver }, { lastLocationAt: new Date(0) });
  expect((await (await read(token)).json()).booking.driver.location).toBeUndefined();
  await User.updateOne({ _id: driver }, { lastLocationAt: new Date() });
  await Booking.updateOne({ _id: ride._id }, { status: "completed", completedAt: new Date() });
  expect((await (await read(token)).json()).booking.driver.location).toBeUndefined();
  await Booking.updateOne({ _id: ride._id }, { completedAt: new Date(0) });
  expect((await read(token)).status).toBe(410);
});

it("rotates, revokes and enforces expiry before database cleanup", async () => {
  const ctx = context(String((await create())._id));
  const issue = async () => (await (await POST(req, ctx)).json()).token;
  const first = await issue();
  const second = await issue();
  expect((await read(first)).status).toBe(410);
  expect((await read(second)).status).toBe(200);
  await DELETE(req, ctx);
  expect((await read(second)).status).toBe(410);
  const third = await issue();
  await TripShare.updateMany({}, { expiresAt: new Date(0) });
  expect((await read(third)).status).toBe(410);
});
