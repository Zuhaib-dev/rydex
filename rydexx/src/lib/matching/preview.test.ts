import { it, expect } from "vitest";
import { vehicleAreas } from "./preview";

it("groups drivers without exposing raw positions or match priority", () => {
  expect(vehicleAreas([[74.0001,34.0001],[74.003,34.003],[74.007,34.002]])).toEqual([
    {latitude:34.002, longitude:74.002, count:2},
    {latitude:34.002, longitude:74.006, count:1},
  ]);
  expect(vehicleAreas(Array.from({length:50}, (_,i) => [74 + i/100,34]))).toHaveLength(24);
});
