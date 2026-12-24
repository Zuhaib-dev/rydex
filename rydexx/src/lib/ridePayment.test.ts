// @vitest-environment node
import mongoose, { Types } from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { beforeAll, afterAll, expect, it, vi } from "vitest";
import Booking from "@/models/booking.model";
import { GET as statement } from "@/app/api/wallet/balance/route";
import { NextRequest } from "next/server";
import Wallet from "@/models/wallet.model";
import { confirmRide } from "./ridePayment";
import { POST as cancel } from "@/app/api/booking/[id]/cancel/route";

const user = new Types.ObjectId();
vi.mock("./auth", () => ({ auth: () => ({ user: { id: String(user) } }) }));
vi.mock("./db", () => ({ default: vi.fn() }));
vi.mock("./bookingEvents", () => ({ emitBookingUpdated: vi.fn() }));
vi.mock("./geoFence", () => ({ checkBookingGeoFence: () => ({ allowed: true }) }));
let db: MongoMemoryReplSet;
beforeAll(async () => {
  db = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(db.getUri());
  await Promise.all([Booking.init(), Wallet.init()]);
}, 20000);
afterAll(async () => { await mongoose.disconnect(); await db.stop(); });

const pending = () => ({
  user, driver: new Types.ObjectId(), fare: 60, status: "awaiting_payment",
  paymentDeadline: new Date(Date.now() + 60000), userMobileNumber: "1234567890",
  pickupAddress: "A", dropAddress: "B", pickupLocation: { coordinates: [74,34] },
  dropLocation: { coordinates: [74.1,34.1] },
});

it("guards ownership, rolls back insufficient funds and debits and refunds once", async () => {
  const other = await Booking.create({ ...pending(), user: new Types.ObjectId() });
  expect((await confirmRide(String(other._id), "wallet")).ok).toBe(false);
  const ride = await Booking.create(pending());
  const id = String(ride._id);
  await Wallet.create({ userId: user, balance: 20 });
  expect((await confirmRide(id, "wallet")).status).toBe(400);
  expect((await Booking.findById(id))!.paymentStatus).toBe("pending");
  await Wallet.updateOne({ userId: user }, { balance: 200 });
  await Promise.all([confirmRide(id, "wallet"), confirmRide(id, "wallet")]);
  expect((await Wallet.findOne({ userId: user }))!.balance).toBe(140);
  const refund = () => cancel(new Request("http://localhost"), { params: Promise.resolve({ id }) });
  await Promise.all([refund(), refund()]);
  const account = await Wallet.findOne({ userId: user });
  expect(account.balance).toBe(200);
  expect(account.transactions).toHaveLength(2);
  const csv = await statement(new NextRequest("http://localhost/api/wallet/balance?format=csv"));
  const rows = await csv.text();
  expect(rows).toContain("debit,60.00");
  expect(rows).toContain("credit,60.00");
});

it("denies expired payments and unowned passes", async () => {
  const ride = await Booking.create({ ...pending(), paymentDeadline: new Date(0) });
  expect((await confirmRide(String(ride._id), "cash")).status).toBe(409);
  await Booking.updateOne({ _id: ride._id }, { paymentDeadline: new Date(Date.now() + 60000) });
  expect((await confirmRide(String(ride._id), "pass")).status).toBe(409);
});
