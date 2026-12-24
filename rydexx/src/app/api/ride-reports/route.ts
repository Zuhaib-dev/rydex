import { auth } from "@/lib/auth";
import connectDb from "@/lib/db";
import Booking from "@/models/booking.model";
import Report from "@/models/rideReport.model";
import User from "@/models/user.model";

const fail = (error: string, status = 400) => Response.json({ error }, { status });
const validId = (id: unknown) => typeof id === "string" && /^[a-f0-9]{24}$/i.test(id);

async function admin() {
  const user = (await auth())?.user;
  if (!user?.id || user.role !== "admin") return;
  await connectDb();
  if (await User.exists({ _id: user.id, role: "admin" })) return user.id;
}

export async function POST(req: Request) {
  const user = (await auth())?.user;
  if (!user?.id) return fail("Sign in first", 401);
  const data = await req.json().catch(() => null);
  if (!validId(data?.booking) || !["safety", "fare", "cancellation"].includes(data.category)
    || typeof data.details !== "string" || !data.details.trim() || data.details.length > 1200) {
    return fail("Choose a category and describe the issue in up to 1200 characters.");
  }
  await connectDb();
  const { booking, category } = data;
  if (!await Booking.exists({ _id: booking, $or: [{ user: user.id }, { driver: user.id }] })) {
    return fail("Ride unavailable", 404);
  }
  try {
    await Report.create({ booking, category, reporter: user.id, details: data.details.trim() });
    return Response.json({ success: true }, { status: 201 });
  } catch (error) {
    if ((error as { code?: number }).code === 11000) return fail("A report in this category is already open.", 409);
    throw error;
  }
}

export async function GET() {
  if (!await admin()) return fail("Access denied", 403);
  const [alerts, reports] = await Promise.all([
    Booking.find({ sosTriggered: true }).select("status user driver sosTriggeredAt").sort({ sosTriggeredAt: 1 }).limit(100).lean(),
    Report.find({ resolvedAt: null }).sort({ createdAt: 1 }).limit(100).lean(),
  ]);
  return Response.json({ alerts, reports }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function PATCH(req: Request) {
  const reviewedBy = await admin();
  if (!reviewedBy) return fail("Access denied", 403);
  const data = await req.json().catch(() => null);
  if (!validId(data?.id) || typeof data.resolution !== "string" || !data.resolution.trim() || data.resolution.length > 600) {
    return fail("Enter a resolution in up to 600 characters.");
  }
  const result = await Report.updateOne({ _id: data.id, resolvedAt: null },
    { $set: { reviewedBy, resolvedAt: new Date(), resolution: data.resolution.trim() } });
  if (!result.modifiedCount) return fail("Report already closed or unavailable", 409);
  return Response.json({ success: true });
}
