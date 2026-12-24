import { NextRequest, NextResponse } from "next/server";
import connectDb from "@/lib/db";
import { findPartnerWithRadiusExpansion } from "@/lib/matching/findPartner";
import { vehicleAreas } from "@/lib/matching/preview";
import {
  MATCH_RADIUS_TIERS_METERS,
  radiusKm,
} from "@/lib/matching/config";
import Vehicle from "@/models/vehicle.model";

import type { LngLat } from "@/lib/matching/geo";
import { auth } from "@/lib/auth";
import { bookingRetryAfter } from "@/lib/bookingRateLimit";
import { nearbyVehiclesSchema } from "@/lib/validations/vehicle";

export async function POST(req: NextRequest) {
  let stage = "session";
  const started = Date.now();
  try {
    const session = await auth();
    if (!session?.user?.id) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    stage = "database";
    await connectDb();
    stage = "limit";
    const retry = await bookingRetryAfter("nearby", session.user.id);
    if (retry) {
      return NextResponse.json({ message: "Too many searches" }, {
        status: 429, headers: { "Retry-After": String(retry) },
      });
    }

    const body = await req.json().catch(() => null);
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

    const points: LngLat[] = [];
    stage = "search";
    const result = await findPartnerWithRadiusExpansion({
      pickupCoordinates, vehicleType: resolvedType, passengers: validation.data.passengers, skipLock: true,
      collectPreview: coords => points.push(coords),
    });
    if (!result) {
      return NextResponse.json({
        success: true, vehicles: [], nearbyCount: 0, areas: [],
        searchRadiusKm: radiusKm(MATCH_RADIUS_TIERS_METERS[MATCH_RADIUS_TIERS_METERS.length - 1]),
      });
    }
    const { match: nearest, radiusMeters } = result;

    stage = "vehicle";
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
      nearbyCount: vehicle ? points.length : 0,
      areas: vehicle ? vehicleAreas(points) : [],
      searchRadiusKm: radiusKm(radiusMeters),

    });
  } catch (error) {
    console.error("Nearby vehicles error", {
      stage, elapsedMs: Date.now() - started,
      name: error instanceof Error ? error.name : "Unknown",
      code: error instanceof Error && "code" in error && typeof error.code === "number" ? error.code : undefined,
    });
    return NextResponse.json({ success: false }, { status: 500 });
  }
}
