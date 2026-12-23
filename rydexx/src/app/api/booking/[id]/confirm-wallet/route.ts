import { confirmRide } from "@/lib/ridePayment";

export async function POST(_req: Request, context: { params: Promise<{ id: string }> }) {
  return confirmRide((await context.params).id, "wallet");
}
