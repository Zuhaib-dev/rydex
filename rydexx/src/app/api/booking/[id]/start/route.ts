import { rideOtp } from "@/lib/rideOtp";

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  return rideOtp(req, "pickup", "verify", (await context.params).id);
}
