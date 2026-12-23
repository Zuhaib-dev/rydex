"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import useSWR from "swr";
import { Check, X } from "lucide-react";
import toast from "react-hot-toast";
import { getSocket } from "@/lib/socket";
import { MATCH_ACCEPT_TIMEOUT_MS } from "@/lib/matching/config";

export type Offer = {
  _id: string; pickupAddress: string; dropAddress: string; driverAssignedAt: string;
  fare: number; passengers?: number; tripDistanceKm?: number; durationMinutes?: number;
  vehicleType: string; notes?: string; scheduledAt?: string;
};

export function useOffers(enabled: boolean) {
  const {data:session} = useSession();
  const id = session?.user.role === "partner" ? session.user.id : undefined;
  const {data,error,mutate,isLoading} = useSWR(enabled && id ? ["offers",id] : null, async () => {
    const response = await fetch("/api/partner/bookings/pending", {cache:"no-store"});
    if (!response.ok) throw new Error("Request list unavailable");
    const result: {bookings:Offer[]; serverTime:number} = await response.json();
    return {offers:result.bookings,received:Date.now(),offset:(result.serverTime ?? Date.now()) - Date.now()};
  }, {refreshInterval:12000,revalidateOnFocus:true});
  useEffect(() => {
    if (!id || !enabled) return;
    const socket = getSocket();
    const refresh = () => {void mutate();};
    socket.on("connect",refresh);
    socket.on("new-booking",refresh);
    socket.on("booking-updated",refresh);
    return () => {
      socket.off("connect",refresh);
      socket.off("new-booking",refresh);
      socket.off("booking-updated",refresh);
    };
  },[id,enabled,mutate]);
  const [now,setNow] = useState(Date.now);
  useEffect(() => {
    if (!data?.offers.length) return;
    const tick = setInterval(() => setNow(Date.now()),500);
    return () => clearInterval(tick);
  },[data]);
  const offset = data?.offset ?? 0;
  const time = Math.max(now, data?.received ?? 0) + offset;
  const offers = (data?.offers ?? []).filter(offer => remaining(offer,time)>0);
  return {offers,now:time,offset,mutate,error,isLoading};
}

export function remaining(offer: Offer, now: number) {
  return Math.max(0, Math.min(MATCH_ACCEPT_TIMEOUT_MS / 1000, Math.ceil((Date.parse(offer.driverAssignedAt) + MATCH_ACCEPT_TIMEOUT_MS - now)/1000)));
}

export const Offers = createContext<ReturnType<typeof useOffers> | null>(null);

export function RequestList() {
  const state = useContext(Offers);
  if (!state) return null;
  const {offers, error, isLoading, mutate} = state;
  if (offers.length) return offers.map(offer => <OfferCard key={offer._id} offer={offer}/>);
  return <div role="status" className="rounded-2xl bg-white p-6 text-center text-sm text-zinc-700">
    {isLoading ? "Checking requests…" : error ? "Couldn’t check requests" : "No open ride requests"}
    <button onClick={() => void mutate()} className="mx-auto block min-h-11 font-bold text-emerald-800">Refresh</button>
  </div>;
}

export function OfferCard({offer}: {offer: Offer}) {
  const state = useContext(Offers);
  const router = useRouter();
  const [action,setAction] = useState("");
  const busy = useRef(false);
  if (!state) return null;
  const {now,offset,mutate} = state;
  const seconds = remaining(offer,now);
  const respond = async (choice:"accept"|"reject") => {
    if (busy.current || !remaining(offer,Date.now()+offset)) return;
    busy.current = true;
    setAction(choice);
    try {
      const response = await fetch("/api/booking/"+offer._id+"/"+choice, {method:"POST",signal:AbortSignal.timeout(12000)});
      if (!response.ok) {
        const result = await response.json();
        toast.error(result.message || "Ride no longer available");
      } else if (choice === "accept") {
        router.push("/partner/active-ride");
      } else toast.success("Request declined");
    } catch {
      toast.error("Couldn’t confirm your response. Checking ride status…");
      if (choice === "accept") {
        const active = await fetch("/api/partner/bookings/active",{cache:"no-store",signal:AbortSignal.timeout(5000)})
          .then(res=>res.ok ? res.json():null).catch(()=>null);
        if (active?._id === offer._id) router.push("/partner/active-ride");
      }
    } finally {
      await mutate().catch(()=>{});
      busy.current = false;
      setAction("");
    }
  };
  return <article className="rounded-3xl border border-zinc-200 bg-white p-5 text-zinc-950 shadow-lg">
    <div className="flex items-center justify-between gap-3">
      <h2 className="text-lg font-bold">{offer.scheduledAt ? "Scheduled ride" : "New ride request"}</h2>
      <span className="rounded-full bg-emerald-100 px-3 py-1 text-sm font-bold tabular-nums text-emerald-900">{seconds}s left</span>
    </div>
    <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-zinc-100">
      <div className="h-full origin-left bg-emerald-600 motion-safe:transition-transform" style={{transform:"scaleX("+seconds*1000/MATCH_ACCEPT_TIMEOUT_MS+")"}}/>
    </div>
    <div className="my-4 space-y-3 break-words text-sm font-semibold">
      <p><span className="block text-xs font-medium text-emerald-800">Pickup</span>{offer.pickupAddress}</p>
      <p><span className="block text-xs font-medium text-zinc-500">Destination</span>{offer.dropAddress}</p>
      {offer.scheduledAt && <p>{new Date(offer.scheduledAt).toLocaleString()}</p>}
      {offer.notes && <p className="font-normal text-zinc-600">{offer.notes}</p>}
    </div>
    <div className="flex items-center justify-between gap-2 text-sm">
      <span className="capitalize">{offer.vehicleType} · {offer.passengers ?? 1} pax
        {offer.tripDistanceKm ? " · "+offer.tripDistanceKm.toFixed(1)+" km" : ""}
        {offer.durationMinutes ? " · "+Math.ceil(offer.durationMinutes)+" min" : ""}</span>
      <strong>Fare ₹{offer.fare}</strong>
    </div>
    <div className="mt-4 flex gap-3">
      <button disabled={!!action || !seconds} onClick={()=>respond("reject")} className="flex min-h-12 items-center justify-center gap-1 rounded-xl bg-zinc-100 px-4 text-sm font-bold disabled:opacity-50"><X size={16}/>Decline</button>
      <button disabled={!!action || !seconds} onClick={()=>respond("accept")} className="flex min-h-12 flex-1 items-center justify-center gap-1 rounded-xl bg-emerald-800 text-sm font-bold text-white disabled:opacity-50"><Check size={17}/>{action ? "Sending…" : "Accept ride"}</button>
    </div>
  </article>;
}
