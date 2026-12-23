import { createHmac, timingSafeEqual } from "node:crypto";
import mongoose from "mongoose";
import { auth } from "./auth";
import connectDb from "./db";
import Booking from "@/models/booking.model";
import PaymentOrder from "@/models/paymentOrder.model";
import Pass from "@/models/pass.model";
import { emitBookingUpdated } from "./bookingEvents";
import { canPayOnline, pendingRide } from "./ridePayment";
import { applyCommissionSplit } from "./commissionSplit";
import { creditWallet } from "./wallet";
import razorpay from "./razorpay";

type Purpose = "ride" | "wallet" | "pass";
const failure = (message: string, status = 400) => Response.json({ success: false, error: message, message }, { status });
const checkout = (order: { orderId: string; amount: number }) =>
  Response.json({ orderId: order.orderId, amount: order.amount, currency: "INR" });

function signed(data: string, signature: unknown, secret?: string) {
  if (!secret || typeof signature !== "string" || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  return timingSafeEqual(createHmac("sha256", secret).update(data).digest(), Buffer.from(signature, "hex"));
}

export async function createOrder(req: Request, purpose: Purpose) {
  const user = (await auth())?.user?.id;
  if (!user) return failure("Unauthorized", 401);
  const body = await req.json().catch(() => null);
  await connectDb();
  await PaymentOrder.init();
  let amount = 50000;
  let bookingId: string | undefined;
  if (purpose === "ride") {
    if (typeof body?.bookingId !== "string" || !mongoose.isObjectIdOrHexString(body.bookingId)) return failure("Invalid ride");
    bookingId = String(body.bookingId);
    const ride = await Booking.findOne(pendingRide(bookingId, user)).lean();
    if (!ride || !(await canPayOnline(ride))) return failure("Ride unavailable for online payment", 409);
    amount = Math.round(ride.fare * 100);
    const existing = await PaymentOrder.findOne({ user, bookingId, purpose, amount });
    if (existing) return checkout(existing);
  } else if (purpose === "wallet") {
    if (typeof body?.amount !== "number" || body.amount < 1) return failure("Minimum top-up is ₹1");
    amount = Math.round(body.amount * 100);
  }
  if (!Number.isSafeInteger(amount) || amount < 1) return failure("Invalid payment amount");
  const gateway = await razorpay.orders.create({
    amount, currency: "INR", receipt: new mongoose.Types.ObjectId().toString(),
  });
  try {
    const order = await PaymentOrder.create({ orderId: gateway.id, amount, purpose, user, bookingId });
    return checkout(order);
  } catch (err) {
    if (bookingId && err instanceof mongoose.mongo.MongoServerError && err.code === 11000) {
      const winner = await PaymentOrder.findOne({ user, bookingId, purpose, amount });
      if (winner) return checkout(winner);
    }
    throw err;
  }
}

function result(outcome: string, webhook: boolean) {
  if (!webhook && outcome === "refunded") return failure("Ride closed. Payment credited to your wallet.", 409);
  return Response.json({ success: true, outcome });
}

// Webhooks and browser callbacks compete for the same durable settlement record.
async function settle(orderId: string, paymentId: string, webhook: boolean) {
  const order = await PaymentOrder.findOne({ orderId });
  if (!order) return webhook ? Response.json({ ignored: true }) : failure("Unknown order");
  if (order.paymentId) return order.paymentId === paymentId ? result(order.outcome, webhook) : failure("Order settled", 409);
  const payment = await razorpay.payments.fetch(paymentId);
  if (payment.id !== paymentId || payment.order_id !== orderId || payment.currency !== "INR" ||
      Number(payment.amount) !== order.amount || payment.status !== "captured" || !payment.captured ||
      Number(payment.amount_refunded ?? 0) !== 0) return failure("Payment capture not confirmed", 409);

  const settlement = await mongoose.connection.transaction(async session => {
    const claimed = await PaymentOrder.findOneAndUpdate(
      { orderId, paymentId: { $exists: false } }, { paymentId }, { session, returnDocument: "after" },
    );
    if (!claimed) {
      const prior = await PaymentOrder.findOne({ orderId, paymentId }).session(session);
      return { outcome: prior?.outcome };
    }
    const user = String(claimed.user);
    const amount = claimed.amount / 100;
    let booking;
    if (claimed.purpose === "pass") {
      await Pass.create([{
        userId: user, type: "7-Day Commuter Pass", balance: 10, isActive: true,
        expiresAt: new Date(Date.now() + 7 * 86400000),
      }], { session });
      claimed.outcome = "issued";
    } else if (claimed.purpose === "wallet") {
      await creditWallet(user, amount, "Wallet top-up " + paymentId, undefined, session);
      claimed.outcome = "credited";
    } else {
      booking = await Booking.findOneAndUpdate(
        { ...pendingRide(String(claimed.bookingId), user), fare: amount },
        { $set: {
          status: "confirmed", paymentMethod: "online", paymentStatus: "paid", ...applyCommissionSplit(amount),
        }, $unset: { paymentDeadline: 1 } },
        { session, returnDocument: "after" },
      );
      if (!booking) {
        // Preserve the existing wallet refund policy for late captures.
        await creditWallet(user, amount, "Refund for closed ride " + paymentId, claimed.bookingId, session);
      }
      claimed.outcome = booking ? "confirmed" : "refunded";
    }
    await claimed.save({ session });
    return { outcome: claimed.outcome, booking };
  });
  if (!settlement.outcome) return failure("Settlement conflict", 409);
  if (settlement.booking) {
    settlement.booking.$session(null);
    await emitBookingUpdated(settlement.booking);
  }
  return result(settlement.outcome, webhook);
}

export async function verifyOrder(req: Request, purpose: Purpose) {
  const user = (await auth())?.user?.id;
  if (!user) return failure("Unauthorized", 401);
  const body = await req.json().catch(() => null);
  const orderId = body?.razorpay_order_id;
  const paymentId = body?.razorpay_payment_id;
  if (typeof orderId !== "string" || typeof paymentId !== "string" ||
      !/^order_[a-zA-Z0-9]+$/.test(orderId) || !/^pay_[a-zA-Z0-9]+$/.test(paymentId)) return failure("Invalid payment");
  await connectDb();
  const order = await PaymentOrder.findOne({ orderId, user, purpose });
  if (!order || (purpose === "ride" && String(order.bookingId) !== body.bookingId)) return failure("Order mismatch", 403);
  if (!signed(order.orderId + "|" + paymentId, body.razorpay_signature, process.env.RAZORPAY_KEY_SECRET)) {
    return failure("Invalid payment signature");
  }
  return settle(order.orderId, paymentId, false);
}

export async function captureWebhook(req: Request) {
  const raw = await req.text();
  if (!signed(raw, req.headers.get("x-razorpay-signature"), process.env.RAZORPAY_WEBHOOK_SECRET)) {
    return failure("Invalid webhook signature", 401);
  }
  const event = JSON.parse(raw);
  if (event.event !== "payment.captured") return Response.json({ ignored: true });
  const payment = event.payload?.payment?.entity;
  if (typeof payment?.order_id !== "string" || typeof payment.id !== "string") return failure("Invalid payment");
  await connectDb();
  return settle(payment.order_id, payment.id, true);
}
