import { verifyOrder } from "@/lib/gatewayPayment";

export function POST(req: Request) {
  return verifyOrder(req, "wallet");
}
