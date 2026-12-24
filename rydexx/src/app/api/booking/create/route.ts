import { NextResponse } from "next/server";
import connectDb from "@/lib/db";
import Booking, { activeRideStatuses } from "@/models/booking.model";
import User from "@/models/user.model";
import Coupon from "@/models/coupon.model";
import { auth } from "@/lib/auth";
import { notifyAdminDashboard } from "@/lib/adminEvents";
import { findPartnerWithRadiusExpansion } from "@/lib/matching/findPartner";
import { dispatchBookingToPartner } from "@/lib/matching/dispatch";
import mongoose from "mongoose";
import type { LngLat } from "@/lib/matching/geo";
import {
  loadValidQuote,
  quoteToSnapshot,
} from "@/lib/createBookingQuote";
import { getRedisClient } from "@/lib/redis";
import { bookingCreateSchema } from "@/lib/validations/booking";

export async function POST(req: Request) {
  try {
    return await createBooking(req);
  } catch (error) {
    const ref = crypto.randomUUID().slice(0, 8);
    console.error("Booking creation failed", {
      ref,
      name: error instanceof Error ? error.name : "Unknown",
      code: error instanceof Error && "code" in error && typeof error.code === "number" ? error.code : undefined,
    });
    return NextResponse.json({
      message: "Couldn’t confirm your request. Check your bookings before retrying. Reference " + ref,
    }, { status: 503 });
  }
}

async function createBooking(req: Request) {
  await connectDb();

  const session = await auth();
  if (!session?.user?.id)
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => null);
  const validation = bookingCreateSchema.safeParse(body);
  if (!validation.success) {
    const errorMsg = validation.error.issues[0]?.message || "Validation failed";
    return NextResponse.json(
      { message: errorMsg, errors: validation.error.format() },
      { status: 400 }
    );
  }

  const { quoteId, mobileNumber: rawMobile } = validation.data;
  const user = session.user.id;
  const reply = (ride: { _id: unknown; status: string; scheduledAt?: Date; driverAssignedAt?: Date | null; matchRadiusMeters?: number }, dispatchEtaMinutes?: number) =>
    NextResponse.json({ success: true, booking: { _id: ride._id, status: ride.status, scheduledAt: ride.scheduledAt,
      ...(ride.status === "requested" ? {driverAssignedAt: ride.driverAssignedAt, matchRadiusMeters: ride.matchRadiusMeters, dispatchEtaMinutes} : {}),
    } });
  const conflict = (message: string) => NextResponse.json({ message }, { status: 409 });
  await Booking.init();
  const [account, prior] = await Promise.all([
    User.findById(user).select("isPartnerBlocked mobileNumber").lean(),
    Booking.findOne({ user, quoteId }).lean(),
  ]);
  if (!account || account.isPartnerBlocked) return NextResponse.json({ message: "Forbidden" }, { status: 403 });
  if (prior) return reply(prior);
  const mobileNumber = String(rawMobile ?? account.mobileNumber ?? "").replace(/\D/g, "");
  if (!/^\d{7,15}$/.test(mobileNumber)) return NextResponse.json({ message: "Invalid mobile number" }, { status: 400 });
  const quote = await loadValidQuote(quoteId, user);
  if (!quote) {
    const retry = await Booking.findOne({ user, quoteId }).lean();
    return retry ? reply(retry) : conflict("Quote expired. Please get a new fare.");
  }
  const snapshot = quoteToSnapshot(quote);
  const isScheduled = Boolean(snapshot.scheduledAt);
  if (isScheduled && !(new Date(snapshot.scheduledAt!).getTime() > Date.now())) return conflict("Choose a future time.");
  if (!isScheduled) {
    const existing = await Booking.findOne({ user, status: { $in: activeRideStatuses } }).lean();
    if (existing) return reply(existing);
  }

  const matchedPartner = isScheduled ? null : await findPartnerWithRadiusExpansion({
    pickupCoordinates: snapshot.pickupLocation.coordinates as LngLat,
    vehicleType: snapshot.vehicleType, passengers: snapshot.passengers, excludePartnerIds: [user],
  });
  if (!isScheduled && !matchedPartner) {
    const retry = await Booking.findOne({ user, quoteId }).lean();
    return retry ? reply(retry) : NextResponse.json({ message: "No drivers available nearby", code: "NO_DRIVERS" }, { status: 404 });
  }
  const match = matchedPartner?.match;
  const booking = new Booking({
    ...snapshot, user, quoteId, userMobileNumber: mobileNumber,
    driver: match?.partnerId, vehicle: match?.vehicleId, driverMobileNumber: match?.mobileNumber,
    status: isScheduled ? "scheduled" : "requested",
    attemptedDrivers: match ? [match.partnerId] : [],
    driverAssignedAt: match ? new Date() : null,
    matchRadiusMeters: matchedPartner?.radiusMeters, matchRadiusTierIndex: matchedPartner?.tierIndex,
  });
  try {
    if (snapshot.promoCode) {
      await mongoose.connection.transaction(async session => {
        const coupon = await Coupon.findOneAndUpdate({
          code: snapshot.promoCode, isActive: true, expiryDate: { $gte: new Date() },
          usedByUsers: { $ne: user },
          $or: [{ usageLimit: null }, { $expr: { $lt: ["$usedCount", "$usageLimit"] } }],
        }, { $inc: { usedCount: 1 }, $addToSet: { usedByUsers: user } }, { session });
        if (!coupon) throw new Error("coupon unavailable");
        await booking.save({ session });
      });
      booking.$session(null);
    } else {
      await booking.save();
    }
  } catch (error) {
    if (error instanceof Error && error.message === "coupon unavailable") return conflict("Coupon unavailable. Refresh your quote.");
    if (error instanceof mongoose.mongo.MongoServerError && error.code === 11000) {
      const prior = await Booking.findOne({ user, $or: [{ quoteId }, { status: { $in: activeRideStatuses } }] }).lean();
      return prior ? reply(prior) : conflict("Driver is busy. Please retry.");
    }
    throw error;
  }

  // The reservation is durable. The driver's pending requests and the rider's
  // status refresh can recover missed notifications without a second checkout.
  const results = await Promise.allSettled([
    matchedPartner
      ? dispatchBookingToPartner(booking, matchedPartner.match, matchedPartner.radiusMeters)
      : notifyAdminDashboard({ scope: "all", reason: "booking-created" }),
    rawMobile ? User.updateOne({ _id: user }, { mobileNumber }) : undefined,
    Promise.resolve().then(() => getRedisClient().del(`quote:${quoteId}`)),
  ]);
  if (results[0].status === "rejected") console.warn("Saved booking notification failed");
  if (results[1].status === "rejected") console.warn("Saved booking profile update failed");
  return reply(booking, match?.etaMinutes);
}
