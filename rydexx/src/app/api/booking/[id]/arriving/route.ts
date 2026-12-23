import { NextRequest, NextResponse } from "next/server";
import connectDb from "@/lib/db";
import Booking from "@/models/booking.model";
import { emitBookingUpdated } from "@/lib/bookingEvents";
import { auth } from "@/lib/auth";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  await connectDb();

  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  const booking = await Booking.findOneAndUpdate(
    { _id: id, driver: session.user.id, status: "confirmed" },
    { $set: { status: "arriving", arrivingAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!booking) return NextResponse.json({ message: "Ride no longer available" }, { status: 409 });
  await emitBookingUpdated(booking, { status: booking.status });
  return NextResponse.json({ success: true });
}
