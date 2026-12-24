import { it, expect } from "vitest";
import { dispatchBlock } from "./towerStatus";

it("keeps paused, stale and incomplete units out of available counts", () => {
  const now = Date.now();
  const ready = { isOnline: true, selectedVehicle: true, lastLocationAt: new Date(now),
    location: { coordinates: [74, 34] } };
  expect(dispatchBlock(ready, now)).toBeNull();
  expect(dispatchBlock(ready, now + 45001)).toMatch(/GPS/);
  expect(dispatchBlock({ ...ready, lastLocationAt: "invalid" }, now)).toMatch(/GPS/);
  expect(dispatchBlock({ ...ready, location: undefined }, now)).toMatch(/GPS/);
  expect(dispatchBlock({ ...ready, isPartnerAvailable: false }, now)).toMatch(/paused/);
  expect(dispatchBlock({ ...ready, isPartnerBlocked: true }, now)).toMatch(/blocked/);
  expect(dispatchBlock({ ...ready, selectedVehicle: false }, now)).toMatch(/vehicle/);
  expect(dispatchBlock({ ...ready, isOnline: false }, now)).toBe("Offline");
});
