import { bookingView } from "./bookingPrivacy";
import connectDb from "./db";
import "@/models/user.model";
import "@/models/vehicle.model";
import Booking from "@/models/booking.model";
import { notifyAdminDashboard } from "./adminEvents";
import {
  createBookingEventId,
  serializeBookingForClient,
  type BookingClientPayload,
} from "./bookingRealtime";
import { emitToSocketServer } from "./socketServer";

type BookingDoc = {
  _id?: unknown;
  user?: unknown;
  driver?: unknown;
  vehicle?: unknown;
  populate?: (path: string | string[]) => Promise<unknown>;
  populated?: (path: string) => boolean;
};

type BookingEventTarget = {
  user?: unknown;
  driver?: unknown;
  _id?: unknown;
};

const toId = (value: unknown) => {
  if (!value) return null;
  if (typeof value === "string") return value;
  if (typeof value === "object" && "_id" in value && value._id) {
    return String(value._id);
  }
  return String(value);
};

async function ensurePopulated(booking: BookingDoc) {
  const hasUser = typeof booking.populated === "function"
    ? !!booking.populated("user")
    : !!(booking.user && typeof booking.user === "object" && "_id" in booking.user);

  const hasDriver = booking.driver
    ? (typeof booking.populated === "function"
        ? !!booking.populated("driver")
        : !!(typeof booking.driver === "object" && "_id" in booking.driver))
    : true;

  const hasVehicle = booking.vehicle
    ? (typeof booking.populated === "function"
        ? !!booking.populated("vehicle")
        : !!(typeof booking.vehicle === "object" && "_id" in booking.vehicle))
    : true;

  if (hasUser && hasDriver && hasVehicle) {
    return booking;
  }

  if (typeof booking.populate === "function") {
    await (booking.populate as (path: string | string[]) => Promise<unknown>)([
      "user",
      "driver",
      "vehicle",
    ]);
    return booking;
  }

  const bookingId = toId(booking._id);
  if (bookingId) {
    const fresh = await Booking.findById(bookingId).populate([
      "user",
      "driver",
      "vehicle",
    ]);
    if (fresh) return fresh;
  }

  return booking;
}

async function dispatchBookingEvent(
  booking: BookingEventTarget,
  event: "booking-updated" | "booking-sync",
  patch: Partial<BookingClientPayload> = {},
) {
  const bookingId = String(booking._id ?? patch.bookingId);
  const base = serializeBookingForClient(booking as Record<string, unknown>);
  const data: BookingClientPayload = {
    ...base,
    ...patch,
    bookingId,
    eventId: patch.eventId ?? createBookingEventId(),
    at: patch.at ?? Date.now(),
  };

  const userId = toId(booking.user);
  const driverId = toId(booking.driver);

  await Promise.all([
    userId
      ? emitToSocketServer({
          userId,
          event,
          data: bookingView(data, true),
          bookingId,
        })
      : Promise.resolve(),
    driverId && driverId !== userId
      ? emitToSocketServer({
          userId: driverId,
          event,
          data: bookingView(data, false),
          bookingId,
        })
      : Promise.resolve(),
  ]);

  const status = data.status ? String(data.status) : undefined;
  // REFACTOR-002 FIX: Add explicit parentheses to fix operator precedence.
  // Without them: `status || data.sosTriggered ? "all" : "map"` is parsed as
  // `status || (data.sosTriggered ? "all" : "map")` — always "map" when status is set.
  const scope = (status || data.sosTriggered) ? "all" : "map";

  await notifyAdminDashboard({
    scope,
    reason: data.sosTriggered ? "sos" : event,
  });

  return data;
}

/** Deliver role-specific snapshots through authenticated personal rooms. */
export async function emitBookingUpdated(
  bookingInput: BookingDoc,
  patch: Partial<BookingClientPayload> = {},
) {
  await connectDb();
  const booking = await ensurePopulated(bookingInput);
  return dispatchBookingEvent(booking, "booking-updated", patch);
}

/** Alias for full sync (same transport, explicit intent). */
export async function emitBookingSync(
  bookingInput: BookingDoc | string,
  patch: Partial<BookingClientPayload> = {},
) {
  await connectDb();
  const booking =
    typeof bookingInput === "string"
      ? await Booking.findById(bookingInput)
      : bookingInput;
  if (!booking) return null;
  const populated = await ensurePopulated(booking);
  return dispatchBookingEvent(populated, "booking-sync", patch);
}
