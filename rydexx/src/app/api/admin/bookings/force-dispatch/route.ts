import { dispatchBlock } from "@/lib/towerStatus";
import { fitsVehicle } from "@/lib/rideOptions";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import dbConnect from "@/lib/db";
import Booking from "@/models/booking.model";
import User from "@/models/user.model";
import Vehicle from "@/models/vehicle.model";
import { emitBookingUpdated } from "@/lib/bookingEvents";
import { isObjectIdOrHexString } from "mongoose";

export async function POST(req: Request) {
  try {
    const session = await auth();

    if (!session || session.user?.role !== "admin") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { bookingId, partnerId } = await req.json();

    if (!isObjectIdOrHexString(bookingId) || !isObjectIdOrHexString(partnerId)) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
    }

    await dbConnect();

    const booking = await Booking.findById(bookingId);
    if (!booking) {
      return NextResponse.json({ error: "Booking not found" }, { status: 404 });
    }

    if (!["requested", "rejected"].includes(booking.status) || booking.paymentStatus !== "pending") {
      return NextResponse.json({ error: `Cannot force dispatch booking with status: ${booking.status}` }, { status: 400 });
    }

    if (String(booking.user) === partnerId) return NextResponse.json({ error: "Driver must differ from rider" }, { status: 409 });
    const partner = await User.findOne({ _id: partnerId, role: "partner", partnerStatus: "approved", isOnline: true, isPartnerBlocked: { $ne: true } });
    if (!partner) {
      return NextResponse.json({ error: "Partner not found" }, { status: 404 });
    }

    const blocked = dispatchBlock({ ...partner.toObject(), selectedVehicle: !!partner.activeVehicleId }, Date.now());
    if (blocked) return NextResponse.json({ error: blocked }, { status: 409 });
    const vehicle = await Vehicle.findOne({ owner: partnerId, type: booking.vehicleType, _id: partner.activeVehicleId, isActive: true, status: "approved" });
    if (!vehicle) {
      return NextResponse.json({ error: "Partner has no active approved vehicle" }, { status: 400 });
    }

    if (!fitsVehicle(vehicle.type, booking.passengers, vehicle.seatingCapacity)) {
      return NextResponse.json({ error: "Insufficient passenger capacity" }, { status: 409 });
    }
    const assigned = await Booking.findOneAndUpdate(
      { _id: bookingId, driver: booking.driver, status: booking.status, paymentStatus: "pending" },
      { $set: {
        driver: partnerId, vehicle: vehicle._id, driverMobileNumber: partner.mobileNumber,
        driverAssignedAt: new Date(), status: "awaiting_payment",
        paymentDeadline: new Date(Date.now() + 300_000), matchRadiusMeters: 50000,
      }, $addToSet: { attemptedDrivers: partnerId } },
      { returnDocument: "after" },
    );
    if (!assigned) return NextResponse.json({ error: "Ride already changed" }, { status: 409 });
    await emitBookingUpdated(assigned, { status: "awaiting_payment", isForceDispatched: true });

    return NextResponse.json({
      success: true,
      message: `Force dispatched successfully to ${partner.name}`
    });

  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === 11000) {
      return NextResponse.json({ error: "Driver or rider already busy" }, { status: 409 });
    }
    return NextResponse.json({ error: "Failed to force dispatch" }, { status: 500 });
  }
}
