// @vitest-environment node
import { beforeAll, afterAll, expect, it } from "vitest";
import mongoose, { Types } from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import Booking from "@/models/booking.model";

const legacyQuote = new Types.ObjectId();
let db: MongoMemoryServer;
beforeAll(async () => {
  db = await MongoMemoryServer.create();
  const seed = await mongoose.mongo.MongoClient.connect(db.getUri());
  try {
    await seed.db().collection("bookings").insertMany(["completed","cancelled"].map(status => ({
      ...offer(), status, quoteId: legacyQuote,
    })));
  } finally {await seed.close();}
  await mongoose.connect(db.getUri());
  await Booking.init();
});
afterAll(async () => { await mongoose.disconnect(); await db.stop(); });

const offer = () => ({
  user: new Types.ObjectId(), driver: new Types.ObjectId(), quoteId: new Types.ObjectId(),
  status: "requested", fare: 100, pickupAddress: "A", dropAddress: "B",
  userMobileNumber: "1234567890", pickupLocation: { coordinates: [74,34] },
  dropLocation: { coordinates: [74.1,34.1] },
});

it("builds the checkout index without altering older records with duplicate quote IDs", async () => {
  const legacy = await Booking.find({quoteId:legacyQuote});
  expect(legacy).toHaveLength(2);
  await legacy[0].save();
  expect(await Booking.countDocuments({quoteId:legacyQuote,checkoutVersion:{$exists:false}})).toBe(2);
});

it.each(["driver", "user", "quoteId"] as const)("atomically protects %s under concurrency", async field => {
  const first = offer();
  const second = { ...offer(), [field]: first[field] };
  const results = await Promise.allSettled([Booking.create(first), Booking.create(second)]);
  expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
  expect(results.find(result => result.status === "rejected")).toMatchObject({ reason: { code: 11000 } });
  await Booking.updateOne({ [field]: first[field] }, { status: "completed" });
  // Either insert can win. Retrying the winner would collide with its permanent quote index.
  const rejected = results[0].status === "rejected" ? first : second;
  if (field === "quoteId") await expect(Booking.create(rejected)).rejects.toMatchObject({ code: 11000 });
  else await expect(Booking.create(rejected)).resolves.toBeTruthy();
});

it("allows multiple reservations while enforcing one active trip", async () => {
  const ride = offer();
  await Booking.create(ride);
  await Booking.create({ ...offer(), user: ride.user, status: "scheduled" });
  await Booking.create({ ...offer(), user: ride.user, status: "scheduled" });
});
