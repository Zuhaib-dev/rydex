import mongoose from "mongoose";
import User from "@/models/user.model";
import Vehicle from "@/models/vehicle.model";
import Booking, { activeRideStatuses } from "@/models/booking.model";
import { getRedisClient } from "@/lib/redis";
import {
  MATCH_LOCATION_MAX_AGE_MS,
  MATCH_RADIUS_TIERS_METERS,
  getRadiusTier,
} from "./config";
import {
  estimatePickupEtaMinutes,
  estimateRoadDistanceMeters,
  straightLineMeters,
  type LngLat,
} from "./geo";

// A Redis lock reduces contention. During an outage only dispatch if MongoDB
// can enforce a single active ride for this driver at the instant of the write.
async function requireDriverConstraint() {
  await Booking.init();
  const indexes = await Booking.collection.indexes();
  const safe = indexes.some(index => {
    const filter = index.partialFilterExpression;
    const statuses = filter?.status?.$in;
    return index.name === "one_active_driver" && index.unique &&
      index.key.driver === 1 && Object.keys(index.key).length === 1 &&
      filter?.driver?.$type === "objectId" && Object.keys(filter).length === 2 &&
      Array.isArray(statuses) && activeRideStatuses.every(status => statuses.includes(status));
  });
  if (!safe) throw new Error("Driver uniqueness constraint unavailable");
}

export type MatchedPartner = {
  partnerId: string;
  vehicleId: string;
  mobileNumber: string;
  name?: string;
  ratingAverage?: number;
  distanceMeters: number;
  roadDistanceMeters: number;
  etaMinutes: number;
  vehicleType: string;
};

type FindOptions = {
  pickupCoordinates: LngLat;
  vehicleType: string;
  excludePartnerIds?: string[];
  radiusMeters: number;
  /** When true, walks all radius tiers until a match or exhaustion */
  expandRadius?: boolean;
  /** When true, skips distributed locking (for read-only preview searches) */
  skipLock?: boolean;
  collectPreview?: (coords: LngLat) => void;
};

async function getBusyPartnerIds(candidateIds: mongoose.Types.ObjectId[]) {
  if (!candidateIds.length) return new Set<string>();

  // MongoDB is authoritative. A missing or expired Redis lock must never let
  // an already assigned partner get a second booking.
  const busy = await Booking.distinct("driver", {
    driver: { $in: candidateIds },
    status: { $in: activeRideStatuses },
  });

  return new Set(busy.map(id => String(id)));
}

async function fetchVehiclesForPartners(
  partnerIds: mongoose.Types.ObjectId[],
  activeVehicleIds: unknown[],
  vehicleType: string
) {
  // Do not authorize assignments using a cached approval or stale owner.
  return Vehicle.find({
    _id: { $in: activeVehicleIds }, owner: { $in: partnerIds },
    status: "approved", isActive: true, type: vehicleType,
  }).select("_id owner type").lean();
}

// Use the same persisted fixes as the tower. An empty or incomplete Redis
// geo index must not hide a driver from either preview or dispatch.
export async function findClosestEligiblePartner(
  options: FindOptions,
): Promise<MatchedPartner | null> {
  const {
    pickupCoordinates,
    vehicleType,
    excludePartnerIds = [],
    radiusMeters,
  } = options;

  const locationCutoff = new Date(Date.now() - MATCH_LOCATION_MAX_AGE_MS);
  const partners = await User.find({
    ...(excludePartnerIds.length ? { _id: { $nin: excludePartnerIds } } : {}),
    location: { $geoWithin: { $centerSphere: [pickupCoordinates, radiusMeters / 6371008.8] } },
    role: "partner",
    isOnline: true,
    isPartnerAvailable: { $ne: false },
    partnerStatus: "approved",
    isPartnerBlocked: { $ne: true },
    lastLocationAt: { $gte: locationCutoff },
  })
    .select("_id mobileNumber name location ratingAverage ratingCount updatedAt isPremiumPartner activeVehicleId")
    .lean();

  if (!partners.length) return null;

  // Fair-share priority scoring:
  //   score = distanceKm - (idleHours * 0.15) - (rating * 0.5) - (premium ? 5.0 : 0)
  //   Lower score = higher priority (closer + idler + higher-rated + premium wins)
  const nowMs = Date.now();
  const scored = partners.flatMap(partner => {
    const coords = partner.location?.coordinates as LngLat | undefined;
    if (coords?.length !== 2 || !coords.every(Number.isFinite)) return [];
    const distanceKm = straightLineMeters(pickupCoordinates, coords) / 1000;
    const idleHours = (nowMs - new Date(partner.updatedAt as Date).getTime()) / 3_600_000;
    const rating = partner.ratingAverage ?? 0;
    // Premium partners get a massive priority boost equivalent to being 5km closer!
    const premiumBoost = partner.isPremiumPartner ? 5.0 : 0;
    const score = distanceKm - (idleHours * 0.15) - (rating * 0.5) - premiumBoost;
    return [{ partner, score, coords, straightMeters: distanceKm * 1000 }];
  });

  scored.sort((a, b) => a.score - b.score);
  const sortedPartners = scored.map((s) => s.partner);

  // Check busy partners and fetch vehicles in parallel.
  const partnerIds = sortedPartners.map((p) => p._id as mongoose.Types.ObjectId);
  const activeVehicleIds = sortedPartners
    .map((p) => p.activeVehicleId)
    .filter(Boolean);

  const [busyIds, vehicles] = await Promise.all([
    getBusyPartnerIds(partnerIds),
    fetchVehiclesForPartners(partnerIds, activeVehicleIds, vehicleType),
  ]);

  const vehicleByOwner = new Map<string, (typeof vehicles)[0]>();
  for (const v of vehicles) {
    vehicleByOwner.set(String(v.owner), v);
  }

  // Keep preview and dispatch eligibility identical.
  let first: MatchedPartner | null = null;
  for (const {partner, coords, straightMeters} of scored) {
    const pid = String(partner._id);
    if (busyIds.has(pid)) continue;

    const vehicle = vehicleByOwner.get(pid);
    if (!vehicle || String(vehicle._id) !== String(partner.activeVehicleId)) continue;

    if (options.skipLock && options.collectPreview) {
      options.collectPreview(coords);
      if (first) continue;
    }

    const roadMeters = estimateRoadDistanceMeters(pickupCoordinates, coords);

    // An occupied lock still excludes this driver. Only failures use the database fallback.
    if (!options.skipLock) {
      try {
        const redis = getRedisClient();
        const lockKey = `lock:driver:${pid}`;
        const acquired = await redis.set(lockKey, "locked", "EX", 45, "NX");
        if (acquired !== "OK") {
          console.log(`[Redlock] Driver ${pid} is locked by another dispatch. Skipping...`);
          continue;
        }
      } catch {
        await requireDriverConstraint();
      }
    }

    first = {
      partnerId: pid,
      vehicleId: String(vehicle._id),
      mobileNumber: partner.mobileNumber || "",
      name: partner.name,
      ratingAverage: partner.ratingAverage,
      distanceMeters: straightMeters,
      roadDistanceMeters: roadMeters,
      etaMinutes: estimatePickupEtaMinutes(roadMeters, vehicleType),
      vehicleType,
    };
    if (!options.skipLock || !options.collectPreview) return first;
  }

  return first;
}

/** Try each radius tier until a partner is found */
export async function findPartnerWithRadiusExpansion(
  options: Omit<FindOptions, "radiusMeters" | "expandRadius"> & {
    startTierIndex?: number;
  },
): Promise<{ match: MatchedPartner; radiusMeters: number; tierIndex: number } | null> {
  const start = options.startTierIndex ?? 0;

  for (let tierIndex = start; tierIndex < MATCH_RADIUS_TIERS_METERS.length; tierIndex++) {
    const radiusMeters = getRadiusTier(tierIndex);
    const match = await findClosestEligiblePartner({
      ...options,
      radiusMeters,
    });

    if (match) {
      return { match, radiusMeters, tierIndex };
    }
  }

  return null;
}
