type Position = readonly [number, number];
type Sample = { anchor: Position; since: number; at: number; offSince?: number };

export function rideCheckIn(prev: Sample | undefined, pos: Position, offRoute: boolean, now: number) {
  const recent = prev && now >= prev.at && now - prev.at <= 25000 ? prev : undefined;
  const stationary = recent && 111320 * Math.hypot(
    recent.anchor[0] - pos[0],
    (recent.anchor[1] - pos[1]) * Math.cos(pos[0] * Math.PI / 180)
  ) <= 40;
  const since = stationary ? recent.since : now;
  const offSince = offRoute ? recent?.offSince ?? now : undefined;
  const sample: Sample = { anchor: stationary ? recent.anchor : pos, since, at: now, offSince };
  const reason = offSince !== undefined && now - offSince >= 60000 ? "Off planned route"
    : now - since >= 300000 ? "Stopped for 5+ minutes" : "";
  return { sample, reason };
}
