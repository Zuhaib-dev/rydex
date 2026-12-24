import { createHash, randomBytes } from "node:crypto";
import connectDb from "@/lib/db";
import { auth } from "@/lib/auth";
import Booking from "@/models/booking.model";
import TripShare from "@/models/tripShare.model";
import "@/models/user.model";
import "@/models/vehicle.model";

type Context = { params: Promise<{ id: string }> };
const active = ["confirmed", "arriving", "arrived", "started"];
const digest = (key: string) => createHash("sha256").update(key).digest("hex");
const reply = (data: object, status = 200) => Response.json(data, {
  status, headers: { "Cache-Control": "private, no-store" },
});
const expired = () => reply({ message: "Link expired or unavailable" }, 410);

async function manage(context: Context, revoke: boolean) {
  const session = await auth();
  if (!session?.user?.id) return reply({}, 401);
  const { id } = await context.params;
  if (!/^[a-f0-9]{24}$/i.test(id)) return reply({}, 404);
  await connectDb();
  const booking = await Booking.findOne({ _id: id, user: session.user.id }).select("status");
  if (!booking) return reply({}, 404);
  if (revoke) {
    await TripShare.deleteOne({ booking: id });
    return reply({ success: true });
  }
  if (!active.includes(booking.status)) return expired();
  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + 8 * 3600000);
  await TripShare.updateOne({ booking: id }, { $set: { digest: digest(token), expiresAt } }, { upsert: true });
  return reply({ token, expiresAt });
}

export const POST = (_: Request, context: Context) => manage(context, false);
export const DELETE = (_: Request, context: Context) => manage(context, true);

// The browser reads the secret from the URL fragment. Keep it out of access logs.
export async function GET(req: Request, context: Context) {
  const key = req.headers.get("x-trip-share") ?? "";
  if ((await context.params).id !== "live" || !/^[a-f0-9]{64}$/.test(key)) return expired();
  await connectDb();
  const link = await TripShare.findOne({ digest: digest(key), expiresAt: { $gt: new Date() } });
  if (!link) return expired();
  const ride = await Booking.findById(link.booking)
    .select("-_id pickupAddress dropAddress pickupLocation dropLocation status vehicleType sosTriggered driver vehicle completedAt")
    .populate("driver", "-_id name location lastLocationAt lastLocationUpdate")
    .populate("vehicle", "-_id type vehicleModel vehicleNumber");
  if (!ride) return expired();
  const finished = ride.status === "completed" && ride.completedAt &&
    Date.now() - new Date(ride.completedAt).getTime() < 900000;
  if (!active.includes(ride.status) && !finished) return expired();
  const { driver, ...details } = ride.toObject();
  const age = Date.now() - new Date(driver?.lastLocationAt ?? driver?.lastLocationUpdate).getTime();
  return reply({ success: true, booking: {
    ...details,
    driver: driver && {
      name: driver.name?.split(" ")[0],
      location: !finished && age >= 0 && age <= 20000 ? driver.location : undefined,
    },
  } });
}
