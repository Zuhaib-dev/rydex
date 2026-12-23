import { MATCH_ACCEPT_TIMEOUT_MS } from "@/lib/matching/config";
import connectDb from "@/lib/db";
import Booking from "@/models/booking.model";
import { emitBookingUpdated } from "@/lib/bookingEvents";
import { auth } from "@/lib/auth";
import { NextResponse, NextRequest } from "next/server";

export async function POST(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  await connectDb();

  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  const booking = await Booking.findOneAndUpdate(
    { _id: id, driver: session.user.id, status: "requested",
      driverAssignedAt: { $gt: new Date(Date.now() - MATCH_ACCEPT_TIMEOUT_MS) } },
    { $set: { status: "awaiting_payment", paymentDeadline: new Date(Date.now() + 5 * 60_000) } },
    { returnDocument: "after" },
  );
  if (!booking) return NextResponse.json({ message: "Ride no longer available" }, { status: 409 });
  await emitBookingUpdated(booking, { status: booking.status });
  return NextResponse.json({ success: true });
}
