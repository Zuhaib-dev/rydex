import { MATCH_ACCEPT_TIMEOUT_MS } from "@/lib/matching/config";
import { auth } from "@/lib/auth";
import connectDb from "@/lib/db";
import Booking from "@/models/booking.model";
import { NextResponse } from "next/server";


export async function GET() {
  try {
    await connectDb();

    /* ===== AUTH CHECK ===== */
    const session = await auth();

    if (!session?.user?.id) {
      return NextResponse.json(
        { message: "Unauthorized" },
        { status: 401 }
      );
    }

    if (session.user.role !== "partner") {
      return NextResponse.json(
        { message: "Forbidden" },
        { status: 403 }
      );
    }

    const vendorId = session.user.id;

    /* ===== FETCH PENDING BOOKINGS ===== */
    const bookings = await Booking.find({
      driver: vendorId,
      status: "requested",
      driverAssignedAt: { $gt: new Date(Date.now() - MATCH_ACCEPT_TIMEOUT_MS) },
    })
      .sort({ createdAt: -1 })
      .select(
        "_id pickupAddress dropAddress fare vehicleType tripDistanceKm durationMinutes createdAt driverAssignedAt passengers notes scheduledAt",
      );

    return NextResponse.json({
      bookings, serverTime: Date.now(),
    });

  } catch (error) {
    console.error("Pending Bookings Error:", error);

    return NextResponse.json(
      { message: "Server Error" },
      { status: 500 }
    );
  }
}
