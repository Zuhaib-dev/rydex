import { createOrder } from "@/lib/gatewayPayment";

export function POST(req: Request) {
  return createOrder(req, "wallet");
}
