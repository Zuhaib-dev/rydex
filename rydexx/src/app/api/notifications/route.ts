import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import dbConnect from "@/lib/db";
import Notification from "@/models/notification.model";

export async function GET(req: Request) {
  try {
    const session = await auth();

    if (!session || !session.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    await dbConnect();

    const page = Number(new URL(req.url).searchParams.get("page") ?? 1);
    if (!Number.isInteger(page) || page < 1 || page > 100000) return NextResponse.json({}, { status: 400 });
    const notifications = await Notification.find({ recipientId: session.user.id })
      .select("title message type createdAt isRead")
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * 20)
      .limit(21)
      .lean();

    const unreadCount = await Notification.countDocuments({
      recipientId: session.user.id,
      isRead: false,
    });

    return NextResponse.json({
      notifications: notifications.slice(0, 20),
      hasMore: notifications.length > 20,
      unreadCount,
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Error fetching notifications:", error);
    return NextResponse.json(
      { error: "Failed to fetch notifications" },
      { status: 500 }
    );
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await auth();

    if (!session || !session.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const notificationId = (await req.json().catch(() => null))?.notificationId;
    if (typeof notificationId !== "string" || (notificationId !== "all" && !/^[a-f0-9]{24}$/i.test(notificationId))) {
      return NextResponse.json({}, { status: 400 });
    }

    await dbConnect();

    if (notificationId === "all") {
      await Notification.updateMany(
        { recipientId: session.user.id, isRead: false },
        { $set: { isRead: true } }
      );
    } else {
      const result = await Notification.updateOne(
        { _id: notificationId, recipientId: session.user.id },
        { $set: { isRead: true } }
      );
      if (!result.matchedCount) return NextResponse.json({}, { status: 404 });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Error updating notification:", error);
    return NextResponse.json(
      { error: "Failed to update notification" },
      { status: 500 }
    );
  }
}
