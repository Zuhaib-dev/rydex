import { auth } from "@/lib/auth";
import connectDb from "@/lib/db";
import Booking from "@/models/booking.model";

export async function GET(_: Request, context: { params: Promise<{ id: string }> }) {
  const user = (await auth())?.user?.id;
  if (!user) return Response.json({}, { status: 401 });
  const { id } = await context.params;
  if (!/^[a-f0-9]{24}$/i.test(id)) return Response.json({}, { status: 404 });
  await connectDb();
  const trip = await Booking.findOne({
    _id: id, user, status: "completed", paymentStatus: { $in: ["paid", "cash", "pass"] },
  }).select("completedAt pickupAddress dropAddress tripDistanceKm fare paymentStatus paymentMethod discount").lean();
  if (!trip) return Response.json({}, { status: 404 });
  const clean = (text: string) => text.replace(/[\r\n\u2028\u2029]/g, " ");
  const method = trip.paymentStatus === "paid" ? trip.paymentMethod || "paid" : trip.paymentStatus;
  const rows = [
    "RYDEX   /   Trip receipt", "Booking " + id,
    trip.completedAt && "Completed " + trip.completedAt.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) + " IST",
    "From " + clean(trip.pickupAddress), "To " + clean(trip.dropAddress),
    trip.tripDistanceKm != null && "Distance " + trip.tripDistanceKm + " km",
    trip.discount && "Discount applied INR " + trip.discount.toFixed(2),
    "Trip fare INR " + trip.fare.toFixed(2),
    "Payment method " + method, "Payment status " + trip.paymentStatus,
  ];
  return new Response(rows.filter(Boolean).join("\r\n"), { headers: {
    "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "private, no-store",
    "Content-Disposition": 'attachment; filename="rydex-' + id + '.txt"',
  } });
}
