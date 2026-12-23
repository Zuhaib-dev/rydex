import { NextResponse } from "next/server";
import { driverFields, vehicleFields, privateOtpFields } from "@/lib/bookingPrivacy";
import "@/models/user.model";
import "@/models/vehicle.model";
import connectDb from "@/lib/db";
import Booking from "@/models/booking.model";
import { auth } from "@/lib/auth";

export async function GET() {
  await connectDb();

  const session = await auth();
  if (!session?.user?.id)
    return NextResponse.json({ booking: null });

  const booking = await Booking.findOne({
    driver: session.user.id,
    status: {
      $in: ["awaiting_payment", "confirmed", "arriving", "arrived", "started"],
    },
  }).sort({ createdAt: -1 }).select(privateOtpFields).populate("user", "name image mobileNumber").populate("driver", driverFields).populate("vehicle", vehicleFields).lean();
  

  return NextResponse.json( booking );
}
