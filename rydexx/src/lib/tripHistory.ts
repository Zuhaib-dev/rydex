import { auth } from "@/lib/auth";
import connectDb from "@/lib/db";
import "@/models/user.model";
import "@/models/vehicle.model";
import Booking from "@/models/booking.model";

const groups = {
  active: ["requested", "awaiting_payment", "confirmed", "arriving", "arrived", "started", "scheduled"],
  completed: ["completed"],
  cancelled: ["cancelled", "expired", "rejected"],
};

export async function tripHistory(req: Request, field: "user" | "driver") {
  const id = (await auth())?.user?.id;
  if (!id) return Response.json({}, { status: 401 });
  const params = new URL(req.url).searchParams;
  const page = Number(params.get("page") ?? 1);
  const limit = Number(params.get("limit") ?? 10);
  const group = params.get("group") ?? "all";
  if (!Number.isInteger(page) || page < 1 || page > 100000 ||
      !Number.isInteger(limit) || limit < 1 || limit > 50 ||
      (group !== "all" && !Object.hasOwn(groups, group))) {
    return Response.json({ message: "Invalid history filter" }, { status: 400 });
  }
  const filter = {
    [field]: id,
    ...(group === "all" ? {} : { status: { $in: groups[group as keyof typeof groups] } }),
  };
  await connectDb();
  const query = Booking.find(filter)
    .select("status createdAt completedAt pickupAddress dropAddress fare paymentStatus paymentMethod tripDistanceKm")
    .sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit);
  if (field === "user") {
    query.populate("driver", "name -_id").populate("vehicle", "vehicleModel type -_id");
  }
  const [total, bookings] = await Promise.all([Booking.countDocuments(filter), query.lean()]);
  if (field === "user") {
    for (const ride of bookings) {
      if (["requested", "scheduled"].includes(ride.status)) {
        Object.assign(ride, { driver: undefined, vehicle: undefined });
      }
    }
  }
  return Response.json({ bookings, pagination: { page, limit, total, pages: Math.ceil(total / limit) } },
    { headers: { "Cache-Control": "private, no-store" } });
}
