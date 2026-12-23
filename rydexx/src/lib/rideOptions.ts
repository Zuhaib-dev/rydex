export const rideOptions = {
  bike: {label:"Bike", seats:1, description:"Solo ride"},
  auto: {label:"Auto", seats:3, description:"Up to 3 passengers"},
  car: {label:"Car", seats:4, description:"Up to 4 passengers"},
  loading: {label:"Loading", seats:2, description:"Small cargo"},
  truck: {label:"Truck", seats:2, description:"Heavy cargo"},
} as const;
