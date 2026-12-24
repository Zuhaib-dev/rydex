import { MATCH_LOCATION_MAX_AGE_MS } from "./matching/config";

type Unit = {
  isOnline?: boolean;
  isPartnerAvailable?: boolean;
  isPartnerBlocked?: boolean;
  lastLocationAt?: string | Date;
  location?: { coordinates?: number[] };
  selectedVehicle?: boolean;
};

export function dispatchBlock(unit: Unit, now: number) {
  if (unit.isPartnerBlocked) return "Account blocked";
  if (!unit.isOnline) return "Offline";
  if (unit.isPartnerAvailable === false) return "Requests paused";
  if (!unit.selectedVehicle) return "Select an approved vehicle";
  const coords = unit.location?.coordinates;
  const age = now - new Date(unit.lastLocationAt ?? "").getTime();
  if (!coords || coords.length !== 2 || !coords.every(Number.isFinite) ||
      Math.abs(coords[0]) > 180 || Math.abs(coords[1]) > 85.051129 ||
      !Number.isFinite(age) || age < -5000 || age > MATCH_LOCATION_MAX_AGE_MS) {
    return "Waiting for fresh GPS";
  }
  return null;
}
