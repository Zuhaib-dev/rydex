import mongoose from "mongoose";
import Booking from "@/models/booking.model";
import Pass from "@/models/pass.model";
import { applyCommissionSplit } from "./commissionSplit";
import { checkBookingGeoFence } from "./geoFence";
import { debitWallet } from "./wallet";
import { emitBookingUpdated } from "./bookingEvents";
import { auth } from "./auth";
import connectDb from "./db";

export function pendingRide(id: string, user: string) {
  return { _id: id, user, status: "awaiting_payment", paymentStatus: "pending", paymentDeadline: { $gt: new Date() } };
}

export async function canPayOnline(ride: {
  pickupLocation: { coordinates: number[] }; dropLocation: { coordinates: number[] };
}) {
  const [lng, lat] = ride.pickupLocation.coordinates;
  const [endLng, endLat] = ride.dropLocation.coordinates;
  const zone = await checkBookingGeoFence(lat, lng, endLat, endLng);
  return zone.allowed && !zone.cashOnly;
}

const reject = (message: string, status = 409) => Response.json({ success: false, message }, { status });

export async function confirmRide(id: string, method: unknown) {
  const user = (await auth())?.user?.id;
  if (!user) return reject("Unauthorized", 401);
  if (!mongoose.isObjectIdOrHexString(id) || !["cash", "pass", "wallet"].includes(String(method)) || typeof method !== "string") {
    return reject("Invalid payment request", 400);
  }
  await connectDb();
  const ride = await Booking.findOne(pendingRide(id, user)).lean();
  if (!ride) {
    const settled = await Booking.exists({ _id: id, user, paymentMethod: method, status: "confirmed" });
    return settled ? Response.json({ success: true }) : reject("Ride unavailable or payment expired");
  }
  if (method !== "cash" && !(await canPayOnline(ride))) return reject("Cash payment required");
  if (method === "pass" && !(await Pass.exists({ userId: user, balance: { $gt: 0 }, isActive: true, expiresAt: { $gt: new Date() } }))) {
    return reject("No eligible pass available");
  }
  const confirm = (session?: mongoose.ClientSession) => Booking.findOneAndUpdate(
    { ...pendingRide(id, user), fare: ride.fare },
    { $set: {
      ...applyCommissionSplit(ride.fare), status: "confirmed", paymentMethod: method,
      paymentStatus: method === "wallet" ? "paid" : method,
    }, $unset: { paymentDeadline: 1 } },
    { returnDocument: "after", session },
  );
  try {
    const booking = method === "wallet" ? await mongoose.connection.transaction(async session => {
      const updated = await confirm(session);
      if (updated && updated.fare > 0) {
        await debitWallet(user, updated.fare, "Payment for ride #" + id.slice(-6).toUpperCase(), id, session);
      }
      return updated;
    }) : await confirm();
    if (!booking) return reject("Payment already processed or expired");
    booking.$session(null);
    await emitBookingUpdated(booking);
    return Response.json({ success: true });
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("Insufficient balance")) return reject("Insufficient wallet balance", 400);
    throw err;
  }
}
