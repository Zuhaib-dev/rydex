import { emitBookingSync } from "@/lib/bookingEvents";
import User from "@/models/user.model";
import { after } from "next/server";
import { auth } from "@/lib/auth";
import connectDb from "@/lib/db";
import { logAdminAction } from "@/lib/auditLogger";
import Booking from "@/models/booking.model";
import { NextResponse } from "next/server";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await connectDb();
    const session = await auth();
    if (!session || !session.user?.email || session.user?.role !== "admin") {
      return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    }

    const bookingId = (await context.params).id;
    if (!session.user.id || !await User.exists({ _id: session.user.id, role: "admin" })) {
      return NextResponse.json({}, { status: 403 });
    }
    if (!/^[a-f0-9]{24}$/i.test(bookingId)) return NextResponse.json({}, { status: 400 });
    const data = await request.json().catch(() => null);
    if (typeof data?.at !== "string" || !Number.isFinite(Date.parse(data.at))) {
      return NextResponse.json({ message: "Refresh the alert" }, { status: 400 });
    }
    const booking = await Booking.findOneAndUpdate(
      { _id: bookingId, sosTriggered: true, sosTriggeredAt: new Date(data.at) },
      { $set: { sosTriggered: false } },
      { returnDocument: "after" }
    );
    if (!booking) return NextResponse.json({ message: "No active SOS" }, { status: 409 });

    // Log the admin action
    await logAdminAction({
      adminEmail: session.user.email,
      action: "resolve_sos",
      targetId: booking._id,
      targetModel: "Booking",
      targetName: `Booking #${String(booking._id).substring(booking._id.toString().length - 6).toUpperCase()}`,
      details: "Resolved SOS alert raised at " + booking.sosTriggeredAt
    });
    after(async () => { await emitBookingSync(bookingId); });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Resolve SOS error:", error);
    return NextResponse.json(
      { message: "An internal server error occurred." },
      { status: 500 }
    );
  }
}
