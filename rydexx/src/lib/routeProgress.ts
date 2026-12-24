import type { LatLng } from "./mapboxRouting";

// Project onto segments in a local plane. Snapping to vertices makes long
// straight roads appear complete when the driver has only travelled halfway.
export function routeProgress([lat,lng]: LatLng, line: [number,number][], cumulative: number[]) {
  const scale = Math.cos(lat * Math.PI / 180);
  let nearest = Infinity, travelled = 0;
  let projected: LatLng = [lat,lng];
  for (let i=1;i<line.length;i++) {
    const [x,y] = line[i-1];
    const dx = (line[i][0]-x)*scale, dy = line[i][1]-y;
    const lengthSquared = dx*dx+dy*dy;
    if (!lengthSquared) continue;
    const px = (lng-x)*scale, py = lat-y;
    const fraction = Math.min(1, Math.max(0, (px*dx+py*dy)/lengthSquared));
    const distance = (px-fraction*dx)**2 + (py-fraction*dy)**2;
    if (distance < nearest) {
      nearest = distance;
      projected = [y + fraction*dy, x + fraction*(line[i][0]-x)];
      travelled = cumulative[i-1] + fraction*(cumulative[i]-cumulative[i-1]);
    }
  }
  const total = cumulative.at(-1) ?? 0;
  const offRouteMeters = Math.sqrt(nearest)*111320;
  return {
    travelled, offRouteMeters,
    position: offRouteMeters <= 25 ? projected : [lat,lng] as LatLng,
    remainingFraction: total > 0 ? Math.max(0, 1-travelled/total) : 1,
  };
}
