import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { createLockedBookingQuote } from "@/lib/createBookingQuote";
import { snapshotToClientPayload } from "@/lib/bookingSnapshot";
import { bookingRetryAfter } from "@/lib/bookingRateLimit";
import { checkBookingGeoFence } from "@/lib/geoFence";
import connectDb from "@/lib/db";
import User from "@/models/user.model";

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  await connectDb();
  const user = await User.findById(session.user.id).select("isPartnerBlocked");
  if (user?.isPartnerBlocked) {
    return NextResponse.json(
      { message: "Your account is suspended. You cannot request booking quotes." },
      { status: 403 }
    );
  }

  // Rate Limiting: Max 5 quotes per 1 minute (60 seconds) per user
  const retry = await bookingRetryAfter("quote", session.user.id);
  if (retry) {
    return NextResponse.json(
      { message: "Too many quote requests. Please wait a minute." },
      { status: 429, headers: { "Retry-After": String(retry) } },
    );
  }

  const body = await req.json();
  const {
    pickupAddress,
    dropAddress,
    pickupLat,
    pickupLng,
    dropLat,
    dropLng,
    vehicleId,
    passengers,
    notes,
    scheduledAt,
    promoCode,
  } = body;

  if (
    (scheduledAt != null && (typeof scheduledAt !== "string" ||
      !/(Z|[+-]\d{2}:\d{2})$/.test(scheduledAt) || !(Date.parse(scheduledAt) > Date.now()))) ||
    !pickupAddress ||
    !dropAddress ||
    typeof vehicleId !== "string" || !/^[a-f\d]{24}$/i.test(vehicleId) ||
    typeof pickupAddress !== "string" || typeof dropAddress !== "string" ||
    (promoCode != null && typeof promoCode !== "string") ||
    (passengers != null && (!Number.isInteger(passengers) || passengers < 1)) ||
    (notes != null && typeof notes !== "string") ||
    Math.abs(pickupLat) > 90 || Math.abs(dropLat) > 90 ||
    Math.abs(pickupLng) > 180 || Math.abs(dropLng) > 180 ||
    typeof pickupLat !== "number" ||
    typeof pickupLng !== "number" ||
    typeof dropLat !== "number" ||
    typeof dropLng !== "number"
  ) {
    return NextResponse.json(
      { message: "Missing required quote fields" },
      { status: 400 },
    );
  }

  // ── Kashmir Geo-Fence Check ──
  const geoFence = await checkBookingGeoFence(pickupLat, pickupLng, dropLat, dropLng);

  if (!geoFence.allowed) {
    return NextResponse.json(
      {
        message: geoFence.reason || "Bookings are not available for this route.",
        code: "GEO_BLOCKED",
        zoneName: geoFence.zoneName,
      },
      { status: 403 },
    );
  }

  const result = await createLockedBookingQuote({
    userId: session.user.id,
    pickupAddress,
    dropAddress,
    pickupLat,
    pickupLng,
    dropLat,
    dropLng,
    vehicleId,
    passengers,
    notes,
    scheduledAt,
    promoCode,
  });

  if (!result.success) {
    return NextResponse.json(
      { message: result.message || "Could not create quote" },
      { status: 400 },
    );
  }

  return NextResponse.json({
    success: true,
    quoteId: result.quoteId,
    expiresAt: result.expiresAt,
    snapshot: snapshotToClientPayload(result.snapshot),
    // Include geo-fence cash-only flag so frontend can update payment UI
    cashOnly: geoFence.cashOnly,
    cashOnlyReason: geoFence.cashOnly ? geoFence.reason : undefined,
    cashOnlyZone: geoFence.cashOnly ? geoFence.zoneName : undefined,
  });
}
