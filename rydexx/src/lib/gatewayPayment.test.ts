// @vitest-environment node
import { createHmac } from "node:crypto";
import mongoose, { Types } from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { beforeAll, afterAll, expect, it, vi } from "vitest";
import Booking from "@/models/booking.model";
import Wallet from "@/models/wallet.model";
import Pass from "@/models/pass.model";
import PaymentOrder from "@/models/paymentOrder.model";
import { captureWebhook, createOrder, verifyOrder } from "./gatewayPayment";

const user = new Types.ObjectId();
vi.mock("./auth", () => ({ auth: () => ({ user: { id: String(user) } }) }));
vi.mock("./db", () => ({ default: vi.fn() }));
vi.mock("./bookingEvents", () => ({ emitBookingUpdated: vi.fn() }));
vi.mock("./geoFence", () => ({ checkBookingGeoFence: () => ({ allowed: true }) }));
const gateway = vi.hoisted(() => ({ create: vi.fn(), fetch: vi.fn() }));
vi.mock("./razorpay", () => ({ default: { orders: gateway, payments: gateway } }));
let db: MongoMemoryReplSet;
beforeAll(async () => {
  vi.stubEnv("RAZORPAY_KEY_SECRET", "test");
  vi.stubEnv("RAZORPAY_WEBHOOK_SECRET", "hook");
  db = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(db.getUri());
  await Promise.all([Booking.init(), Wallet.init(), PaymentOrder.init(), Pass.init()]);
}, 20000);
afterAll(async () => { vi.unstubAllEnvs(); await mongoose.disconnect(); await db.stop(); });
const sign = (body: string, key = "test") => createHmac("sha256", key).update(body).digest("hex");
const request = (body: object, signature = "") => new Request("http://localhost", {
  method: "POST", body: JSON.stringify(body), headers: { "x-razorpay-signature": signature },
});
function fixture(name: string, amount: number) {
  const order_id = "order_" + name;
  const id = "pay_" + name;
  gateway.create.mockResolvedValue({ id: order_id });
  const payment = { order_id, id, amount, currency: "INR", status: "captured", captured: true };
  gateway.fetch.mockResolvedValue(payment);
  const event = { event: "payment.captured", payload: { payment: { entity: payment } } };
  const callback = { razorpay_order_id: order_id, razorpay_payment_id: id, razorpay_signature: sign(order_id + "|" + id) };
  return { callback, payment, event, hook: () => captureWebhook(request(event, sign(JSON.stringify(event), "hook"))) };
}
it("uses saved top-up amount, rejects other purposes and deduplicates webhook races", async () => {
  const { callback, hook, event } = fixture("wallet", 1200);
  await createOrder(request({ amount: 12 }), "wallet");
  expect((await verifyOrder(request(callback), "pass")).status).toBe(403);
  expect((await captureWebhook(request(event, "wrong"))).status).toBe(401);
  const results = await Promise.all([verifyOrder(request({ ...callback, amount: 1000 }), "wallet"), hook()]);
  expect(results.every(r => r.ok)).toBe(true);
  expect((await Wallet.findOne({ userId: user })).balance).toBe(12);
});
it("issues a single pass on repeated delivery", async () => {
  const { callback, hook } = fixture("pass", 50000);
  await createOrder(request({}), "pass");
  await hook();
  expect((await verifyOrder(request(callback), "pass")).ok).toBe(true);
  expect(await Pass.countDocuments()).toBe(1);
});
it("binds a captured payment to one ride and amount", async () => {
  const { callback, payment } = fixture("ride", 6000);
  const ride = await Booking.create({
    user, driver: new Types.ObjectId(), fare: 60, status: "awaiting_payment",
    paymentDeadline: new Date(Date.now() + 60000), userMobileNumber: "1234567890",
    pickupAddress: "A", dropAddress: "B", pickupLocation: { coordinates: [74,34] },
    dropLocation: { coordinates: [74.1,34.1] },
  });
  const bookingId = String(ride._id);
  expect((await createOrder(request({ bookingId }), "ride")).ok).toBe(true);
  expect((await verifyOrder(request({ ...callback, bookingId: "wrong" }), "ride")).status).toBe(403);
  const verify = () => verifyOrder(request({ ...callback, bookingId }), "ride");
  gateway.fetch.mockResolvedValueOnce({ ...payment, amount: 1 });
  expect((await verify()).status).toBe(409);
  gateway.fetch.mockResolvedValueOnce({ ...payment, captured: false });
  expect((await verify()).status).toBe(409);
  expect((await verify()).ok).toBe(true);
  expect((await Booking.findById(bookingId)).paymentStatus).toBe("paid");
});
