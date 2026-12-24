export const driverFields = "name image ratingAverage ratingCount mobileNumber location lastLocationAt";
export const vehicleFields = "type vehicleModel vehicleNumber imageUrl color vehicleColor";
export const privateOtpFields = "-pickupOtp -dropOtp -pickupOtpExpires -dropOtpExpires";

export function withoutCodes<T extends object>(data: T) {
  const safe = { ...data } as Record<string, unknown>;
  for (const key of ["pickupOtp", "dropOtp", "pickupOtpExpires", "dropOtpExpires"]) delete safe[key];
  return safe;
}

// Only expose live GPS during a confirmed trip. Historical rides must never
// become a way to follow a driver's subsequent trips.
export function bookingView(data: Record<string, unknown>, rider: boolean) {
  const view = rider ? { ...data } : withoutCodes(data);
  const status = String(data.status);
  if (!["confirmed", "arriving", "arrived", "started"].includes(status) &&
      view.driver && typeof view.driver === "object" && "location" in view.driver) {
    const driver: Record<string, unknown> = { ...view.driver };
    delete driver.location;
    delete driver.lastLocationAt;
    view.driver = driver;
  }
  if (["requested", "scheduled"].includes(status)) {
    delete view.driverMobileNumber;
    delete view.userMobileNumber;
    delete view.driver;
    delete view.user;
    delete view.vehicle;
  }
  delete view.attemptedDrivers;
  delete view.timedOutDrivers;
  return view;
}
