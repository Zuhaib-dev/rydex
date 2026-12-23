import { expect, it } from "vitest";
import { bookingView, withoutCodes } from "./bookingPrivacy";

const ride = { pickupOtp: "1234", dropOtp: "4321", driver: { name: "A", location: [1, 2] }, status: "started" };
it("keeps OTPs private to the rider without mutating the event", () => {
  expect(withoutCodes(ride)).not.toHaveProperty("pickupOtp");
  expect(bookingView(ride, false)).not.toHaveProperty("dropOtp");
  expect(bookingView(ride, true).pickupOtp).toBe("1234");
});
it("limits tracking and assignment details to the appropriate phase", () => {
  expect(bookingView(ride, true).driver).toEqual(ride.driver);
  expect(bookingView({ ...ride, status: "completed" }, true).driver).toEqual({ name: "A" });
  expect(bookingView({ ...ride, status: "requested" }, true)).not.toHaveProperty("driver");
});
