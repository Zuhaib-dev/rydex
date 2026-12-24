import { auth } from "@/lib/auth";
import connectDb from "@/lib/db";
import Booking from "@/models/booking.model";

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  const user = (await auth())?.user?.id;
  if (!user) return Response.json({}, { status: 401 });
  const { id } = await context.params;
  if (!/^[a-f0-9]{24}$/i.test(id)) return Response.json({}, { status: 404 });
  await connectDb();
  const ride = await Booking.findOne({
    _id: id, user, status: { $in: ["completed", "cancelled", "expired", "rejected"] },
  }).select("pickupAddress dropAddress pickupLocation dropLocation passengers vehicleType").lean();
  if (!ride) return Response.json({}, { status: 404 });
  const points = [
    { address: ride.pickupAddress, coords: ride.pickupLocation?.coordinates },
    { address: ride.dropAddress, coords: ride.dropLocation?.coordinates },
  ];
  if (points.some(({ address, coords }) => !address || coords?.length !== 2 ||
    !coords.every(Number.isFinite) || Math.abs(coords[0]) > 180 || Math.abs(coords[1]) > 90)) {
    return Response.json({}, { status: 422 });
  }
  if (new URL(req.url).searchParams.get("return") === "1") points.reverse();
  const [from, to] = points;
  return Response.json({
    pickup: from.address, pickupLng: String(from.coords[0]), pickupLat: String(from.coords[1]),
    drop: to.address, dropLng: String(to.coords[0]), dropLat: String(to.coords[1]),
    passengers: String(ride.passengers || 1), vehicle: ride.vehicleType || "car",
  }, { headers: { "Cache-Control": "private, no-store" } });
}
