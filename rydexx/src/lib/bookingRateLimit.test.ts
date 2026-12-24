// @vitest-environment node
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import { expect, it } from "vitest";
import { bookingRetryAfter } from "./bookingRateLimit";

it("limits concurrent requests independently and renews expired windows before TTL cleanup", async () => {
  const db = await MongoMemoryServer.create();
  try {
    await mongoose.connect(db.getUri());
    const results = await Promise.all(Array.from({length: 7}, () => bookingRetryAfter("quote","a")));
    expect(results.filter(seconds => seconds === 0)).toHaveLength(5);
    expect(await bookingRetryAfter("nearby","a")).toBe(0);
    expect(await bookingRetryAfter("quote","b")).toBe(0);
    await mongoose.models.BookingRequestCounter.updateOne({_id:"quote:a"}, {expiresAt:new Date(0)});
    expect(await bookingRetryAfter("quote","a")).toBe(0);
  } finally {await mongoose.disconnect(); await db.stop();}
});
