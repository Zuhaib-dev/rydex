import { NextResponse } from "next/server";
export const dynamic = "force-dynamic";
import { bookingView, vehicleFields } from "@/lib/bookingPrivacy";
import connectDb from "@/lib/db";
import Booking from "@/models/booking.model";
import "@/models/user.model";
import "@/models/vehicle.model";
import { auth } from "@/lib/auth";

export async function GET() {
  await connectDb();

  const session = await auth();
  if (!session?.user?.id)
    return NextResponse.json({ booking: null });

  const booking = await Booking.findOne({
    user: session.user.id,
    status: {
      $in: ["requested", "awaiting_payment", "confirmed", "arriving", "arrived", "started"],
    },
  })
    .sort({ createdAt: -1 })
    .populate("driver", "name mobileNumber ratingAverage ratingCount image")
    .populate("vehicle", vehicleFields)
    .lean();

  return NextResponse.json({ booking: booking ? bookingView(booking, true) : null });
}
