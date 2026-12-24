export const rideOptions = {
  bike: {label:"Bike", seats:1, description:"Solo ride"},
  auto: {label:"Auto", seats:3, description:"Up to 3 passengers"},
  car: {label:"Car", seats:4, description:"Up to 4 passengers"},
  loading: {label:"Loading", seats:2, description:"Small cargo"},
  truck: {label:"Truck", seats:2, description:"Heavy cargo"},
} as const;

export function fitsVehicle(type: string, passengers = 1, capacity?: number) {
  if (!Object.hasOwn(rideOptions, type) || !Number.isInteger(passengers) || passengers < 1) return false;
  const max = rideOptions[type as keyof typeof rideOptions].seats;
  return passengers <= Math.min(max, capacity ?? max);
}
