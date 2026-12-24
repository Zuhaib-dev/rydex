import { auth } from "@/lib/auth";
import connectDb from "@/lib/db";
import { shiftStart } from "@/lib/driverShift";
import { summarizeTrips, type TripEntry } from "@/lib/settlement";
import User from "@/models/user.model";
import Booking from "@/models/booking.model";

const day = 86400000;
const dateKey = (ms: number) => new Date(ms + 19800000).toISOString().slice(0, 10);

export async function GET(req: Request) {
  const user = (await auth())?.user;
  if (!user?.id || user.role !== "partner") return Response.json({}, { status: 403 });
  const days = Number(new URL(req.url).searchParams.get("days") ?? 14);
  if (![7, 14, 30].includes(days)) return Response.json({}, { status: 400 });
  await connectDb();
  const driver = await User.findOne({ _id: user.id, role: "partner", partnerStatus: "approved",
    isPartnerBlocked: { $ne: true } }).select("ratingAverage ratingCount").lean();
  if (!driver) return Response.json({}, { status: 403 });

  const now = Date.now();
  const start = +shiftStart(now) - (days - 1) * day;
  const rides = await Booking.find({
    driver: driver._id, status: "completed", paymentStatus: { $in: ["cash", "paid", "pass"] },
    completedAt: { $gte: new Date(start), $lte: new Date(now) },
  }).select("completedAt fare paymentMethod paymentStatus partnerAmount adminCommission").lean();
  const rows: TripEntry[] = rides.map(ride => ({
    id: String(ride._id), completedAt: dateKey(+ride.completedAt!),
    method: ride.paymentStatus === "cash" ? "cash" : ride.paymentMethod ?? ride.paymentStatus,
    gross: Math.round(ride.fare * 100), earned: Math.round(ride.partnerAmount * 100),
    commission: Math.round(ride.adminCommission * 100),
  }));
  const byDay = new Map<string, TripEntry[]>();
  for (const row of rows) {
    const bucket = byDay.get(row.completedAt) ?? [];
    bucket.push(row);
    byDay.set(row.completedAt, bucket);
  }
  const daily = Array.from({ length: days }, (_, i) => {
    const date = dateKey(start + i * day);
    return { date, ...summarizeTrips(byDay.get(date) ?? []) };
  });
  return Response.json({
    daily, totals: summarizeTrips(rows),
    rating: driver.ratingCount ? driver.ratingAverage : null, reviews: driver.ratingCount ?? 0,
  }, { headers: { "Cache-Control": "private, no-store" } });
}
