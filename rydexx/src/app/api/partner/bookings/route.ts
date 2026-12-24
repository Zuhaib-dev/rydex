import { tripHistory } from "@/lib/tripHistory";

export const GET = (req: Request) => tripHistory(req, "driver");
