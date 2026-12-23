import { confirmRide } from "@/lib/ridePayment";

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const body = await req.json().catch(() => null);
  return confirmRide((await context.params).id, body?.method);
}
