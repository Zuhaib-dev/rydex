// @vitest-environment node
import { expect, it, vi } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose, { Types } from "mongoose";
import User from "@/models/user.model";
import Booking from "@/models/booking.model";
import { GET } from "./route";

const driver = new Types.ObjectId();
const user = { id: String(driver), role: "partner" };
vi.mock("@/lib/auth", () => ({ auth: () => ({ user }) }));
vi.mock("@/lib/db", () => ({ default: vi.fn() }));

it("uses IST boundaries, recorded splits and only this approved driver's completed rides", async () => {
  const db = await MongoMemoryServer.create();
  try {
    await mongoose.connect(db.getUri());
    await User.collection.insertOne({ _id: driver, role: "partner", partnerStatus: "approved" });
    const start = Date.parse("2025-04-01T00:00:00+05:30");
    const trip = { driver, status: "completed", paymentStatus: "cash", completedAt: new Date(start),
      fare: 100, adminCommission: 10, partnerAmount: 90 };
    await Booking.collection.insertMany([trip, { ...trip, completedAt: new Date(start - 1) },
      { ...trip, driver: new Types.ObjectId() }, { ...trip, status: "cancelled" },
      { ...trip, paymentStatus: "pass" }, { ...trip, partnerAmount: 120 }]);
    vi.spyOn(Date, "now").mockReturnValue(start + 6.5 * 86400000);
    const get = (days = 7) => GET(new Request("http://localhost?days=" + days));
    const result = await (await get()).json();
    expect(result.totals).toMatchObject({ trips: 3, earned: 18000, cash: 10000, net: 8000, exceptions: 1 });
    expect(result.daily).toHaveLength(7);
    expect(result.daily[0].date).toBe("2025-04-01");
    expect(result.daily[6].earned).toBe(0);
    expect((await get(31)).status).toBe(400);
    await User.updateOne({ _id: driver }, { isPartnerBlocked: true });
    expect((await get()).status).toBe(403);
  } finally {
    vi.restoreAllMocks();
    await mongoose.disconnect();
    await db.stop();
  }
});
