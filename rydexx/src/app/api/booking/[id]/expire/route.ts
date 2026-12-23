import { NextResponse } from "next/server";

// Expiration is owned by the dispatch worker. Riders can use cancellation.
export function POST() {
  return NextResponse.json({ message: "Use booking cancellation" }, { status: 410 });
}
