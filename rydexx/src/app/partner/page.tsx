"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useSession } from "next-auth/react";
import { Car, ChevronRight, MapPin, Power, Inbox, History, ChartColumn, UserRound, MapPinned, ScanLine } from "lucide-react";
import { useDriverAvailability } from "@/hooks/useDriverAvailability";
import { retryLocation, useSharedLocation } from "@/hooks/useSharedLocation";
import { useDriverPresence } from "@/components/partner/PartnerLiveTracker";
import ShiftSummary, {useDriverShift} from "@/components/partner/ShiftSummary";

const ShiftMap = dynamic(() => import("@/components/partner/ShiftMap"), {ssr:false});
const links = [
  ["Requests","pending-requests",Inbox], ["History","bookings",History],
  ["Analytics","analytics",ChartColumn], ["Demand","demand",MapPinned],
  ["Vehicles","vehicle",Car], ["Passes","validator",ScanLine],
] as const;

export default function Overview() {
  const {data:session} = useSession();
  const id = session?.user.role === "partner" ? session.user.id : undefined;
  const {online,toggle} = useDriverAvailability(id);
  const presence = useDriverPresence();
  const {data, error:shiftError} = useDriverShift();
  const {position,error,headingDegrees} = useSharedLocation(online);
  const [expanded,setExpanded] = useState(false);
  const point = position?.coords ?? null;
  const ready = online && presence === "online" && point && data?.approved && data.vehicle;
  const hint = !id ? "Checking partner access" : shiftError ? "Couldn’t verify your vehicle" :
    data && !data.approved ? "Partner approval pending" :
    online && !point ? (error?.code === 1 ? "Allow location in browser and device settings, then retry."
      : error?.code === 3 ? "GPS timed out. Check location services and retry."
      : error?.message || "Looking for your location…") :
    presence === "unavailable" ? "Availability could not be confirmed. Retrying…" :
    presence === "connecting" ? "Waiting for server confirmation" :
    !online ? "New requests are paused" : !data?.vehicle ? "Select an approved vehicle" :
    "Listening for nearby requests";
  return <main className="flex h-dvh flex-col overflow-hidden bg-zinc-900 text-zinc-950 lg:flex-row-reverse [&_button]:touch-manipulation">
    <section className="relative isolate min-h-0 min-w-0 flex-1" aria-label="Driver map">
      <ShiftMap point={point} heading={headingDegrees} type={data?.vehicle?.type}/>
      <div className="absolute inset-x-4 top-[max(16px,env(safe-area-inset-top))] flex items-center justify-between">
        <Link href="/partner/pending-requests" aria-label="Ride requests" className="grid size-11 place-items-center rounded-full bg-white shadow"><Inbox size={19}/></Link>
        <span className="flex items-center gap-2 rounded-full bg-zinc-950/95 px-4 py-3 text-xs font-semibold text-white">
          <MapPin size={15} className={point ? "text-emerald-300" : "text-zinc-400"}/>
          {point ? "GPS · ±" + Math.round(point.accuracy) + " m" : online ? error ? "GPS needs attention" : "Finding GPS…" : "Location paused"}
        </span>
        <Link href="/partner/profile" aria-label="Driver profile" className="grid size-11 place-items-center rounded-full bg-white shadow"><UserRound size={20}/></Link>
      </div>
    </section>
    <div className={`relative flex shrink-0 flex-col rounded-t-3xl bg-zinc-50 lg:h-full lg:w-[424px] lg:rounded-none ${expanded ? "h-[80dvh]" : "h-[54dvh]"}`}>
      <button aria-expanded={expanded} onClick={() => setExpanded(!expanded)} className="flex min-h-11 items-center justify-between px-5 text-xs font-bold lg:hidden">
        <span>Driver dashboard</span><span className="text-emerald-800">{expanded ? "More map ↓" : "More details ↑"}</span>
      </button>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 pb-[max(20px,env(safe-area-inset-bottom))] lg:p-6">
        <div className="flex items-center justify-between gap-3 rounded-2xl bg-zinc-950 p-4 text-white">
          <div role="status">
            <h1 className="text-xl font-bold tracking-tight">{ready ? "Online" : presence === "offline" ? "Offline" : "Standby"}</h1>
            <p className="mt-1 text-xs leading-5 text-zinc-300">{hint}</p>
            {online && !point && <button onClick={retryLocation} className="min-h-11 text-sm font-semibold text-emerald-300 underline">Retry GPS</button>}
          </div>
          <button disabled={!id} onClick={toggle} aria-pressed={online}
            className="flex min-h-12 shrink-0 items-center gap-2 rounded-full bg-emerald-300 px-4 text-xs font-bold text-zinc-950 aria-pressed:bg-white">
            <Power size={16}/>{online ? "Go offline" : "Go online"}
          </button>
        </div>
        <ShiftSummary/>
        <Link href="/partner/vehicle" className="flex items-center gap-3 rounded-2xl border border-zinc-200 bg-white p-4">
          <Car size={20}/><div className="flex-1 text-sm font-semibold">{data?.vehicle?.vehicleModel ?? "Manage vehicle"}
          <p className="text-xs font-normal text-zinc-500">{data?.vehicle?.vehicleNumber ?? "Choose an approved vehicle"}</p></div><ChevronRight size={17}/>
        </Link>
        <nav aria-label="Driver tools" className="grid grid-cols-3 gap-2">
          {links.map(([name,path,Icon]) => <Link key={path} href={"/partner/"+path} prefetch={false}
            className="flex min-h-20 flex-col items-center justify-center gap-2 rounded-2xl border border-zinc-200 bg-white text-xs font-semibold">
            <Icon size={19}/>{name}
          </Link>)}
        </nav>
      </div>
    </div>
  </main>;
}
