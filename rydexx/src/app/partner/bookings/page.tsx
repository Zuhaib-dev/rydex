"use client";

import RideSafety from "@/components/RideSafety";

import { motion } from "framer-motion";
import { PageHead, Panel } from "@/components/partner/shared";
import useSWR from "swr";
import { useSession } from "next-auth/react";

type Trip = { _id: string; status: string; createdAt: string; pickupAddress: string; dropAddress: string; fare: number; tripDistanceKm?: number };
import { useState } from "react";
import TripFilter, { TripPages } from "@/components/TripFilter";
const fetcher = async (url: string) => {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error();
  return res.json();
};

function formatTicketId(id: string) {
  if (!id) return "BK-UNKNOWN";
  return "BK-" + id.slice(-4).toUpperCase();
}

function formatShortDate(dateStr: string) {
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return "UNKNOWN";
  
  const months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  const day = d.getDate().toString().padStart(2, '0');
  const month = months[d.getMonth()];
  const hours = d.getHours().toString().padStart(2, '0');
  const minutes = d.getMinutes().toString().padStart(2, '0');
  
  return `${day} ${month} · ${hours}:${minutes}`;
}

export default function Bookings() {
  const [page, setPage] = useState(1);
  const account = useSession().data?.user.id;
  const [group, setGroup] = useState("all");
  const { data, error, mutate } = useSWR(account ? [`/api/partner/bookings?page=${page}&group=${group}`, account] : null, ([url]) => fetcher(url));
  const bookings = data?.bookings || [];
  const isLoading = !data && !error;

  return (
    <div className="space-y-6">
      <PageHead code="BKG / 02" title="My Bookings" subtitle={`Ledger of dispatched trips · ${data?.pagination?.total || 0} total tickets`} />
      <TripFilter value={group} change={value => { setGroup(value); setPage(1); }} />
        {error && <button onClick={() => mutate()} className="min-h-11 text-sm underline">Could not load trips · Retry</button>}
        <Panel code="LOG / 02" title="Booking Ledger">
        <div className="hidden md:block">
          <div className="hairline-b grid grid-cols-[100px_1fr_2fr_80px_100px_120px] gap-3 px-2 py-2 mono text-[9px] tracking-[0.22em] uppercase text-muted-foreground">
            <span>ID</span><span>Date</span><span>Route</span><span>Km</span><span>Fare</span><span>Status</span>
          </div>
          
          {isLoading && (
            <div className="p-8 text-center mono text-[11px] tracking-[0.22em] uppercase text-muted-foreground">
              Loading Ledger...
            </div>
          )}
          
          {!isLoading && !error && bookings.length === 0 && (
            <div className="p-8 text-center mono text-[11px] tracking-[0.22em] uppercase text-muted-foreground">
              No bookings found on record.
            </div>
          )}
          
          {bookings.map((r: Trip, i: number) => (
            <motion.div
              key={r._id}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.04 }}
              className="hairline-b grid grid-cols-[100px_1fr_2fr_80px_100px_120px] gap-3 px-2 py-3 items-center hover:bg-secondary/30 transition-colors"
            >
              <div className="text-[11px]">{formatTicketId(r._id)}<RideSafety id={r._id} /></div>
              <span className="mono text-[11px]">{formatShortDate(r.createdAt)}</span>
              <span className="serif text-[15px] truncate pr-4">{r.pickupAddress?.split(',')[0]} → {r.dropAddress?.split(',')[0]}</span>
              <span className="mono text-[11px]">{r.tripDistanceKm}</span>
              <span className="mono text-[12px] font-bold">₹{r.fare}</span>
              <span className={`mono text-[10px] tracking-[0.2em] uppercase ${r.status === "completed" ? "text-signal" : r.status === "cancelled" ? "text-muted-foreground line-through" : "text-amber-500"}`}>{r.status}</span>
            </motion.div>
          ))}
        </div>
        
        {/* Mobile View */}
        <div className="md:hidden space-y-3">
          {isLoading && (
            <div className="p-8 text-center mono text-[11px] tracking-[0.22em] uppercase text-muted-foreground">
              Loading Ledger...
            </div>
          )}
          {bookings.map((r: Trip, i: number) => (
            <motion.div
              key={r._id}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.04 }}
              className="hairline bg-background p-3 space-y-3"
            >
               <div className="flex items-center justify-between mono text-[10px] tracking-[0.22em] uppercase">
                 <span className="text-signal">{formatTicketId(r._id)}</span>
                 <span className={r.status === "completed" ? "text-signal" : r.status === "cancelled" ? "text-muted-foreground line-through" : "text-amber-500"}>{r.status}</span>
               </div>
               <RideSafety id={r._id} />
               <div className="serif text-[16px] leading-tight">
                 <div>{r.pickupAddress}</div>
                 <div className="text-muted-foreground text-[14px]">↓</div>
                 <div>{r.dropAddress}</div>
               </div>
               <div className="hairline-t pt-3 flex items-center justify-between mono text-[10px] tracking-[0.2em] uppercase">
                 <span className="text-muted-foreground">{formatShortDate(r.createdAt)}</span>
                 <span className="font-bold text-[12px] tracking-normal text-foreground">₹{r.fare}</span>
               </div>
            </motion.div>
          ))}
        </div>
        <TripPages page={page} pages={data?.pagination.pages} change={setPage} />
      </Panel>
    </div>
  );
}
