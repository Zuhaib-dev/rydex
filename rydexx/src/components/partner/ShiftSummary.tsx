"use client";

import Link from "next/link";
import { useSession } from "next-auth/react";
import useSWR from "swr";
import { ArrowUpRight } from "lucide-react";

type Shift = {
  earned: number;
  trips: number;
  cash: number;
  approved: boolean;
  vehicle: {vehicleNumber: string; vehicleModel: string; type: string} | null;
};

export function useDriverShift() {
  const { data } = useSession();
  return useSWR<Shift>(data?.user.role === "partner" ? ["/api/partner/shift", data.user.id] : null,
    async ([url]: [string,string]) => {
      const response = await fetch(url, {cache:"no-store"});
      if (!response.ok) throw new Error("Shift unavailable");
      return response.json();
    }, {refreshInterval:60000, revalidateOnMount:true});
}

export default function ShiftSummary() {
  const {data, error, mutate} = useDriverShift();
  return <section className="rounded-2xl border border-zinc-200 bg-white p-4 text-zinc-950">
    <div className="flex items-center justify-between">
      <h2 className="text-sm font-bold">Today <span className="font-normal text-zinc-500">· IST</span></h2>
      <Link className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-800" href="/partner/settlements">Settlements <ArrowUpRight size={14}/></Link>
    </div>
    {error ? <button className="min-h-11 text-sm" onClick={() => void mutate()}>Couldn’t load totals · Retry</button> :
    <dl className="mt-3 grid grid-cols-[1fr_0.7fr_1fr] gap-2 text-xs text-zinc-600">
      {[["Earnings",data && "₹"+data.earned.toLocaleString("en-IN")],["Trips",data?.trips],["Cash fares",data && "₹"+data.cash.toLocaleString("en-IN")]].map(([title,value]) =>
        <div key={title}><dt>{title}</dt><dd className="mt-1 break-words text-lg font-bold tabular-nums text-zinc-950">{value ?? "—"}</dd></div>)}
    </dl>}
  </section>;
}
