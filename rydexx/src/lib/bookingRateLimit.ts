import mongoose, { Schema } from "mongoose";

const schema = new Schema({
  _id: String,
  count: Number,
  expiresAt: { type: Date, expires: 0 },
}, { versionKey: false });
const Counter = mongoose.models.BookingRequestCounter ||
  mongoose.model("BookingRequestCounter", schema);

// Both routes already require MongoDB. Keep a single atomic window per user
// and operation, independent of Redis connectivity and TTL cleanup timing.
export async function bookingRetryAfter(operation: "nearby" | "quote", user: string) {
  const limit = operation === "nearby" ? 120 : 5;
  const active = { $gt: ["$expiresAt", "$$NOW"] };
  const counter = await Counter.findOneAndUpdate(
    { _id: operation + ":" + user },
    [{ $set: {
      count: { $cond: [active, { $add: ["$count", 1] }, 1] },
      expiresAt: { $cond: [active, "$expiresAt", { $add: ["$$NOW", 60000] }] },
    } }],
    { updatePipeline: true, upsert: true, returnDocument: "after", maxTimeMS: 2000 },
  );
  return counter.count > limit
    ? Math.max(1, Math.ceil((counter.expiresAt.getTime() - Date.now()) / 1000))
    : 0;
}
