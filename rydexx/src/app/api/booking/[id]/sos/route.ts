import connectDb from "@/lib/db";
import Booking from "@/models/booking.model";
import { auth } from "@/lib/auth";
import { emitBookingSync } from "@/lib/bookingEvents";
import { after } from "next/server";

export async function POST(_: Request, context: { params: Promise<{ id: string }> }) {
  const user = (await auth())?.user?.id;
  if (!user) return Response.json({}, { status: 401 });
  const { id } = await context.params;
  if (!/^[a-f0-9]{24}$/i.test(id)) return Response.json({}, { status: 404 });
  await connectDb();
  const active = {
    _id: id, $or: [{ user }, { driver: user }],
    status: { $in: ["confirmed", "arriving", "arrived", "started"] },
  };
  const booking = await Booking.findOneAndUpdate(
    { ...active, sosTriggered: { $ne: true } },
    { $set: { sosTriggered: true, sosTriggeredAt: new Date() } },
    { returnDocument: "after" }
  );
  if (booking) {
    // The tower also polls MongoDB. A socket outage must not delay acknowledgement.
    after(async () => { await emitBookingSync(id); });
  } else if (!await Booking.exists({ ...active, sosTriggered: true })) {
    return Response.json({ message: "No active ride found" }, { status: 409 });
  }
  return Response.json({ success: true });
}
