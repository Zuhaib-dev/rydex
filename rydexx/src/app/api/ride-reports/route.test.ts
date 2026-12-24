// @vitest-environment node
import { it, expect, vi } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose, { Types } from "mongoose";
import Booking from "@/models/booking.model";
import User from "@/models/user.model";
import Report from "@/models/rideReport.model";
import { GET, POST, PATCH } from "./route";
import { POST as sos } from "@/app/api/booking/[id]/sos/route";
import { POST as resolve } from "@/app/api/admin/bookings/[id]/resolve-sos/route";
import { rideCheckIn } from "@/lib/rideCheckIn";

const rider = new Types.ObjectId(), driver = new Types.ObjectId(), admin = new Types.ObjectId();
const user = { id: String(admin), role: "user", email: "a@example.test" };
vi.mock("@/lib/auth", () => ({ auth: () => ({ user }) }));
vi.mock("@/lib/db", () => ({ default: vi.fn() }));
vi.mock("@/lib/bookingEvents", () => ({ emitBookingSync: vi.fn() }));
vi.mock("@/lib/auditLogger", () => ({ logAdminAction: vi.fn() }));
vi.mock("next/server", async importOriginal => ({ ...await importOriginal<typeof import("next/server")>(), after: vi.fn() }));

it("requires continuous evidence for stop and deviation prompts", () => {
  let state = rideCheckIn(undefined, [34,74], false, 0);
  for (let t = 10000; t <= 300000; t += 10000) {
    state = rideCheckIn(state.sample, [34,74], false, t);
    expect(Boolean(state.reason)).toBe(t === 300000);
  }
  expect(rideCheckIn(state.sample, [34.01,74], false, 310000).reason).toBe("");
  expect(rideCheckIn(state.sample, [34,74], false, 330000).reason).toBe("");
  for (let t = 310000; t <= 370000; t += 10000) {
    state = rideCheckIn(state.sample, [34.01,74], true, t);
    expect(Boolean(state.reason)).toBe(t === 370000);
  }
});

it("keeps alerts until admin resolution, scopes reports and guards concurrent actions", async () => {
  const db = await MongoMemoryServer.create();
  try {
    await mongoose.connect(db.getUri());
    await Report.init();
    await User.collection.insertOne({ _id: admin, role: "admin", email: user.email });
    const { insertedId } = await Booking.collection.insertOne({ user: rider, driver, status: "started" });
    const id = String(insertedId);
    const ctx = { params: Promise.resolve({ id }) };
    const req = (body: object = {}) => new Request("http://localhost", { method: "POST", body: JSON.stringify(body) });
    const report = () => POST(req({ booking: id, category: "fare", details: "Check amount" }));
    const alert = () => sos(req(), ctx);
    expect((await alert()).status).toBe(409);
    expect((await report()).status).toBe(404);
    user.id = String(driver);
    expect((await alert()).ok).toBe(true);
    const at = (await Booking.findById(id))!.sosTriggeredAt!;
    user.id = String(rider);
    expect((await alert()).ok).toBe(true);
    expect((await Booking.findById(id))!.sosTriggeredAt).toEqual(at);
    await Booking.updateOne({ _id: id }, { status: "completed" });
    expect((await alert()).status).toBe(409);
    expect((await Promise.all([report(), report()])).map(r => r.status).sort()).toEqual([201,409]);
    expect((await GET()).status).toBe(403);
    expect((await resolve(req({ at }), ctx)).status).toBe(401);
    expect((await PATCH(req())).status).toBe(403);
    user.role = "admin";
    expect((await GET()).status).toBe(403);
    user.id = String(admin);
    const queue = await (await GET()).json();
    expect(queue.alerts).toHaveLength(1);
    expect(queue.reports).toHaveLength(1);
    expect((await resolve(req({ at: new Date(0) }), ctx)).status).toBe(409);
    expect((await resolve(req({ at }), ctx)).ok).toBe(true);
    const close = () => PATCH(req({ id: queue.reports[0]._id, resolution: "Reviewed" }));
    expect((await close()).ok).toBe(true);
    expect((await close()).status).toBe(409);
    expect(await (await GET()).json()).toEqual({ alerts: [], reports: [] });
  } finally {
    await mongoose.disconnect();
    await db.stop();
  }
});
