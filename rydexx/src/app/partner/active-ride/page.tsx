"use client";

import { ActionBar } from "./ActionBar";
import dynamic from "next/dynamic";
import {
  Phone,
  User2,
  Car,
  IndianRupee,
  ChevronUp, Navigation,
  Clock,
  CheckCircle2,
  MapPin,
  MessageCircle,
  AlertCircle,
  XCircle,
  Star,
} from "lucide-react";
import { getSocket } from "@/lib/socket";
import { useBookingRealtime } from "@/hooks/useBookingRealtime";
import type { RealtimeToast } from "@/hooks/useBookingRealtime";
import RideToasts from "@/components/ride/RideToasts";
import { checkRouteDeviation } from "@/lib/routeDeviation";
import { useEffect, useRef, useState, useCallback, useMemo } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { IUser } from "@/models/user.model";
import { IVehicle } from "@/models/vehicle.model";
import RideChat from "@/components/RideChat";
import { useActiveRideTracking } from "@/components/partner/PartnerLiveTracker";
import { useSharedLocation } from "@/hooks/useSharedLocation";

const LiveRideMap = dynamic(() => import("@/components/LiveTrackingMap"), {
  ssr: false,
});

/* ─── TYPES ──────────────────────────────────────────────────────────── */
export type BookingStatus =
  | "requested"
  | "awaiting_payment"
  | "confirmed"
  | "arriving"
  | "arrived"
  | "started"
  | "completed"
  | "cancelled"
  | "rejected"
  | "expired";

export type PaymentStatus = "pending" | "paid" | "cash" | "failed" | "pass";
export type PaymentMethod = "cash" | "online" | "wallet" | "pass";

export interface IBooking {
  _id: string;
  passengers?: number; notes?: string; scheduledAt?: string;
  user: IUser;
  driver: IUser;
  vehicle: IVehicle;
  vehicleType?: string;
  pickupAddress: string;
  dropAddress: string;
  pickupLocation?: { type: "Point"; coordinates: [number, number] };
  dropLocation?: { type: "Point"; coordinates: [number, number] };
  routePolyline?: GeoJSON.LineString;
  fare: number;
  partnerAmount?: number;
  status: BookingStatus;
  paymentStatus: PaymentStatus;
  paymentMethod?: PaymentMethod;
  pickupOtp?: string;
  dropOtp?: string;
  paymentDeadline?: Date;
  userMobileNumber: string;
  driverMobileNumber: string;
  createdAt: Date;
  updatedAt: Date;
}

/* ─── CONFIG ──────────────────────────────────────────────────────────── */
const MAP_STATUS: Record<BookingStatus, "arriving" | "arrived" | "ongoing" | "completed"> =
  {
    requested: "arriving",
    awaiting_payment: "arriving",
    confirmed: "arriving",
    arriving: "arriving",
    arrived: "arrived",
    started: "ongoing",
    completed: "completed",
    cancelled: "completed",
    rejected: "completed",
    expired: "completed",
  };

const STATUS_LABEL: Record<
  BookingStatus,
  { label: string; sublabel: string; dot: string }
> = {
  requested: {
    label: "Awaiting Confirmation",
    sublabel: "Booking is being processed",
    dot: "bg-amber-400",
  },
  awaiting_payment: {
    label: "Payment Pending",
    sublabel: "Customer payment is pending",
    dot: "bg-purple-400",
  },
  confirmed: {
    label: "Heading to Pickup",
    sublabel: "Drive to the pickup location",
    dot: "bg-amber-400",
  },
  arriving: {
    label: "Heading to Pickup",
    sublabel: "Drive to the pickup location",
    dot: "bg-amber-400",
  },
  arrived: {
    label: "At Pickup",
    sublabel: "Verify pickup OTP to start",
    dot: "bg-blue-400",
  },
  started: {
    label: "Ride in Progress",
    sublabel: "Heading to drop location",
    dot: "bg-emerald-400",
  },
  completed: {
    label: "Ride Completed",
    sublabel: "Trip has ended successfully",
    dot: "bg-zinc-400",
  },
  cancelled: {
    label: "Ride Cancelled",
    sublabel: "This ride was cancelled",
    dot: "bg-red-400",
  },
  rejected: {
    label: "Ride Rejected",
    sublabel: "Ride was rejected",
    dot: "bg-red-400",
  },
  expired: {
    label: "Request Expired",
    sublabel: "Booking timed out",
    dot: "bg-orange-400",
  },
};

function getPaymentSummary(ride: Pick<IBooking, "paymentMethod" | "paymentStatus" | "fare">) {
  const method = ride.paymentMethod ?? (ride.paymentStatus === "cash" ? "cash" : ride.paymentStatus === "pass" ? "pass" : undefined);
  if (method === "cash") {
    return ride.paymentStatus === "cash"
      ? { label: `Cash · Collect ₹${ride.fare}`, cls: "bg-amber-100 text-amber-800" }
      : { label: `Cash · ₹${ride.fare} due`, cls: "bg-amber-100 text-amber-800" };
  }
  if (method === "online") {
    return ride.paymentStatus === "paid"
      ? { label: "Online · Paid", cls: "bg-emerald-100 text-emerald-800" }
      : { label: "Online · Payment pending", cls: "bg-blue-100 text-blue-800" };
  }
  if (method === "wallet") {
    return { label: ride.paymentStatus === "paid" ? "Wallet · Paid" : "Wallet · Payment pending", cls: "bg-violet-100 text-violet-800" };
  }
  if (method === "pass") return { label: "Smart Pass · Covered", cls: "bg-indigo-100 text-indigo-800" };
  if (ride.paymentStatus === "paid") return { label: "Paid", cls: "bg-emerald-100 text-emerald-800" };
  return { label: "Payment choice pending", cls: "bg-zinc-100 text-zinc-700" };
}

const TERMINAL = ["completed", "cancelled", "rejected", "expired"];


/* ══════════════════════════════════════════════════════════════════════ */
export default function DriverRidePage() {
  const [booking, setBooking] = useState<IBooking | null>(null);
  const [fetchDone, setFetchDone] = useState(false);
  const [mockPosition, setDriverPos] = useState<[number, number] | null>(null);
  const [pickupPos, setPickupPos] = useState<[number, number] | null>(null);
  const [dropPos, setDropPos] = useState<[number, number] | null>(null);
  const [statsPhase,setStatsPhase] = useState<string>();
  const [etaToPickup, setEtaToPickup] = useState(0);
  const [etaToDrop, setEtaToDrop] = useState(0);
  const [distanceToPickup, setDistanceToPickup] = useState(0);
  const [distanceToDrop, setDistanceToDrop] = useState(0);

  const [syncFailed,setSyncFailed] = useState(false);
  const revision = useRef(0);
  /* Chat & Sheet */
  const [chatOpen, setChatOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);

  useEffect(() => {
    const originalTitle = document.title || "Active Ride | Rydex";
    const updateTitle = () => {
      if (document.visibilityState === "hidden" && unreadCount > 0) {
        document.title = `(${unreadCount}) New Message | Rydex`;
      } else {
        document.title = originalTitle;
      }
    };
    updateTitle();
    document.addEventListener("visibilitychange", updateTitle);
    return () => {
      document.title = originalTitle;
      document.removeEventListener("visibilitychange", updateTitle);
    };
  }, [unreadCount]);
  const [expanded, setExpanded] = useState(false);
  const [realtimeToast, setRealtimeToast] = useState<
    (RealtimeToast & { id: number }) | null
  >(null);

  /* Keep latest booking in a ref so GPS callback never has stale closure */
  const bookingRef = useRef<IBooking | null>(null);
  useEffect(() => { bookingRef.current = booking; }, [booking]);

  /* ── FETCH ── */
  const fetchActiveBooking = useCallback((silent = false) => {

    const request = ++revision.current;
    const existing = bookingRef.current;
    const path = silent && existing ? "/api/booking/" + existing._id : "/api/partner/bookings/active";
    fetch(path, {cache:"no-store",signal:AbortSignal.timeout(10000)})
      .then(r => {
        if (!r.ok) throw new Error("Ride sync failed");
        return r.json();
      })
      .then((data) => {
        if (request !== revision.current) return;
        setSyncFailed(false);
        if (data && data._id) {
          if (existing && existing._id === data._id && typeof data.user === "string" && String(existing.user?._id) === data.user) {
            data.user = existing.user;
          }
          setBooking(data);
          if (data.pickupLocation?.coordinates) {
            setPickupPos([
              data.pickupLocation.coordinates[1],
              data.pickupLocation.coordinates[0],
            ]);
          }
          if (data.dropLocation?.coordinates) {
            setDropPos([
              data.dropLocation.coordinates[1],
              data.dropLocation.coordinates[0],
            ]);
          }
        } else {
          setBooking(null);
        }
      })
      .catch(() => { if (request === revision.current) setSyncFailed(true); })
      .finally(() => {
        if (!silent) setFetchDone(true);
      });
  }, []);

  useEffect(() => {
    fetchActiveBooking();
  }, [fetchActiveBooking]);

  useEffect(() => {
    if (!booking?._id || TERMINAL.includes(booking.status)) return;
    const timer = setInterval(() => {
      if (!document.hidden) fetchActiveBooking(true);
    }, booking.status === "awaiting_payment" ? 8000 : 30000);
    return () => clearInterval(timer);
  }, [booking?._id, booking?.status, fetchActiveBooking]);

  /* ── WAKE LOCK to keep screen awake ── */
  useEffect(() => {
    if (typeof window === "undefined" || !("wakeLock" in navigator)) return;
    let wakeLock: WakeLockSentinel | null = null;

    const requestWakeLock = async () => {
      try {
        wakeLock = await navigator.wakeLock.request("screen");
        console.log("Wake Lock active.");
      } catch (err) {
        console.warn(`Wake Lock failed: ${String(err)}`);
      }
    };

    requestWakeLock();

    const handleVisibilityChange = () => {
      if (wakeLock !== null && document.visibilityState === "visible") {
        requestWakeLock();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      if (wakeLock) {
        wakeLock.release().then(() => {
          wakeLock = null;
          console.log("Wake Lock released.");
        });
      }
    };
  }, []);

  /* ── GPS — only for active rides, uses shared location to avoid throttling ── */
  const tracking = Boolean(booking?._id && ["confirmed", "arriving", "arrived", "started"].includes(booking.status));
  useActiveRideTracking(tracking);
  const { position: rawPosition, speedKmh, headingDegrees, error:gpsError } = useSharedLocation(tracking);
  const [now, setNow] = useState(Date.now);
  const lastDeviation = useRef(0);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 2000);
    return () => clearInterval(timer);
  }, []);
  const fresh = !gpsError && rawPosition && now - rawPosition.timestamp < 20000;
  const driverPos = useMemo(() => mockPosition ?? (rawPosition && fresh
    ? [rawPosition.coords.latitude, rawPosition.coords.longitude] as [number, number] : null), [mockPosition, fresh, rawPosition]);
  useEffect(() => {
    const b = bookingRef.current;
    if (!rawPosition || b?.status !== "started" || !b.routePolyline) return;
    const { latitude, longitude } = rawPosition.coords;
    if (Date.now() - lastDeviation.current > 20000 &&
        checkRouteDeviation([latitude, longitude], b.routePolyline, 500)) {
      getSocket().volatile.emit("route-deviation", {bookingId: b._id, driverId: b.driver?._id, latitude, longitude});
      lastDeviation.current = Date.now();
    }
  }, [rawPosition, booking?._id, booking?.status]);

  useBookingRealtime<IBooking>({
    bookingId: booking?._id,
    enabled: Boolean(booking?._id && !TERMINAL.includes(booking.status)),
    setBooking,
    role: "partner",
    onToast: (t) => setRealtimeToast({ ...t, id: Date.now() }),
    onReconnect: () => {
      fetchActiveBooking(true);
    },
    onPatch: () => { revision.current++; setSyncFailed(false); },
    onStatusChange: (nextStatus) => {
      if (nextStatus === "started" || nextStatus === "completed") {
        setChatOpen(false);
        setExpanded(false);
      }
      if (nextStatus === "confirmed") fetchActiveBooking(true);
    },
  });

  useEffect(() => {
    if (realtimeToast) {
      const timer = setTimeout(() => {
        setRealtimeToast(null);
      }, 4000);
      return () => clearTimeout(timer);
    }
  }, [realtimeToast]);

  const handleMockGPS = process.env.NODE_ENV !== "production"
    ? () => {
        if (!booking?._id) return;
        const targetPos = booking.status === "started" ? dropPos : pickupPos;
        if (!targetPos) return;

        // Offset slightly (approx. 100-150m) to allow simulating the final arrival
        const mockLat = targetPos[0] + 0.0012;
        const mockLng = targetPos[1] + 0.0012;
        setDriverPos([mockLat, mockLng]);

        setRealtimeToast({
          message: booking.status === "started" ? "GPS mocked near dropoff!" : "GPS mocked near pickup!",
          type: "success",
          id: now,
        });
      }
    : undefined;

  /* ══════════════════════════════════════════════════════════════════
     RENDER LOGIC — all hooks above, early returns below
  ══════════════════════════════════════════════════════════════════ */

  /* Loading */
  if (!fetchDone)
    return (
      <div className="h-dvh w-full bg-zinc-950 flex items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <div className="w-12 h-12 rounded-full border-2 border-white/20 border-t-white animate-spin" />
          <p className="text-white/40 text-sm tracking-widest uppercase font-medium">
            Loading ride…
          </p>
        </div>
      </div>
    );

  if (syncFailed && !booking) return <div className="grid h-dvh place-items-center bg-zinc-950 text-white">
    <button className="rounded-xl bg-white p-4 text-zinc-950" onClick={() => {setFetchDone(false);fetchActiveBooking();}}>Couldn’t load ride · Retry</button>
  </div>;

  /* No active booking */
  if (!booking)
    return (
      <div className="h-dvh w-full bg-zinc-950 flex flex-col items-center justify-center px-6">
        <motion.div
          initial={{ scale: 0.8, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
          className="mb-8"
        >
          <div className="w-28 h-28 rounded-full bg-zinc-800/60 flex items-center justify-center">
            <div className="w-20 h-20 rounded-full bg-zinc-700/60 flex items-center justify-center">
              <Car size={40} className="text-zinc-500" />
            </div>
          </div>
        </motion.div>
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.15, duration: 0.5 }}
          className="text-center"
        >
          <h1 className="text-white text-2xl font-black mb-2">
            No Active Ride
          </h1>
          <p className="text-zinc-500 text-sm mb-8 max-w-xs">
            You don&apos;t have any active booking right now. Go online to start
            receiving ride requests.
          </p>
          <motion.button
            whileTap={{ scale: 0.97 }}
            onClick={() => (window.location.href = "/partner")}
            className="bg-white text-zinc-900 px-8 py-4 rounded-2xl text-sm font-bold hover:bg-zinc-100 transition-colors"
          >
            Back to Dashboard
          </motion.button>
        </motion.div>
      </div>
    );

  const status = (booking?.status ?? "confirmed") as BookingStatus;
  const cfg = STATUS_LABEL[status];
  const mapStatus = MAP_STATUS[status];

  /* ── COMPLETED — full screen, no map ── */
  if (status === "completed" && booking) {
    return <CompletedScreen booking={booking} />;
  }

  /* ── FAILED (cancelled / rejected / expired) — full screen, no map ── */
  if (TERMINAL.includes(status) && status !== "completed" && booking) {
    return <FailedScreen booking={booking} status={status} cfg={cfg} />;
  }

  /* No booking found after fetch */
  if (!booking || !pickupPos || !dropPos)
    return (
      <div className="h-dvh w-full bg-zinc-950 flex items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <div className="w-12 h-12 rounded-full border-2 border-white/20 border-t-white animate-spin" />
          <p className="text-white/40 text-sm tracking-widest uppercase font-medium">
            Loading ride…
          </p>
        </div>
      </div>
    );

  const isActive = ["confirmed", "arriving", "arrived", "started"].includes(status);
  const canChat = ["confirmed", "arriving", "arrived"].includes(status);
  const dropLeg = status === "started";
  const target = dropLeg ? dropPos : pickupPos;
  const routeReady = driverPos && statsPhase === mapStatus && (mapStatus === "ongoing" || mapStatus === "arriving");
  const displayEta = routeReady ? Math.ceil(dropLeg ? etaToDrop : etaToPickup) : 0;
  const displayDistance = dropLeg ? distanceToDrop : distanceToPickup;

  const panelProps = {
    booking,
    status,
    cfg,
    isActive,
    canChat,
    displayEta,
    chatOpen,
    unreadCount,
    setUnreadCount,
    setRealtimeToast,
    onChatToggle: () => {
      if (!canChat) return;
      setChatOpen((v) => {
        const next = !v;
        if (next) setUnreadCount(0);
        return next;
      });
    },
  };

  return (
    <div className="h-dvh w-full bg-zinc-100 flex flex-col lg:flex-row overflow-hidden">
      {/* MAP */}
      <div className="relative min-h-0 min-w-0 flex-1 z-0">
        <LiveRideMap
          key={booking?._id}
          driverLocation={driverPos}
          pickupLocation={pickupPos}
          dropLocation={dropPos}
          status={mapStatus}
          smoothDuration={1000}
          driverSpeedKmh={speedKmh}
          driverHeading={headingDegrees}
          vehicleType={booking?.vehicleType ?? booking?.vehicle?.type ?? "car"}
          isDriver={true}
          onStats={({
            distanceToPickup,
            durationToPickup,
            distanceToDrop,
            durationToDrop,
          }) => {
            setStatsPhase(mapStatus);
            setDistanceToPickup(distanceToPickup);
            setEtaToPickup(durationToPickup);
            setDistanceToDrop(distanceToDrop);
            setEtaToDrop(durationToDrop);
          }}
        />
        {tracking && !driverPos && <span role="status" className="absolute top-[max(16px,env(safe-area-inset-top))] left-4 rounded-xl bg-white px-3 py-2 text-xs shadow">
          {gpsError?.code === 1 ? "Enable location access for navigation" : "Waiting for GPS"}
        </span>}
        {/* Mock GPS button — development only, stripped from production build */}
        {process.env.NODE_ENV !== "production" && handleMockGPS && (
          <button
            onClick={handleMockGPS}
            className="absolute top-20 right-4 z-40 bg-zinc-950/95 hover:bg-zinc-900 border border-zinc-850 text-white px-4 py-2.5 rounded-2xl shadow-xl flex items-center gap-2 text-xs font-bold transition-all hover:scale-105 active:scale-95"
          >
            <MapPin size={14} className="text-amber-400 animate-pulse" />
            <span>{booking.status === "started" ? "Mock GPS near Drop" : "Mock GPS near Pickup"}</span>
          </button>
        )}
      </div>

      <aside className={`relative z-20 flex shrink-0 flex-col rounded-t-3xl bg-white text-zinc-950 shadow-xl lg:h-full lg:w-[420px] lg:rounded-none ${expanded ? "h-[82dvh]" : "max-h-[75dvh] lg:max-h-none"}`}>
        <div className="flex items-center gap-2 pr-4">
        <button type="button" aria-expanded={expanded} onClick={() => setExpanded(value=>!value)}
          className="flex min-h-14 min-w-0 flex-1 items-center justify-between gap-2 pl-5 py-3 text-left lg:pointer-events-none">
          <span className="min-w-0"><strong className="block text-base">{cfg.label}</strong>
            <span className="block truncate text-sm text-zinc-600">{dropLeg ? booking.dropAddress : booking.pickupAddress}</span>
            {displayEta > 0 && <span className="block text-xs font-semibold text-emerald-800">{displayDistance.toFixed(1)} km · {displayEta} min</span>}
            {unreadCount > 0 && <span className="block text-xs text-blue-700">{unreadCount} unread</span>}
          </span>
          <ChevronUp className={`shrink-0 lg:hidden ${expanded ? "rotate-180" : ""}`} size={20}/>
        </button>
        {isActive && status !== "arrived" && <a aria-label={dropLeg ? "Navigate to drop-off" : "Navigate to pickup"}
          href={"https://www.google.com/maps/dir/?api=1&travelmode=driving&destination="+target.join(",")}
          target="_blank" rel="noopener noreferrer" className="flex min-h-12 items-center gap-2 rounded-xl bg-zinc-100 px-3 text-sm font-semibold">
          <Navigation size={17}/> Maps
        </a>}
        </div>
        {dropLeg && <p className="px-5 text-xs font-semibold text-zinc-700">{getPaymentSummary(booking).label}</p>}
        {syncFailed && <button role="status" onClick={()=>fetchActiveBooking(true)} className="bg-amber-50 p-3 text-sm">Ride update delayed · Retry</button>}
        <div className={`min-h-0 flex-1 overflow-y-auto overscroll-contain lg:block ${expanded ? "" : "hidden"}`}>
          <PanelContent {...panelProps} />
        </div>
        {status === "awaiting_payment" && <div className="p-5 pb-[max(20px,env(safe-area-inset-bottom))] text-sm">
          {booking.paymentStatus === "pass"
            ? <a href={"/partner/validator?bookingId="+booking._id} className="block rounded-xl bg-zinc-950 p-4 text-center font-bold text-white">Validate pass</a>
            : "Waiting for the rider to choose payment. You’ll see pickup instructions here once confirmed."}
        </div>}
        {isActive && <ActionBar key={booking._id + (status === "started" ? "-drop" : "-pickup")}
          status={status} rideId={booking._id} onExpand={()=>setExpanded(true)}
          onRefresh={()=>fetchActiveBooking(true)}
          onTransition={next=>{
            revision.current++;
            setBooking(prev => prev && prev._id === booking._id && !TERMINAL.includes(prev.status) &&
              !(next === "arrived" && prev.status === "started") ? {...prev,status:next} : prev);
            if (next === "awaiting_payment") window.location.href = "/partner/validator?bookingId="+booking._id;
            if (next === "started") {setExpanded(false);setChatOpen(false);}
          }}/>}
      </aside>
      <RideToasts toast={realtimeToast} />
    </div>
  );
}

/* ══════════════════════════════════════════════════════════════════════
   ACTION BAR
══════════════════════════════════════════════════════════════════════ */
function PanelContent({
  booking,
  status,
  isActive,
  canChat,
  displayEta,
  chatOpen,
  unreadCount,
  setUnreadCount,
  setRealtimeToast,
  onChatToggle,
}: {
  booking: IBooking; status: BookingStatus; isActive: boolean; canChat: boolean;
  displayEta: number; chatOpen: boolean; unreadCount: number;
  setUnreadCount: React.Dispatch<React.SetStateAction<number>>;
  setRealtimeToast: (t: RealtimeToast & {id:number}) => void;
  onChatToggle: () => void;
}) {
  return (
    <div className="flex flex-col pt-5 pb-4 gap-3">
      {/* ETA + FARE */}
      {isActive && (
        <div className="mx-5 lg:mx-6 grid grid-cols-2 gap-2">
          <div className="bg-zinc-50 border border-zinc-100 rounded-2xl p-4 flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-zinc-100 flex items-center justify-center shrink-o">
              <Clock size={16} className="text-zinc-600" />
            </div>
            <div>
              <p className="text-[10px] text-zinc-400 uppercase tracking-wider font-semibold">
                ETA
              </p>
              <p className="text-lg font-black text-zinc-900 leading-none mt-0.5">
                {status === "arrived" ? "Arrived" : displayEta > 0 ? displayEta + " min" : "Updating…"}
              </p>
            </div>
          </div>
          <div className="bg-zinc-950 rounded-2xl p-4 flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-white/10 flex items-center justify-center shrink-o">
              <IndianRupee size={16} className="text-white" />
            </div>
            <div>
              <p className="text-[10px] text-zinc-500 uppercase tracking-wider font-semibold">
                Fare
              </p>
              <p className="text-lg font-black text-white leading-none mt-0.5">
                ₹{booking?.fare ?? "—"}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* CUSTOMER CARD */}
      {booking?.user && (
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4 }}
          className="mx-5 lg:mx-6"
        >
          <div className="bg-zinc-950 rounded-2xl p-4 flex items-center gap-4">
            <div className="relative shrink-o">
              <div className="w-14 h-14 rounded-xl bg-zinc-800 flex items-center justify-center">
                <User2 size={26} className="text-zinc-300" />
              </div>
              <div className="absolute -bottom-1 -right-1 bg-emerald-400 w-4 h-4 rounded-full border-2 border-zinc-950" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <p className="text-white font-bold text-base truncate">
                  {booking.user?.name || "Customer"}
                </p>
                <div className="flex items-center gap-1 bg-white/10 px-2 py-1 rounded-full shrink-o">
                  <IndianRupee size={10} className="text-amber-400" />
                  <span className="text-white text-xs font-semibold">
                    {booking.fare}
                  </span>
                </div>
              </div>
              {booking.paymentStatus && (
                <div className="flex items-center gap-2 mt-1.5">
                  <span
                    className={`text-[10px] px-2.5 py-1 rounded-full font-bold ${getPaymentSummary(booking).cls}`}
                  >
                    {getPaymentSummary(booking).label}
                  </span>
                </div>
              )}
            </div>
          </div>

          {isActive && (
            <div className="flex gap-2 mt-2">
              {booking.userMobileNumber && (
                <a
                  href={`tel:${booking.userMobileNumber}`}
                  className={`flex items-center justify-center gap-2 bg-zinc-100 hover:bg-zinc-200 active:scale-[0.97] transition-all text-zinc-900 py-3 rounded-xl text-sm font-semibold ${canChat ? "flex-1" : "w-full"}`}
                >
                  <Phone size={15} /> Call
                </a>
              )}
              {canChat && (
                <button
                  onClick={onChatToggle}
                  className={`relative flex-1 flex items-center justify-center gap-2 active:scale-[0.97] transition-all py-3 rounded-xl text-sm font-semibold ${chatOpen ? "bg-zinc-200 text-zinc-900" : "bg-zinc-900 hover:bg-zinc-800 text-white"}`}
                >
                  <MessageCircle size={15} />
                  {chatOpen ? "Close Chat" : "Message"}
                  {!chatOpen && unreadCount > 0 && (
                    <span className="absolute -top-1.5 -right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-red-500 text-[10px] font-bold text-white shadow-md">
                      {unreadCount}
                    </span>
                  )}
                </button>
              )}
            </div>
          )}
        </motion.div>
      )}

      {/* CHAT — confirmed only */}
      {canChat && (
        <motion.div
          animate={{
            height: chatOpen ? "auto" : 0,
            opacity: chatOpen ? 1 : 0,
            marginBottom: chatOpen ? 12 : 0,
          }}
          transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
          className="mx-5 lg:mx-6 overflow-hidden"
        >
          <div className="rounded-2xl overflow-hidden border border-zinc-100 h-115">
            <RideChat
              currentRole="driver"
              rideId={booking._id}
              userName={booking?.user?.name}
              chatOpen={chatOpen}
              onNewMessage={(msg) => {
                if (!chatOpen) {
                  setUnreadCount((prev: number) => prev + 1);
                  setRealtimeToast({
                    message: `New message: "${msg.text}"`,
                    type: "info",
                    id: Date.now(),
                  });
                }
              }}
            />
          </div>
        </motion.div>
      )}

      {/* VEHICLE CARD */}
      {booking?.vehicle && (
        <div className="mx-5 lg:mx-6">
          <div className="bg-zinc-50 border border-zinc-100 rounded-2xl p-4 flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-zinc-900 flex items-center justify-center shrink-o">
              <Car size={18} className="text-white" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-[10px] text-zinc-400 uppercase tracking-wider font-semibold">
                Your Vehicle
              </p>
              <p className="text-sm font-bold text-zinc-900 truncate">
                {booking.vehicle.vehicleModel}
              </p>
            </div>
            {booking.vehicle.vehicleNumber && (
              <div className="shrink-o bg-zinc-900 px-3 py-1.5 rounded-lg">
                <p className="text-white text-xs font-black tracking-widest font-mono">
                  {booking.vehicle.vehicleNumber}
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ROUTE CARD */}
      <div className="mx-5 lg:mx-6">
        <div className="bg-zinc-50 border border-zinc-100 rounded-2xl overflow-hidden">
          <div className="flex gap-3 p-4 border-b border-zinc-100">
            <div className="flex flex-col items-center shrink-o pt-1">
              <div className="w-3 h-3 rounded-full bg-zinc-900 border-2 border-white shadow-sm" />
              <div className="w-px bg-zinc-200 mt-1" style={{ height: 20 }} />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider mb-0.5">
                Pickup
              </p>
              <p className="text-sm text-zinc-800 leading-snug">
                {booking?.pickupAddress || "—"}
              </p>
            </div>
          </div>
          <div className="flex gap-3 p-4">
            <div className="shrink-o pt-1">
              <div className="w-3 h-3 rounded-sm bg-zinc-900 border-2 border-white shadow-sm" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider mb-0.5">
                Drop
              </p>
              <p className="text-sm text-zinc-800 leading-snug">
                {booking?.dropAddress || "—"}
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* BOOKING PARAMETERS (Seats, Scheduled, Instructions) */}
      {(booking?.passengers || booking?.scheduledAt || booking?.notes) && (
        <div className="mx-5 lg:mx-6">
          <div className="bg-zinc-50 border border-zinc-100 rounded-2xl p-4 space-y-3">
            <div className="flex items-center gap-4 text-xs font-semibold text-zinc-600">
              {booking.passengers && (
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] font-black uppercase text-zinc-400">Seats:</span>
                  <span className="text-zinc-900 font-bold bg-zinc-200/60 px-2 py-0.5 rounded-md">{booking.passengers} Pax</span>
                </div>
              )}
              {booking.scheduledAt && (
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] font-black uppercase text-zinc-400">Schedule:</span>
                  <span className="text-zinc-900 font-bold bg-zinc-200/60 px-2 py-0.5 rounded-md">
                    {new Date(booking.scheduledAt).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                  </span>
                </div>
              )}
            </div>
            {booking.notes && (
              <div className="text-xs border-t border-zinc-200/40 pt-2.5">
                <span className="text-[10px] font-black uppercase text-zinc-400 block mb-1">Driver Instructions:</span>
                <p className="text-zinc-800 font-medium italic">&quot;{booking.notes}&quot;</p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* ══════════════════════════════════════════════════════════════════════
   COMPLETED FULL SCREEN
══════════════════════════════════════════════════════════════════════ */
function CompletedScreen({ booking }: { booking: IBooking }) {
  const [selectedRating, setSelectedRating] = useState(0);
  const [hoveredRating, setHoveredRating] = useState(0);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [comment, setComment] = useState("");
  const [loading, setLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState("");

  const PASSENGER_PRAISE_TAGS = ["Punctual", "Polite", "Quiet", "Friendly", "Respectful"];

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  const handleSubmitReview = async () => {
    if (selectedRating === 0) return;
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/reviews", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bookingId: booking._id,
          rating: selectedRating,
          praiseTags: selectedTags,
          comment,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || "Failed to submit review");
      }
      setSubmitted(true);
      setTimeout(() => {
        window.location.href = "/partner";
      }, 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setLoading(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.5 }}
      className="h-dvh w-full bg-zinc-950 flex flex-col overflow-y-auto"
    >
      <div className="flex-1 flex flex-col items-center justify-center px-6 py-12">
        <motion.div
          initial={{ scale: 0.5, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
          className="mb-8"
        >
          <div className="w-32 h-32 rounded-full bg-emerald-400/10 flex items-center justify-center">
            <div className="w-24 h-24 rounded-full bg-emerald-400/20 flex items-center justify-center">
              <CheckCircle2 size={52} className="text-emerald-400" />
            </div>
          </div>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.2, duration: 0.5 }}
          className="w-full max-w-sm"
        >
          <p className="text-zinc-400 text-xs uppercase tracking-[0.25em] font-semibold text-center mb-2">
            Trip Complete
          </p>
          <h1 className="text-white text-3xl font-black text-center mb-1">
            Ride Completed!
          </h1>
          <p className="text-zinc-500 text-sm text-center mb-8">
            You have successfully dropped the customer.
          </p>

          <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-5 mb-3">
            <p className="text-zinc-500 text-[10px] uppercase tracking-widest font-semibold mb-1 text-center">
              Trip fare
            </p>
            <p className="text-white text-5xl font-black flex items-center justify-center gap-1 mb-4">
              <IndianRupee size={30} strokeWidth={2.5} /> {booking.fare}
            </p>
            <div className="flex items-center justify-between text-xs border-t border-zinc-800 pt-3">
              <span className="text-zinc-500">Payment Status</span>
              <span
                className={`px-2.5 py-1 rounded-full font-semibold text-[11px] ${getPaymentSummary(booking).cls}`}
              >
                {getPaymentSummary(booking).label}
              </span>
            </div>
          </div>

          {booking.partnerAmount != null && (booking.partnerAmount > 0 || booking.fare === 0) && <p className="mb-4 rounded-xl bg-emerald-950 p-4 text-center text-emerald-200">
            Your earnings · ₹{booking.partnerAmount.toFixed(2)}
          </p>}
          {booking.user && (
            <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-4 flex items-center gap-3 mb-3">
              <div className="w-10 h-10 rounded-xl bg-zinc-800 flex items-center justify-center shrink-0">
                <User2 size={20} className="text-zinc-400" />
              </div>
              <div>
                <p className="text-zinc-500 text-[10px] uppercase tracking-wider font-semibold">
                  Customer
                </p>
                <p className="text-white text-sm font-bold">
                  {booking.user?.name || "Customer"}
                </p>
              </div>
            </div>
          )}

          <div className="bg-zinc-900 border border-zinc-800 rounded-2xl overflow-hidden mb-6">
            <div className="flex gap-3 p-4 border-b border-zinc-800">
              <div className="flex flex-col items-center shrink-0 pt-1">
                <div className="w-2.5 h-2.5 rounded-full bg-zinc-500 border-2 border-zinc-900" />
                <div className="w-px bg-zinc-700 mt-1" style={{ height: 18 }} />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-[10px] font-bold text-zinc-600 uppercase tracking-wider mb-0.5">
                  Pickup
                </p>
                <p className="text-sm text-zinc-300 leading-snug">
                  {booking.pickupAddress || "—"}
                </p>
              </div>
            </div>
            <div className="flex gap-3 p-4">
              <div className="shrink-0 pt-1">
                <div className="w-2.5 h-2.5 rounded-sm bg-emerald-400 border-2 border-zinc-900" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-[10px] font-bold text-zinc-600 uppercase tracking-wider mb-0.5">
                  Drop
                </p>
                <p className="text-sm text-zinc-300 leading-snug">
                  {booking.dropAddress || "—"}
                </p>
              </div>
            </div>
          </div>

          {/* Rate Passenger Card */}
          <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-5 mb-4">
            <p className="text-zinc-400 text-sm font-semibold text-center mb-3">
              How was passenger {booking.user?.name || "Customer"}?
            </p>

            {/* Stars Selector */}
            <div 
              className="flex justify-center gap-2 mb-4"
              onMouseLeave={() => setHoveredRating(0)}
            >
              {[1, 2, 3, 4, 5].map((n) => {
                const active = (hoveredRating || selectedRating) >= n;
                return (
                  <button
                    key={n}
                    type="button"
                    onMouseEnter={() => !submitted && setHoveredRating(n)}
                    onClick={() => !submitted && setSelectedRating(n)}
                    className={`w-12 h-12 rounded-xl flex items-center justify-center transition-all duration-200 ${
                      active
                        ? "bg-amber-400/10 border-2 border-amber-400 text-amber-400 shadow-[0_0_15px_rgba(251,191,36,0.15)] scale-105"
                        : "bg-zinc-800/50 border-2 border-transparent text-zinc-600 hover:text-zinc-400 hover:bg-zinc-800 hover:scale-102"
                    }`}
                  >
                    <Star size={24} className={active ? "fill-amber-400" : ""} />
                  </button>
                );
              })}
            </div>

            <AnimatePresence>
              {selectedRating > 0 && !submitted && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  exit={{ opacity: 0, height: 0 }}
                  className="overflow-hidden space-y-4 pt-2"
                >
                  {/* Praise Tags */}
                  <div className="space-y-2">
                    <p className="text-zinc-500 text-[10px] uppercase tracking-wider font-semibold text-center">
                      Quick Praise Tags
                    </p>
                    <div className="flex flex-wrap justify-center gap-1.5">
                      {PASSENGER_PRAISE_TAGS.map((tag) => {
                        const isSelected = selectedTags.includes(tag);
                        return (
                          <button
                            key={tag}
                            type="button"
                            onClick={() => toggleTag(tag)}
                            className={`text-xs font-bold px-3 py-1.5 rounded-full border transition-all duration-200 ${
                              isSelected
                                ? "bg-amber-400/20 border-amber-400 text-amber-300 shadow-[0_0_10px_rgba(251,191,36,0.1)]"
                                : "bg-zinc-800/40 border-zinc-800 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-300"
                            }`}
                          >
                            {tag}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Feedback Comment */}
                  <div className="space-y-1.5">
                    <textarea
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                      placeholder="Share a comment about the passenger (optional)..."
                      rows={3}
                      className="w-full bg-zinc-950/60 border border-zinc-800 rounded-xl px-3.5 py-2.5 text-xs text-zinc-300 placeholder-zinc-600 focus:outline-none focus:border-zinc-700 focus:ring-1 focus:ring-zinc-700 resize-none transition-colors"
                    />
                  </div>

                  {/* Error display */}
                  {error && (
                    <p className="text-red-500 text-xs text-center font-medium">
                      {error}
                    </p>
                  )}

                  {/* Submit Button */}
                  <button
                    type="button"
                    onClick={handleSubmitReview}
                    disabled={loading}
                    className="w-full bg-white text-zinc-900 py-3 rounded-xl text-sm font-bold hover:bg-zinc-100 transition-colors flex items-center justify-center gap-2"
                  >
                    {loading ? (
                      <div className="w-5 h-5 rounded-full border-2 border-zinc-900 border-t-transparent animate-spin" />
                    ) : (
                      "Submit Review"
                    )}
                  </button>
                </motion.div>
              )}

              {submitted && (
                <motion.div
                  initial={{ opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  className="flex flex-col items-center justify-center gap-1.5 py-4"
                >
                  <div className="w-10 h-10 rounded-full bg-emerald-500/10 flex items-center justify-center mb-1">
                    <CheckCircle2 size={20} className="text-emerald-400" />
                  </div>
                  <p className="text-emerald-400 text-sm font-bold">
                    Review Submitted!
                  </p>
                  <p className="text-zinc-500 text-[11px] text-center max-w-xs">
                    Redirecting you to the dashboard...
                  </p>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <motion.button
            whileTap={{ scale: 0.97 }}
            onClick={() => (window.location.href = "/partner")}
            className="w-full border border-zinc-700 text-zinc-400 py-4 rounded-2xl text-sm font-semibold hover:bg-zinc-900 hover:text-white transition-all duration-200"
          >
            Back to Dashboard
          </motion.button>
        </motion.div>
      </div>
    </motion.div>
  );
}

/* ══════════════════════════════════════════════════════════════════════
   FAILED FULL SCREEN (cancelled / rejected / expired)
══════════════════════════════════════════════════════════════════════ */
function FailedScreen({
  booking,
  status,
  cfg,
}: {
  booking: IBooking;
  status: BookingStatus;
  cfg: { label: string; sublabel: string; dot: string };
}) {
  const isExpired = status === "expired";
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.5 }}
      className="h-dvh w-full bg-zinc-950 flex flex-col items-center justify-center px-6"
    >
      <motion.div
        initial={{ scale: 0.5, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
        className="mb-8"
      >
        <div
          className={`w-28 h-28 rounded-full flex items-center justify-center ${isExpired ? "bg-orange-400/10" : "bg-red-400/10"}`}
        >
          <div
            className={`w-20 h-20 rounded-full flex items-center justify-center ${isExpired ? "bg-orange-400/20" : "bg-red-400/20"}`}
          >
            {isExpired ? (
              <AlertCircle size={44} className="text-orange-400" />
            ) : (
              <XCircle size={44} className="text-red-400" />
            )}
          </div>
        </div>
      </motion.div>

      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.2, duration: 0.5 }}
        className="w-full max-w-sm text-center"
      >
        <h1 className="text-white text-2xl font-black mb-2">{cfg.label}</h1>
        <p className="text-zinc-500 text-sm mb-8">{cfg.sublabel}</p>

        {booking.user && (
          <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-4 flex items-center gap-3 mb-4 text-left">
            <div className="w-10 h-10 rounded-xl bg-zinc-800 flex items-center justify-center shrink-o">
              <User2 size={18} className="text-zinc-400" />
            </div>
            <div>
              <p className="text-zinc-500 text-[10px] uppercase tracking-wider font-semibold">
                Customer
              </p>
              <p className="text-white text-sm font-bold">
                {booking.user?.name || "Customer"}
              </p>
            </div>
          </div>
        )}

        <div className="bg-zinc-900 border border-zinc-800 rounded-2xl overflow-hidden mb-6 text-left">
          <div className="flex gap-3 p-4 border-b border-zinc-800">
            <div className="flex flex-col items-center shrink-o pt-1">
              <div className="w-2.5 h-2.5 rounded-full bg-zinc-600" />
              <div className="w-px bg-zinc-700 mt-1" style={{ height: 18 }} />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-[10px] font-bold text-zinc-600 uppercase tracking-wider mb-0.5">
                Pickup
              </p>
              <p className="text-sm text-zinc-300 leading-snug">
                {booking.pickupAddress || "—"}
              </p>
            </div>
          </div>
          <div className="flex gap-3 p-4">
            <div className="shrink-o pt-1">
              <div className="w-2.5 h-2.5 rounded-sm bg-zinc-600" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-[10px] font-bold text-zinc-600 uppercase tracking-wider mb-0.5">
                Drop
              </p>
              <p className="text-sm text-zinc-300 leading-snug">
                {booking.dropAddress || "—"}
              </p>
            </div>
          </div>
        </div>

        <motion.button
          whileTap={{ scale: 0.97 }}
          onClick={() => (window.location.href = "/partner")}
          className="w-full bg-white text-zinc-900 py-4 rounded-2xl text-sm font-bold hover:bg-zinc-100 transition-colors"
        >
          Back to Dashboard
        </motion.button>
      </motion.div>
    </motion.div>
  );
}
