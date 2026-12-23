let ioInstance: any = null;
let adminMapNotifyTimer: NodeJS.Timeout | null = null;
const pending = new Set<string>();

export function setIoForNotifications(io: any) {
  ioInstance = io;
}

export function notifyAdminMapThrottled() {
  if (!ioInstance) return;
  if (adminMapNotifyTimer) return;
  adminMapNotifyTimer = setTimeout(() => {
    ioInstance.to("admin-dashboard").emit("admin-dashboard-update", {
      scope: "map",
      reason: "location",
      at: Date.now(),
    });
    adminMapNotifyTimer = null;
  }, 1000);
}

// Quarter-degree cells. Include neighboring cells for the 15 km search radius.
function cell(y: number, x: number) {
  return "nearby:" + y + ":" + ((x + 1440) % 1440);
}

export function nearbyRoom(lat: number, lng: number) {
  if (!Number.isFinite(lat) || Math.abs(lat) > 85.05112878 ||
      !Number.isFinite(lng) || Math.abs(lng) > 180) return null;
  return cell(Math.floor(lat * 4), Math.floor(lng * 4));
}

export function notifyNearby(reason: string, coordinates?: number[] | null) {
  if (!ioInstance || !coordinates) return;
  const [lng, lat] = coordinates;
  if (!nearbyRoom(lat, lng)) return;
  const span = Math.ceil(0.55 / Math.cos((Math.abs(lat) + 0.14) * Math.PI / 180));
  for (let y = -1; y <= 1; y++) {
    for (let x = -span; x <= span; x++) {
      const room = cell(Math.floor(lat * 4) + y, Math.floor(lng * 4) + x);
      if (pending.has(room)) continue;
      pending.add(room);
      setTimeout(() => {
        pending.delete(room);
        ioInstance.to(room).emit("driver-availability-updated", { reason, at: Date.now() });
      }, 2500).unref();
    }
  }
}
