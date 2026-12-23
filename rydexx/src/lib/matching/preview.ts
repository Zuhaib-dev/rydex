import type { LngLat } from "./geo";

export type VehicleArea = { latitude: number; longitude: number; count: number };

// Return grid centers only. Never expose driver identifiers, point order or precise GPS.
export function vehicleAreas(points: LngLat[]): VehicleArea[] {
  const cells = new Map<string, VehicleArea>();
  const center = (v: number) => (Math.floor(v * 250) + 0.5) / 250;
  for (const [lng, lat] of points) {
    const latitude = center(lat);
    const longitude = center(lng);
    const key = latitude + "," + longitude;
    const area = cells.get(key);
    if (area) area.count++;
    else cells.set(key, {latitude, longitude, count: 1});
  }
  return Array.from(cells.values()).sort((a,b) =>
    b.count - a.count || a.latitude - b.latitude || a.longitude - b.longitude
  ).slice(0, 24);
}
