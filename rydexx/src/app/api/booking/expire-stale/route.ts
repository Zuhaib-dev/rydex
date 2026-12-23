import { NextRequest, NextResponse } from "next/server";
import connectDb from "@/lib/db";
import Booking from "@/models/booking.model";
import { emitBookingUpdated } from "@/lib/bookingEvents";
import { cascadeBooking } from "@/lib/matchmaker";

/**
 * POST /api/booking/expire-stale
 *
 * Internal cron endpoint — expires all bookings stuck in `awaiting_payment`
 * past their paymentDeadline. Called by the socket server every 60 seconds.
 *
 * Protected by CASCADE_INTERNAL_SECRET header (same secret reused for internal calls).
 */
export async function POST(req: NextRequest) {
  // ── Internal auth ─────────────────────────────────────────────
  const secret = process.env.CASCADE_INTERNAL_SECRET;
  if (!secret || req.headers.get("x-cascade-secret") !== secret) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  await connectDb();

  const now = new Date();

  // Recover offers missed during socket or Redis outages.
  const missed = await Booking.find({
    status: "requested", driverAssignedAt: { $lt: new Date(now.getTime() - 50_000) },
  }).select("driver").sort({ driverAssignedAt: 1 }).limit(30).lean();
  for (const offer of missed) {
    if (offer.driver) await cascadeBooking(String(offer._id), String(offer.driver)).catch(
      () => console.warn("Offer retry failed", offer._id),
    );
  }
  const filter = { status: "awaiting_payment", paymentStatus: "pending", paymentDeadline: { $lte: now } };
  const stale = await Booking.find(filter).select("_id").limit(100).lean();
  let expired = 0;
  for (const ride of stale) {
    const booking = await Booking.findOneAndUpdate({ ...filter, _id: ride._id },
      { status: "expired" }, { returnDocument: "after" });
    if (!booking) continue;
    expired++;
    await emitBookingUpdated(booking, { status: "expired" });
  }
  return NextResponse.json({ success: true, expired });
}
