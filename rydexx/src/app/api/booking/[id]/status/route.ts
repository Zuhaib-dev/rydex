import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import connectDb from "@/lib/db";
import Booking from "@/models/booking.model";

export async function GET(
  req: Request,
  context: { params:Promise< { id: string }> }
) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  await connectDb();
  const { id } = await context.params;
  const booking = await Booking.findOne({
    _id: id, $or: [{ user: session.user.id }, { driver: session.user.id }],
  }).select("status");

  if (!booking)
    return NextResponse.json({ status: "expired" });

  return NextResponse.json({ status: booking.status });
}