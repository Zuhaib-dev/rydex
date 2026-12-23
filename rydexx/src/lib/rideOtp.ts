import { randomInt } from "node:crypto";
import { auth } from "@/lib/auth";
import connectDb from "@/lib/db";
import Booking from "@/models/booking.model";
import { emitBookingUpdated } from "@/lib/bookingEvents";

const error = (message: string, status: number) => Response.json({ message }, { status });

export async function rideOtp(req: Request, leg: "pickup" | "drop", action: "send" | "verify", id?: string) {
  const session = await auth();
  const driver = session?.user?.id;
  if (!driver) return error("Unauthorized", 401);
  const body = await req.json().catch(() => null);
  const bookingId = id ?? body?.bookingId;
  if (typeof bookingId !== "string" || !/^[a-f\d]{24}$/i.test(bookingId)) return error("Invalid booking", 400);
  await connectDb();
  const ride = await Booking.findById(bookingId).select("driver status paymentStatus").lean();
  if (!ride) return error("Booking not found", 404);
  if (String(ride.driver) !== driver) return error("Forbidden", 403);

  const pickup = leg === "pickup";
  const code = pickup ? "pickupOtp" : "dropOtp";
  const expiry = code + "Expires";
  const now = new Date();
  const filter = { _id: ride._id, driver, status: ride.status, paymentStatus: ride.paymentStatus };

  if (action === "send") {
    if (pickup ? !["confirmed", "arriving", "arrived"].includes(ride.status) : ride.status !== "started") {
      return error(pickup ? "Ride is not ready for pickup" : "Booking must be started before sending drop OTP", 409);
    }
    const otp = String(randomInt(1000, 10000));
    const booking = await Booking.findOneAndUpdate({
      ...filter, $or: [{ [expiry]: null }, { [expiry]: { $lte: new Date(now.getTime() + 270_000) } }],
    }, { $set: {
      [code]: otp, [expiry]: new Date(now.getTime() + 300_000), rideOtpAttempts: 0,
      ...(pickup ? { status: "arrived", arrivedAt: now } : {}),
    } }, { returnDocument: "after" });
    if (!booking) return error("Check the ride or wait 30 seconds before resending", 429);
    await emitBookingUpdated(booking, { [code]: otp, status: booking.status });
    return Response.json({ success: true, message: pickup ? "Pickup OTP sent" : "drop OTP sent" });
  }

  if (ride.status !== (pickup ? "arrived" : "started")) return error("Ride phase changed", 409);
  if (typeof body?.otp !== "string" || !/^\d{4}$/.test(body.otp)) return error("Enter a four-digit OTP", 400);
  const eligible = {
    ...filter, [expiry]: { $gt: now },
    $or: [{ rideOtpAttempts: { $exists: false } }, { rideOtpAttempts: { $lt: 5 } }],
  };
  const pass = !pickup && ride.paymentStatus === "pass";
  const transition = pickup ? { status: "started", startedAt: now }
    : pass ? { status: "awaiting_payment" } : { status: "completed", completedAt: now };
  const booking = await Booking.findOneAndUpdate(
    { ...eligible, [code]: body.otp },
    { $set: transition, $unset: { [code]: 1, [expiry]: 1, rideOtpAttempts: 1 } },
    { returnDocument: "after" },
  );
  if (!booking) {
    await Booking.updateOne({ ...eligible, [code]: { $ne: body.otp } }, { $inc: { rideOtpAttempts: 1 } });
    return error("OTP invalid, expired or attempts exhausted", 400);
  }
  await emitBookingUpdated(booking, { status: booking.status, [code]: "" });
  return Response.json({ success: true, status: booking.status });
}
