import Notification from "@/models/notification.model";
import { emitToSocketServer } from "./socketServer";

// Review handlers already have a database connection. Persist before delivery
// so a partner who was offline can still see the outcome.
export async function partnerNotification({ userId, data }: {
  userId: string;
  data: { title: string; message: string; type: string };
}) {
  const { title, message, type } = data;
  const saved = await Notification.create({ recipientId: userId, title, message, type });
  await emitToSocketServer({
    userId, event: "new-notification",
    data: { title, message, type, _id: String(saved._id), createdAt: saved.createdAt.toISOString(), url: "/notifications" },
  });
}
