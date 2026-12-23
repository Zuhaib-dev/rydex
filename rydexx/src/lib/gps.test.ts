import { expect, it } from "vitest";
import { cadence, markerDuration, usableFix } from "./gps";

it("filters jitter sources, impossible jumps and stale fixes", () => {
  const a = { latitude: 34, longitude: 74, at: 30000 };
  const b = { ...a, at: 32000, latitude: 34.0002 };
  expect(usableFix(b, a, 32100)).toBe(true);
  expect(usableFix(a, b, 32100)).toBe(false);
  expect(usableFix(b, b, 32100)).toBe(false);
  expect(usableFix(b, null, 52000)).toBe(false);
  expect(usableFix({ ...b, accuracy: 300 }, a, 32100)).toBe(false);
  expect(usableFix({ ...b, latitude: 35 }, a, 32100)).toBe(false);
});
it("adapts GPS cadence and bounds animation after gaps", () => {
  expect(cadence(true, 30, 5)).toBe(1200);
  expect(cadence(true, 0, 0)).toBe(3000);
  expect(cadence(false, 0, 15)).toBe(5000);
  expect(cadence(false, 0, 1)).toBe(15000);
  expect(markerDuration(1600)).toBe(1600);
  expect(markerDuration(45000)).toBe(2800);
});
