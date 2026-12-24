import { NextResponse } from "next/server";
export const dynamic = "force-dynamic";
import { auth } from "@/lib/auth";
import dbConnect from "@/lib/db";
import User from "@/models/user.model";
import Vehicle from "@/models/vehicle.model";
import Booking from "@/models/booking.model";
import SurgeZone from "@/models/surgeZone.model";
import { dispatchBlock } from "@/lib/towerStatus";
import { getRedisClient } from "@/lib/redis";

export async function GET() {
  try {
    const session = await auth();
    
    if (!session || session.user?.role !== "admin") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    await dbConnect();

    // 1. Fetch active rides (including all active ride statuses)
    const activeRides = await Booking.find({
      status: { $in: ["requested", "awaiting_payment", "confirmed", "arriving", "arrived", "started"] }
    }).select("pickupLocation dropLocation pickupAddress dropAddress fare paymentStatus passengers driverAssignedAt driver status user vehicleType sosTriggered sosTriggeredAt").lean();

    const activeDriverIds = activeRides
      .map(r => r.driver)
      .filter(id => id != null);

    // 2. Fetch all online drivers or drivers on active rides (partners) with location
    const drivers = await User.find({
      role: "partner",
      partnerStatus: "approved",
      location: { $exists: true },
      $or: [
        { isOnline: true },
        { _id: { $in: activeDriverIds } }
      ]
    }).select("name email location lastLocationAt isOnline isPartnerAvailable isPartnerBlocked _id activeVehicleId currentVehicleType").lean();

    // Fetch only active vehicles for these drivers to know their current vehicleType (car, bike, truck, etc.)
    const activeVehicleIds = drivers
      .map(d => d.activeVehicleId)
      .filter(id => id != null);

    const activeVehicles = await Vehicle.find({
      _id: { $in: activeVehicleIds },
      isActive: true,
      status: "approved"
    }).select("owner type seatingCapacity").lean();

    const vehicleMap = new Map();
    activeVehicles.forEach(v => {
      vehicleMap.set(v.owner.toString(), v.type);
    });

    // Fallback: If a driver doesn't have an activeVehicleId or the vehicle wasn't found/approved,
    // look up any approved vehicle of theirs.
    const remainingDriverIds = drivers
      .filter(d => !d.activeVehicleId || !vehicleMap.has(d._id.toString()))
      .map(d => d._id);

    if (remainingDriverIds.length > 0) {
      const fallbackVehicles = await Vehicle.find({
        owner: { $in: remainingDriverIds },
        isActive: true,
        status: "approved"
      }).select("owner type seatingCapacity").lean();

      fallbackVehicles.forEach(v => {
        const key = v.owner.toString();
        if (!vehicleMap.has(key)) {
          vehicleMap.set(key, v.type);
        }
      });
    }

    // The tower also shows unavailable drivers and can display a fallback
    // vehicle. Only the assigned, approved vehicle qualifies for matching.
    const assigned = new Map(activeVehicles.map(v => [String(v._id), v]));
    const occupied = new Map(activeRides.map(r => [String(r.driver), r.status]));
    const now = Date.now();
    const driversWithVehicleType = drivers.map(d => {
      const id = String(d._id);
      const vehicle = assigned.get(String(d.activeVehicleId));
      const status = occupied.get(id);
      const selectedVehicle = !!vehicle && String(vehicle.owner) === id;
      const blocked = dispatchBlock({ ...d, selectedVehicle }, now);
      const vehicleType = vehicleMap.get(id) || d.currentVehicleType || "car";
      const matchStatus = status ? "Assigned ride · " + status.replaceAll("_", " ") :
        blocked || "Eligible for nearby searches · " + vehicleType;
      return { ...d, selectedVehicle, seatingCapacity: selectedVehicle ? vehicle?.seatingCapacity : undefined,
        matchStatus, vehicleType };
    });

    // 3. Fetch active surge zones (with Redis cache fallback, 2-minute TTL)

    const cacheKey = "cache:surge_zones";
    let surgeZones = null;
    try {
      const cachedZones = await getRedisClient().get(cacheKey);
      if (cachedZones) {
        surgeZones = JSON.parse(cachedZones);
      }
    } catch {
      console.warn("Surge cache unavailable. Using database zones.");
    }

    if (!surgeZones) {
      surgeZones = await SurgeZone.find({ isActive: true }).lean();
      try {
        await getRedisClient().set(cacheKey, JSON.stringify(surgeZones), "EX", 120);
      } catch {
        console.warn("Surge cache update skipped.");
      }
    }

    return NextResponse.json({
      success: true,
      data: {
        drivers: driversWithVehicleType,
        activeRides,
        surgeZones,
        updatedAt: new Date().toISOString(),
      }
    }, { headers: { "Cache-Control": "private, no-store" } });

  } catch (error: unknown) {
    console.error("Live map data fetch error:", error);
    return NextResponse.json(
      { error: "Failed to fetch live map data" },
      { status: 500 }
    );
  }
}
