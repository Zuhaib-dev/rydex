import { NextRequest, NextResponse } from "next/server";
import connectDb from "@/lib/db";
import {
  countEligiblePartners,
  findClosestEligiblePartner,
} from "@/lib/matching/findPartner";
import {
  MATCH_RADIUS_TIERS_METERS,
  radiusKm,
} from "@/lib/matching/config";
import Vehicle from "@/models/vehicle.model";

import type { LngLat } from "@/lib/matching/geo";
import { auth } from "@/lib/auth";
import { isRateLimited } from "@/lib/rateLimit";
import { nearbyVehiclesSchema } from "@/lib/validations/vehicle";

export async function POST(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.id) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    if (await isRateLimited(`nearby:${session.user.id}`, 120, 60)) {
      return NextResponse.json({ message: "Too many searches" }, { status: 429 });
    }
    await connectDb();

    const body = await req.json();
    const validation = nearbyVehiclesSchema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json(
        { message: "Valid coordinates required", errors: validation.error.format() },
        { status: 400 },
      );
    }

    const { latitude, longitude, vehicleType } = validation.data;

    const pickupCoordinates: LngLat = [longitude, latitude];
    const resolvedType = vehicleType || "car";

    let radiusMeters: number = MATCH_RADIUS_TIERS_METERS[0];
    let nearbyCount = 0;

    for (const tier of MATCH_RADIUS_TIERS_METERS) {
      nearbyCount = await countEligiblePartners(
        pickupCoordinates,
        resolvedType,
        tier,
      );
      if (nearbyCount > 0) {
        radiusMeters = tier;
        break;
      }
    }

    if (!nearbyCount) {
      return NextResponse.json({
        success: true,
        vehicles: [],
        nearbyCount: 0,
        searchRadiusKm: radiusKm(MATCH_RADIUS_TIERS_METERS[MATCH_RADIUS_TIERS_METERS.length - 1]),
      });
    }

    const nearest = await findClosestEligiblePartner({
      pickupCoordinates,
      vehicleType: resolvedType,
      excludePartnerIds: [],
      radiusMeters,
      skipLock: true,
    });

    if (!nearest) {
      return NextResponse.json({
        success: true,
        vehicles: [],
        nearbyCount: 0,
        searchRadiusKm: radiusKm(radiusMeters),
      });
    }

    const vehicle = await Vehicle.findOne({
      _id: nearest.vehicleId, owner: nearest.partnerId, status: "approved",
      isActive: true, type: resolvedType,
    }).select("type baseFare perKmRate waitingCharge").lean();
    const distanceMeters = Math.ceil(nearest.roadDistanceMeters / 500) * 500;
    const enriched = vehicle ? [{
      ...vehicle, vehicleModel: resolvedType, distanceMeters,
      distanceKm: distanceMeters / 1000, etaMinutes: nearest.etaMinutes,
    }] : [];

    return NextResponse.json({
      success: true,
      vehicles: enriched,
      nearbyCount,
      searchRadiusKm: radiusKm(radiusMeters),

    });
  } catch (error) {
    console.error("Nearby vehicles error:", error);
    return NextResponse.json({ success: false }, { status: 500 });
  }
}
