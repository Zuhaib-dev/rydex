import { fitsVehicle } from "../rideOptions";
import { fetchDrivingRoute } from "../mapboxRouting";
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
  passengers?: number;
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
  }).select("_id owner type seatingCapacity").lean();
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

  const scored = partners.flatMap(partner => {
    const coords = partner.location?.coordinates as LngLat | undefined;
    if (coords?.length !== 2 || !coords.every(Number.isFinite)) return [];
    const distanceKm = straightLineMeters(pickupCoordinates, coords) / 1000;
    return [{ partner, coords, straightMeters: distanceKm * 1000 }];
  });

  scored.sort((a, b) => a.straightMeters - b.straightMeters);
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

  const eligible = scored.filter(({partner}) => {
    const id = String(partner._id);
    const vehicle = vehicleByOwner.get(id);
    return !busyIds.has(id) && vehicle && String(vehicle._id) === String(partner.activeVehicleId)
      && fitsVehicle(vehicleType, options.passengers, vehicle.seatingCapacity);
  });
  // Only route actual offers, never map refreshes. Compare at most three
  // candidates under one deadline and fall back to the same estimates for all.
  const shortlist = eligible.slice(0,3);
  const routes = new Map<string,{minutes:number; meters:number}>();
  if (!options.skipLock && shortlist.length > 1) {
    const signal = AbortSignal.timeout(1600);
    const ids = shortlist.map(c => c.partner._id);
    const [directions, recent, completed] = await Promise.all([
      Promise.all(shortlist.map(({coords}) => fetchDrivingRoute(
        [[coords[1],coords[0]], [pickupCoordinates[1],pickupCoordinates[0]]],
        {signal,vehicleType},
      ))),
      Booking.find({timedOutDrivers:{$in:ids},updatedAt:{$gte:new Date(Date.now()-3600000)}})
        .select("+timedOutDrivers _id").lean(),
      Booking.aggregate<{_id: mongoose.Types.ObjectId; last:Date}>([
        {$match:{driver:{$in:ids},status:"completed",completedAt:{$gte:new Date(Date.now()-86400000)}}},
        {$group:{_id:"$driver",last:{$max:"$completedAt"}}},
      ]),
    ]);
    const lastTrip = new Map(completed.map(row => [String(row._id),row.last.getTime()]));
    const useRoadTimes = directions.every(r => r && r.durationMinutes > 0 && r.distanceMeters > 0);
    const ranked = shortlist.map((candidate,i) => {
      const id = String(candidate.partner._id);
      const missed = recent.filter(b => b.timedOutDrivers?.some((d:unknown) => String(d) === id)).length;
      const road = useRoadTimes ? directions[i] : null;
      const meters = road?.distanceMeters ?? estimateRoadDistanceMeters(pickupCoordinates,candidate.coords);
      const minutes = road?.durationMinutes ?? estimatePickupEtaMinutes(meters,vehicleType);
      routes.set(id,{minutes, meters});
      return {candidate, last:lastTrip.get(id) ?? 0, score:Math.ceil(minutes) + (missed >= 2 ? 1 : 0)};
    });
    ranked.sort((a,b) => a.score-b.score || a.last-b.last);
    eligible.splice(0,shortlist.length,...ranked.map(entry => entry.candidate));
  }

  let first: MatchedPartner | null = null;
  for (const {partner, coords, straightMeters} of eligible) {
    const pid = String(partner._id);
    const vehicle = vehicleByOwner.get(pid)!;
    if (options.skipLock && options.collectPreview) {
      options.collectPreview(coords);
      if (first) continue;
    }

    const roadMeters = routes.get(pid)?.meters ?? estimateRoadDistanceMeters(pickupCoordinates, coords);

    // An occupied lock still excludes this driver. Only failures use the database fallback.
    if (!options.skipLock) {
      if (!await User.exists({_id:partner._id,role:"partner",partnerStatus:"approved",
        isPartnerBlocked:{$ne:true}, isOnline:true, isPartnerAvailable:{$ne:false},
        activeVehicleId:vehicle._id, lastLocationAt:{$gte:new Date(Date.now()-MATCH_LOCATION_MAX_AGE_MS)}})) continue;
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
      etaMinutes: Math.ceil(routes.get(pid)?.minutes ?? estimatePickupEtaMinutes(roadMeters, vehicleType)),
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
