export type Fix = { driverId: string; latitude: number; longitude: number; at: number };

export function acceptFix(p: Fix, now: number, previous = 0) {
  return !!p.driverId && Number.isFinite(p.latitude) && Math.abs(p.latitude) <= 85.051129 &&
    Number.isFinite(p.longitude) && Math.abs(p.longitude) <= 180 &&
    Number.isFinite(p.at) && p.at > previous && p.at <= now + 5000 && now - p.at <= 45000;
}

export function coordinateCounts(drivers: { location?: { coordinates: number[] } }[]) {
  const counts = new Map<string, number>();
  for (const driver of drivers) {
    const key = driver.location?.coordinates?.join(",");
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}
