import mongoose from "mongoose";
import connectDb from "@/lib/db";
import Booking from "@/models/booking.model";
import { emitBookingUpdated } from "@/lib/bookingEvents";
import { auth } from "@/lib/auth";
import { creditWallet } from "@/lib/wallet";

export async function POST(_req: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const user = (await auth())?.user?.id;
  if (!user) return Response.json({ message: "Unauthorized" }, { status: 401 });
  await connectDb();
  const booking = await mongoose.connection.transaction(async session => {
    const ride = await Booking.findOneAndUpdate({
      _id: id, user, status: { $in: ["scheduled", "requested", "awaiting_payment", "confirmed", "arriving"] },
      // A pass awaiting redemption after drop-off is no longer cancellable.
      startedAt: null,
    }, { status: "cancelled" }, { returnDocument: "after", session });
    if (ride?.paymentStatus === "paid" && ride.fare > 0) {
      await creditWallet(user, ride.fare, "Refund for cancelled ride #" + id.slice(-6).toUpperCase(), id, session);
    }
    return ride;
  });
  if (!booking) return Response.json({ message: "Ride cannot be cancelled" }, { status: 409 });
  booking.$session(null);
  await emitBookingUpdated(booking);
  return Response.json({ success: true });
}
