export type Point = { latitude: number; longitude: number; accuracy?: number; at: number };

export function separation(a: Point, b: Point) {
  const x = ((a.longitude - b.longitude + 540) % 360 - 180) * Math.cos(a.latitude * Math.PI / 180);
  return 111320 * Math.hypot(x, b.latitude - a.latitude);
}

export function usableFix(next: Point, previous: Point | null, now: number) {
  if (!Number.isFinite(next.latitude) || Math.abs(next.latitude) > 85.05112878 ||
      !Number.isFinite(next.longitude) || Math.abs(next.longitude) > 180 ||
      !Number.isFinite(next.at) || now - next.at >= 20000 || next.at > now + 5000 ||
      (next.accuracy != null && (!Number.isFinite(next.accuracy) || next.accuracy > 150 || next.accuracy < 0))) return false;
  if (!previous) return true;
  const seconds = (next.at - previous.at) / 1000;
  return seconds > 0 && (seconds > 20 || separation(previous, next) <=
    seconds * 60 + (next.accuracy ?? 15) + (previous.accuracy ?? 15));
}

export function gpsPoint(pos: GeolocationPosition): Point {
  const { latitude, longitude, accuracy } = pos.coords;
  return { latitude, longitude, accuracy, at: Math.trunc(pos.timestamp) };
}

export function cadence(active: boolean, speed: number, distance: number) {
  const moving = speed > 2 || distance > 10;
  return active ? (moving ? 1200 : 3000) : (moving ? 5000 : 15000);
}

export function markerDuration(deltaMs: number) {
  return Math.max(350, Math.min(2800, deltaMs));
}
