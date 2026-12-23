import { redisPub } from "./redis.js";
import User from "../../models/user.models.js";
import Booking from "../../models/booking.models.js";

export const trackingStatuses = ["confirmed", "arriving", "arrived", "started"];
export type Fix = {
  latitude: number; longitude: number; at: number; accuracy?: number;
  speedKmh?: number; heading?: number | null;
};
type Input = Omit<Fix, "at"> & { at?: number };
type Stored = Fix & { sequence: number; bookingId?: string; persistedAt: number };

export function validateFix(input: Input, now: number): Fix | null {
  const { latitude, longitude, accuracy, speedKmh, heading, at = now } = input;
  if (!Number.isFinite(latitude) || Math.abs(latitude) > 85.05112878 ||
      !Number.isFinite(longitude) || Math.abs(longitude) > 180 ||
      !Number.isSafeInteger(at) || at > now + 5000 || now - at > 20000 ||
      (accuracy !== undefined && (!Number.isFinite(accuracy) || accuracy < 0 || accuracy > 150))) return null;
  return {
    latitude, longitude, accuracy, at,
    speedKmh: Number.isFinite(speedKmh) ? Math.max(0, Math.min(160, speedKmh!)) : undefined,
    heading: typeof heading === "number" && Number.isFinite(heading) ? (heading % 360 + 360) % 360 : null,
  };
}

export function follows(previous: Fix, next: Fix) {
  const elapsed = (next.at - previous.at) / 1000;
  if (elapsed <= 0) return false;
  if (elapsed > 20) return true;
  const dx = ((next.longitude - previous.longitude + 540) % 360 - 180) * Math.cos(next.latitude * Math.PI / 180);
  const distance = 111320 * Math.hypot(dx, next.latitude - previous.latitude);
  return distance <= 60 * elapsed + (next.accuracy ?? 15) + (previous.accuracy ?? 15);
}

const key = (driver: string) => "tracking:driver:" + driver;
export async function lastRideFix(driver: string, bookingId: string) {
  const raw = await redisPub.get(key(driver));
  if (!raw) return null;
  const { persistedAt, ...fix } = JSON.parse(raw) as Stored;
  return fix.bookingId === bookingId && Date.now() - fix.at < 20000 ? fix : null;
}

// Compare and replace the last fix and spatial index together across workers.
// No GPS history is kept in Redis; presence has its own independent TTL.
const publish = `
if (redis.call("GET", KEYS[1]) or "") ~= ARGV[1] then return 0 end
redis.call("GEOADD", KEYS[2], ARGV[3], ARGV[4], ARGV[5])
redis.call("SET", KEYS[1], ARGV[2], "EX", 45)
return 1`;

export async function recordFix(driver: string, input: Input, expectedBooking?: string) {
  const now = Date.now();
  const fix = validateFix(input, now);
  if (!fix) return;
  const bucket = "rate:tracking:" + driver + ":" + Math.floor(now / 5000);
  const rate = await redisPub.multi().incr(bucket).expire(bucket, 6).exec();
  if (!rate || rate[0][0] || Number(rate[0][1]) > 10) return;
  const account = { _id: driver, role: "partner", partnerStatus: "approved", isPartnerBlocked: { $ne: true } };
  const [partner, ride] = await Promise.all([
    User.findOne(account).select("isPartnerAvailable isOnline lastLocationAt").lean(),
    Booking.findOne({ driver, status: { $in: trackingStatuses } }).select("user status").lean(),
  ]);
  if (!partner || (!ride && (!partner.isOnline || !partner.isPartnerAvailable))) return;
  const bookingId = ride ? String(ride._id) : undefined;
  if (expectedBooking && bookingId !== expectedBooking) return;
  for (let attempt = 0; attempt < 3; attempt++) {
    const raw = await redisPub.get(key(driver));
    const previous: Stored | null = raw ? JSON.parse(raw) : null;
    if (previous ? !follows(previous, fix) : fix.at <= (partner.lastLocationAt?.getTime() ?? 0)) return;
    const persist = !previous || previous.bookingId !== bookingId || now - previous.persistedAt >= 10000;
    const sequence = Math.max(now, (previous?.sequence ?? 0) + 1);
    const stored: Stored = { ...fix, sequence, bookingId, persistedAt: persist ? now : previous.persistedAt };
    if (!await redisPub.eval(publish, 2, key(driver), "driver:locations:active",
      raw ?? "", JSON.stringify(stored), fix.longitude, fix.latitude, driver)) continue;
    if (persist) {
      const time = new Date(fix.at);
      await User.updateOne({ ...account, $or: [{ lastLocationAt: null }, { lastLocationAt: { $lt: time } }] }, {
        location: { type: "Point", coordinates: [fix.longitude, fix.latitude] },
        lastLocationAt: time, lastLocationUpdate: new Date(now),
      });
    }
    return { fix: { ...fix, sequence }, ride, previous };
  }
}
