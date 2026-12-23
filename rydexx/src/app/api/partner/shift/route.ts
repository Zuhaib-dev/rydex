import { auth } from "@/lib/auth";
import connectDb from "@/lib/db";
import User from "@/models/user.model";
import Vehicle from "@/models/vehicle.model";
import Booking from "@/models/booking.model";
import { shiftStart } from "@/lib/driverShift";

export async function GET() {
  const session = await auth();
  if (!session?.user?.id || session.user.role !== "partner") {
    return Response.json({message: "Partner access required"}, {status: 403});
  }
  await connectDb();
  const driver = session.user.id;
  const account = await User.findById(driver).select("activeVehicleId partnerStatus isPartnerBlocked").lean();
  if (!account || account.isPartnerBlocked) return Response.json({}, {status: 403});

  const [vehicle, totals] = await Promise.all([
    account.activeVehicleId ? Vehicle.findOne({
      _id: account.activeVehicleId, owner: driver, isActive: true, status: "approved",
    }).select("vehicleModel vehicleNumber type -_id").lean() : null,
    Booking.aggregate<{trips:number; cash:number; earned:number}>([
      {$match: {
        driver: account._id, status: "completed", completedAt: {$gte: shiftStart(Date.now())},
        paymentStatus: {$in: ["cash", "paid", "pass"]},
      }},
      {$group: {
        _id: null, trips: {$sum: 1}, earned: {$sum: "$partnerAmount"},
        cash: {$sum: {$cond: [{$eq: ["$paymentStatus", "cash"]}, "$fare", 0]}},
      }},
    ]),
  ]);
  const {earned, cash, trips} = totals[0] ?? {earned:0, cash:0, trips:0};
  return Response.json({
    approved: account.partnerStatus === "approved", vehicle,
    earned: Number(earned.toFixed(2)), cash: Number(cash.toFixed(2)), trips,
  }, {headers: {"Cache-Control": "private, no-store"}});
}
