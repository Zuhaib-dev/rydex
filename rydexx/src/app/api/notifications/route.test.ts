// @vitest-environment node
import { expect, it, vi } from "vitest";
import mongoose, { Types } from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import Notification from "@/models/notification.model";
import { GET, PATCH } from "./route";
import { emitToSocketServer } from "@/lib/socketServer";
import { partnerNotification } from "@/lib/partnerNotification";

const user = String(new Types.ObjectId());
const other = String(new Types.ObjectId());
vi.mock("@/lib/db", () => ({ default: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: () => ({ user: { id: user } }) }));
vi.mock("@/lib/socketServer", () => ({ emitToSocketServer: vi.fn() }));

it("stores review updates before sending and isolates pagination and read state", async () => {
  const db = await MongoMemoryServer.create();
  try {
    await mongoose.connect(db.getUri());
    const data = { title: "Test", message: "Saved", type: "KYC_APPROVED" };
    const external = await Notification.create({ ...data, recipientId: other });
    await Notification.insertMany(Array.from({ length: 20 }, () => ({ ...data, recipientId: user })));
    await partnerNotification({ userId: user, data });
    const saved = vi.mocked(emitToSocketServer).mock.calls[0][0].data as { _id: string; url: string };
    expect(saved.url).toBe("/notifications");
    expect(await Notification.exists({ _id: saved._id, recipientId: user })).toBeTruthy();
    const read = (page: number) => GET(new Request("http://localhost?page=" + page));
    const mark = (notificationId: unknown) => PATCH(new Request("http://localhost", {
      method: "PATCH", body: JSON.stringify({ notificationId }),
    }));
    expect((await read(0)).status).toBe(400);
    const first = await (await read(1)).json();
    expect(first.unreadCount).toBe(21);
    expect(first.notifications).toHaveLength(20);
    expect(first.hasMore).toBe(true);
    const second = await (await read(2)).json();
    expect(second.hasMore).toBe(false);
    expect(second.notifications).toHaveLength(1);
    expect(first.notifications).not.toContainEqual(second.notifications[0]);
    expect((await mark({})).status).toBe(400);
    expect((await mark(external._id)).status).toBe(404);
    expect((await mark(saved._id)).status).toBe(200);
    expect((await mark(saved._id)).status).toBe(200);
    expect((await (await read(1)).json()).unreadCount).toBe(20);
    expect((await mark("all")).status).toBe(200);
    expect((await (await read(1)).json()).unreadCount).toBe(0);
    expect((await Notification.findById(external._id))!.isRead).toBe(false);
  } finally {
    await mongoose.disconnect();
    await db.stop();
  }
});
