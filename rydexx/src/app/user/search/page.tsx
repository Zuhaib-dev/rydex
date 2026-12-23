"use client";

import { useSearchParams, useRouter } from "next/navigation";
import { Suspense, useState, useMemo } from "react";
import dynamic from "next/dynamic";
import { ArrowLeft, Bike, Car, Truck, Clock, RefreshCw, Loader2, ArrowRight, Package, BusFront } from "lucide-react";
import { useNearbyVehicles } from "@/hooks/useNearbyVehicles";
import { rideOptions } from "@/lib/rideOptions";

const RouteMap = dynamic(() => import("@/components/RouteMap"), { ssr: false });

type VehicleType = "bike" | "auto" | "car" | "loading" | "truck";

const VEHICLE_TYPES: readonly VehicleType[] = ["bike", "auto", "car", "loading", "truck"];

type NearbyVehicle = {
  _id: string;
  type: VehicleType;
  vehicleModel: string;
  vehicleNumber?: string;
  etaMinutes?: number;
  imageUrl?: string;
  baseFare?: number;
  perKmRate?: number;
  waitingCharge?: number;
  distanceMeters?: number;
  distanceKm?: number;
};

function parseVehicleType(value: string | null): VehicleType {
  return VEHICLE_TYPES.includes(value as VehicleType)
    ? (value as VehicleType)
    : "car";
}

function estimateRoadKm(
  pickupLat: number,
  pickupLng: number,
  dropLat: number,
  dropLng: number,
) {
  if (
    !Number.isFinite(pickupLat) ||
    !Number.isFinite(pickupLng) ||
    !Number.isFinite(dropLat) ||
    !Number.isFinite(dropLng)
  ) {
    return null;
  }

  // Kashmir bounding box coordinates alignment
  const isInKashmir = (lat: number, lng: number) =>
    lat >= 32.15 && lat <= 35.55 && lng >= 73.05 && lng <= 80.15;

  const factor = isInKashmir(pickupLat, pickupLng) || isInKashmir(dropLat, dropLng) ? 1.35 : 1.15;

  const toRad = (value: number) => (value * Math.PI) / 180;
  const earthMeters = 6371000;
  const dLat = toRad(dropLat - pickupLat);
  const dLng = toRad(dropLng - pickupLng);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(pickupLat)) *
      Math.cos(toRad(dropLat)) *
      Math.sin(dLng / 2) ** 2;
  const straightMeters = 2 * earthMeters * Math.asin(Math.sqrt(a));
  return Math.round(((straightMeters * factor) / 1000) * 100) / 100;
}

function SearchContent() {
  const params = useSearchParams();
  const router = useRouter();
  const pickup = params.get("pickup") || "";
  const drop = params.get("drop") || "";
  const pickupLat = Number(params.get("pickupLat"));
  const pickupLng = Number(params.get("pickupLng"));
  const dropLat = Number(params.get("dropLat"));
  const dropLng = Number(params.get("dropLng"));
  const passengers = Number(params.get("passengers")) || 1;
  const scheduled = params.get("scheduledAt");
  const [duration, setDuration] = useState<number>();
  const [expanded, setExpanded] = useState(false);
  // Discovery UI States
  const [selectedType, setSelectedType] = useState<VehicleType>(
    parseVehicleType(params.get("vehicle"))
  );
  const [km, setKm] = useState<number | null>(null);
  const [lockingFare, setLockingFare] = useState(false);

  const [couponCode, setCouponCode] = useState("");
  const [discountAmount, setDiscountAmount] = useState(0);
  const [appliedCoupon, setAppliedCoupon] = useState<string | null>(null);
  const [couponError, setCouponError] = useState<string | null>(null);
  const [applyingCoupon, setApplyingCoupon] = useState(false);

  const [notification, setNotification] = useState<string | null>(null);
  const triggerToast = (msg: string) => {
    setNotification(msg);
    setTimeout(() => setNotification(null), 4000);
  };

  const fallbackTripKm = useMemo(
    () => estimateRoadKm(pickupLat, pickupLng, dropLat, dropLng),
    [pickupLat, pickupLng, dropLat, dropLng],
  );
  const rawTripKm = km ?? fallbackTripKm;
  const tripKm = rawTripKm !== null ? Number(rawTripKm.toFixed(1)) : null;
  const eta = duration ?? (tripKm !== null ? Math.max(3, Math.round((tripKm / 25) * 60)) : null);

  const hasPickupCoordinates = Number.isFinite(pickupLat) && Number.isFinite(pickupLng) && pickupLat !== 0;
  const hasRouteCoordinates = hasPickupCoordinates && Number.isFinite(dropLat) && Number.isFinite(dropLng) && dropLat !== 0;

  const { areas, vehicles, nearbyCount, searchRadiusKm, availabilityError, loading, refreshingAvailability } =
    useNearbyVehicles<NearbyVehicle>(pickupLat, pickupLng, selectedType, hasPickupCoordinates);

  const handleApplyCoupon = async () => {
    if (!couponCode.trim()) return;
    if (vehicles.length === 0) {
      triggerToast("No vehicle available to apply coupon");
      return;
    }
    
    setApplyingCoupon(true);
    setCouponError(null);
    
    const estFare = Math.round((vehicles[0].baseFare || 0) + (tripKm || 0) * (vehicles[0].perKmRate || 0));
    
    try {
      const res = await fetch(`/api/coupon/validate?code=${encodeURIComponent(couponCode.trim())}&fare=${estFare}`);
      const data = await res.json();
      
      if (res.ok && data.success) {
        setAppliedCoupon(data.code);
        setDiscountAmount(data.discountAmount);
        triggerToast(`Coupon ${data.code} applied! ₹${data.discountAmount} discount.`);
      } else {
        setAppliedCoupon(null);
        setDiscountAmount(0);
        setCouponError(data.message || "Invalid coupon code");
        triggerToast(data.message || "Invalid coupon code");
      }
    } catch (err) {
      console.error(err);
      setAppliedCoupon(null);
      setDiscountAmount(0);
      setCouponError("Failed to validate coupon");
      triggerToast("Failed to validate coupon");
    } finally {
      setApplyingCoupon(false);
    }
  };

  const handleClearCoupon = () => {
    setCouponCode("");
    setAppliedCoupon(null);
    setDiscountAmount(0);
    setCouponError(null);
    triggerToast("Coupon cleared");
  };

  // Lock Fare Booking Handler
  const handleBooking = async () => {
    if (lockingFare || applyingCoupon || vehicles.length === 0 || passengers > rideOptions[selectedType].seats) return;
    const v = vehicles[0];
    if (!hasRouteCoordinates) {
      triggerToast("Please select both Pickup and Drop locations first.");
      return;
    }
    try {
      setLockingFare(true);
      const res = await fetch("/api/booking/quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pickupAddress: pickup,
          dropAddress: drop,
          pickupLat,
          pickupLng,
          dropLat,
          dropLng,
          vehicleId: v._id,
          passengers: Number(params.get("passengers")) || 1,
          notes: params.get("notes") || "",
          scheduledAt: params.get("scheduledAt") || undefined,
          promoCode: appliedCoupon || undefined,
        }),
      });
      const data = await res.json();

      // Geo-fence: blocked zone
      if (res.status === 403 && data.code === "GEO_BLOCKED") {
        triggerToast(`🚫 ${data.message}`);
        return;
      }

      if (!res.ok || !data.quoteId) {
        triggerToast(data.message || "Could not lock fare");
        return;
      }

      const url = new URLSearchParams({
        quoteId: data.quoteId,
        mobileNumber: params.get("mobileNumber") || "",
        ...(data.cashOnly ? { cashOnly: "true" } : {}),
      });
      router.push(`/checkout?${url.toString()}`);
    } catch {
      triggerToast("Could not lock fare. Try again.");
    } finally {
      setLockingFare(false);
    }
  };

  const vehicle = vehicles[0];
  const fare = vehicle && tripKm != null ? Math.round((vehicle.baseFare ?? 0) + tripKm * (vehicle.perKmRate ?? 0)) : null;
  const option = rideOptions[selectedType];
  const edit = () => {
    const query = new URLSearchParams(params.toString());
    query.set("vehicle", selectedType);
    router.replace("/user/book?" + query);
  };
  const valid = hasRouteCoordinates && !!pickup && !!drop && pickupLng !== 0 && dropLng !== 0;
  const fits = option.seats >= passengers;
  const icons = {bike: Bike, auto: BusFront, car: Car, loading: Package, truck: Truck};

  return (
    <main className="flex h-dvh flex-col overflow-hidden bg-zinc-900 text-zinc-950 lg:flex-row-reverse [&_button]:touch-manipulation">
      <section aria-label="Route and nearby vehicles" className="relative isolate min-h-0 min-w-0 flex-1">
        <RouteMap pickup={pickup} drop={drop} previewMode
          pickupCoord={valid ? [pickupLat, pickupLng] : null}
          dropCoord={valid ? [dropLat, dropLng] : null}
          areas={areas} vehicleType={selectedType} onDuration={setDuration} onDistance={setKm} />
        <div className="absolute top-[max(12px,env(safe-area-inset-top))] left-4 flex items-center gap-3">
          <button aria-label="Edit trip" onClick={edit} className="grid size-11 place-items-center rounded-full bg-white shadow"><ArrowLeft size={18}/></button>
          {valid && <div className="flex items-center gap-2 rounded-full bg-zinc-950/95 px-4 py-3 text-xs font-semibold text-white">
            <Clock size={15} className="text-emerald-300"/>{tripKm} km · {eta} min trip
          </div>}
        </div>
      </section>
      <section className={`flex shrink-0 flex-col rounded-t-3xl bg-white shadow-xl lg:h-full lg:w-[440px] lg:rounded-none ${expanded ? "h-[80dvh]" : "h-[54dvh]"}`}>
        <div className="flex items-center justify-between px-5 pt-2 lg:pt-6">
          <h1 className="text-xl font-bold tracking-tight">Choose your ride</h1>
          <button className="min-h-11 text-sm font-semibold text-emerald-800 lg:hidden" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? "More map ↓" : "More details ↑"}
          </button>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-3">
          <button onClick={edit} className="flex w-full items-center gap-3 rounded-2xl bg-zinc-100 px-4 py-3 text-left text-sm">
            <span className="min-w-0 flex-1 space-y-1">
              <span className="block truncate"><span className="mr-2 text-emerald-700">●</span>{pickup || "Select pickup"}</span>
              <span className="block truncate"><span className="mr-2">■</span>{drop || "Select destination"}</span>
            </span>
            <span className="text-xs font-bold text-emerald-800">Edit</span>
          </button>
          <div role="group" aria-label="Vehicle category" className="grid grid-cols-5 gap-1.5">
            {VEHICLE_TYPES.map(type => {
              const Icon = icons[type];
              return <button key={type} aria-pressed={type === selectedType} disabled={lockingFare || applyingCoupon}
                onClick={() => {
                  if (type === selectedType) return;
                  setSelectedType(type);
                  setDiscountAmount(0);
                  setAppliedCoupon(null);
                  setCouponError(null);
                }}
                className="flex min-h-16 flex-col items-center justify-center gap-1 rounded-xl border border-zinc-200 text-[11px] font-semibold transition-colors aria-pressed:border-zinc-950 aria-pressed:bg-zinc-950 aria-pressed:text-emerald-300">
                <Icon size={21}/>{rideOptions[type].label}
              </button>;
            })}
          </div>
          <div role="status" className="rounded-2xl border border-zinc-200 p-4 text-sm">
            {!valid ? "Edit your trip to confirm both locations." : !fits ? "Choose a larger vehicle or edit your passenger count." :
              loading ? <span className="flex items-center gap-2"><Loader2 className="animate-spin" size={16}/>Checking nearby drivers…</span> :
              availabilityError ? "Unable to check availability. Retrying…" : !vehicle ?
              "No " + option.label.toLowerCase() + " available within " + (searchRadiusKm ?? 15) + " km. Try another category." :
              <>
                <div className="flex items-center justify-between gap-2 font-bold">
                  <span>{scheduled ? "Scheduled pickup" : vehicle.etaMinutes ? "Pickup in about " + vehicle.etaMinutes + " min" : "Pickup time pending"}</span>
                  {refreshingAvailability && <RefreshCw size={14} className="animate-spin"/>}
                </div>
                <p className="mt-1 text-xs leading-5 text-zinc-600">{scheduled ? new Date(scheduled).toLocaleString() + " · Driver confirmed closer to departure" :
                  nearbyCount + " nearby within " + searchRadiusKm + " km"} · {option.description}</p>
              </>}
          </div>
          <div className="flex gap-2">
            <input aria-label="Coupon code" placeholder="Coupon code" className="min-w-0 flex-1 rounded-xl border border-zinc-200 px-3 text-base"
              value={couponCode} onChange={event => setCouponCode(event.target.value)} disabled={!!appliedCoupon || applyingCoupon || lockingFare}/>
            <button className="min-h-11 rounded-xl bg-zinc-100 px-4 text-sm font-semibold disabled:opacity-50"
              disabled={applyingCoupon || lockingFare || (!appliedCoupon && (!vehicle || !fits || !couponCode.trim()))}
              onClick={appliedCoupon ? handleClearCoupon : handleApplyCoupon}>{appliedCoupon ? "Remove" : "Apply"}</button>
          </div>
          {couponError && <p role="alert" className="text-sm text-rose-700">{couponError}</p>}
          {appliedCoupon && <p className="text-sm text-emerald-800">{appliedCoupon} · ₹{discountAmount} off</p>}
          <p className="text-xs leading-5 text-zinc-500">Review your final fare before requesting a driver. Choose payment after acceptance.</p>
        </div>
        <div className="border-t border-zinc-100 px-5 pt-3 pb-[max(14px,env(safe-area-inset-bottom))]">
          {notification && <p role="status" className="mb-2 text-sm font-medium">{notification}</p>}
          <button disabled={!valid || !fits || !vehicle || lockingFare || applyingCoupon} onClick={handleBooking}
            className="flex min-h-14 w-full items-center justify-between rounded-2xl bg-zinc-950 px-5 text-sm font-bold text-white disabled:bg-zinc-300 disabled:text-zinc-600">
            <span>{lockingFare ? "Checking price…" : "Review fare"}</span>
            <span className="flex items-center gap-2">{valid && fits && fare != null && "Est. ₹" + Math.max(0, fare - discountAmount)}<ArrowRight size={17}/></span>
          </button>
        </div>
      </section>
    </main>
  );
}

export default function SearchPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-zinc-100" />}>
      <SearchContent />
    </Suspense>
  );
}
