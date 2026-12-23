import { it,expect } from "vitest";
import { routeProgress } from "./routeProgress";
it("interpolates along a sparse road and measures lateral deviation",()=>{
  const route: [number,number][] = [[74,34],[74,34],[74.01,34],[74.01,34.01]];
  const distances = [0,0,900,2010];
  expect(routeProgress([34,74.006],route,distances).travelled).toBeCloseTo(540);
  expect(routeProgress([34.005,74.01],route,distances).travelled).toBeCloseTo(1455);
  expect(routeProgress([33.999,74.005],route,distances).offRouteMeters).toBeCloseTo(111.32);
  expect(routeProgress([34.02,74.01],route,distances).travelled).toBe(2010);
});
