import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import dbConnect from "@/lib/db";
import User from "@/models/user.model";
import Notification from "@/models/notification.model";
import AuditLog from "@/models/auditLog.model";
import { emitToSocketServer } from "@/lib/socketServer";

export async function POST(req: Request) {
  try {
    const session = await auth();

    if (!session || session.user.role !== "admin") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { target, email, title, message, type = "ADMIN_BROADCAST" } = await req.json();

    if (!["specific", "users", "partners", "all"].includes(target) ||
        (target === "specific" && (typeof email !== "string" || !email.trim()))) {
      return NextResponse.json({ error: "Choose a valid audience" }, { status: 400 });
    }
    if (typeof title !== "string" || !title.trim() || typeof message !== "string" || !message.trim()) {
      return NextResponse.json(
        { error: "Title and message are required" },
        { status: 400 }
      );
    }

    await dbConnect();

    let recipients: { _id: unknown }[] = [];

    if (target === "specific") {
      if (!email) {
        return NextResponse.json({ error: "Email is required for specific target" }, { status: 400 });
      }
      const user = await User.findOne({ email });
      if (!user) {
        return NextResponse.json({ error: "User not found" }, { status: 404 });
      }
      recipients = [user];
    } else if (target === "partners") {
      recipients = await User.find({ role: "partner" });
    } else if (target === "users") {
      recipients = await User.find({ role: "user" });
    } else {
      // all
      recipients = await User.find({ role: { $in: ["user", "partner"] } });
    }

    if (recipients.length === 0) {
      return NextResponse.json({ error: "No recipients found" }, { status: 404 });
    }

    const notifications = recipients.map((r) => ({
      recipientId: r._id,
      senderId: session.user.id,
      title,
      message,
      type,
      isRead: false,
    }));

    const insertedNotifications = await Notification.insertMany(notifications);

    // Emit socket event to each recipient and wait for the delivery handoff.
    // The socketServer /emit endpoint automatically fires FCM for "new-notification" events.
    await Promise.allSettled(
      insertedNotifications.map((n) => emitToSocketServer({
        userId: String(n.recipientId),
        event: "new-notification",
        data: {
          _id: n._id.toString(),
          title: n.title,
          message: n.message,
          type: n.type,
          createdAt: n.createdAt.toISOString(),
          // Deep-link: tapping the push opens the notifications page
          url: "/notifications",
        },
      })),
    );

    // Create Audit Log
    await AuditLog.create({
      action: "NOTIFICATION.BROADCAST",
      actor: session.user.email || session.user.id,
      target: target,
      details: title,
      severity: "info",
      metadata: {
        recipients: recipients.length,
        emailTarget: email || null
      }
    });

    return NextResponse.json({
      success: true,
      message: `Notification sent to ${recipients.length} user(s)`,
    });
  } catch (error) {
    console.error("Error sending notification:", error);
    return NextResponse.json(
      { error: "Failed to send notification" },
      { status: 500 }
    );
  }
}
