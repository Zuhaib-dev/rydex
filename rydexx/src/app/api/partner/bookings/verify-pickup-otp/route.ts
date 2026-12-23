import { rideOtp } from "@/lib/rideOtp";

export function POST(req: Request) {
  return rideOtp(req, "pickup", "verify");
}
