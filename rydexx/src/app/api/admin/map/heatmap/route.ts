import { auth } from "@/lib/auth";
import dbConnect from "@/lib/db";
import SearchLog from "@/models/searchLog.model";

export async function GET() {
  if ((await auth())?.user?.role !== "admin") return Response.json({}, { status: 401 });
  await dbConnect();
  // Return weighted cells instead of every rider's exact search location.
  const data = await SearchLog.aggregate([
    { $match: { createdAt: { $gte: new Date(Date.now() - 86400000) } } },
    { $group: {
      _id: {
        lng: { $round: [{ $arrayElemAt: ["$location.coordinates", 0] }, 3] },
        lat: { $round: [{ $arrayElemAt: ["$location.coordinates", 1] }, 3] },
      },
      weight: { $sum: 1 },
    } },
    { $sort: { weight: -1, "_id.lng": 1, "_id.lat": 1 } },
    { $limit: 3000 },
    { $project: { _id: 0, weight: 1, location: { coordinates: ["$_id.lng", "$_id.lat"] } } },
  ]);
  return Response.json({ success: true, data }, { headers: { "Cache-Control": "private, no-store" } });
}
