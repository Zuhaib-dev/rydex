"use client";

import Link from "next/link";
import { useSession } from "next-auth/react";
import { useState } from "react";
import useSWR from "swr";
import { PageHead, Panel } from "@/components/partner/shared";
import { money, type summarizeTrips } from "@/lib/settlement";

type Totals = ReturnType<typeof summarizeTrips>;
type Performance = {
  totals: Totals;
  daily: (Totals & { date: string })[];
  rating: number | null;
  reviews: number;
};

export default function Analytics() {
  const id = useSession().data?.user.id;
  const [days, setDays] = useState(14);
  const [metric, setMetric] = useState<"earned" | "trips">("earned");
  const [date, setDate] = useState("");
  const { data, error, mutate } = useSWR<Performance>(id ? ["performance", id, days] : null, async () => {
    const res = await fetch("/api/partner/performance?days=" + days, { cache: "no-store" });
    if (!res.ok) throw new Error();
    return res.json();
  }, { refreshInterval: 60000 });
  const t = data?.totals;
  const selected = data?.daily.find(d => d.date === date) ?? data?.daily.at(-1);
  const peak = Math.max(1, ...(data?.daily.map(d => d[metric]) ?? []));
  const count = t ? t.trips - t.exceptions : 0;
  return <div className="space-y-5">
    <PageHead code="IST" title="Earnings" subtitle="Completed trips including today"/>
    <div className="flex gap-2">
      {[7, 14, 30].map(n => <button key={n} aria-pressed={days === n}
        onClick={() => { setDays(n); setDate(""); }}
        className="min-h-11 rounded-full border px-4 text-sm font-semibold aria-pressed:bg-zinc-900 aria-pressed:text-white">{n} days</button>)}
    </div>
    {error ? <button className="min-h-11 underline" onClick={() => mutate()}>Could not load earnings · Retry</button>
      : !t || !data || !selected ? <p role="status">Loading earnings…</p> : <>
      <section className="rounded-2xl bg-zinc-950 p-5 text-white">
        <p className="text-sm text-zinc-300">Earnings after commission</p>
        <h2 className="my-2 text-3xl font-bold tabular-nums">{money(t.earned)}</h2>
        <p className="text-sm">{money(t.gross)} fares · {money(t.commission)} commission</p>
        <div className="mt-4 grid grid-cols-2 gap-2 border-t border-white/20 pt-4 text-sm">
          <p>Cash collected<br/><strong>{money(t.cash)}</strong></p>
          <p>{t.net < 0 ? "Cash commission due" : "Earnings less cash"}<br/><strong>{money(Math.abs(t.net))}</strong></p>
        </div>
        <p className="mt-3 text-xs text-zinc-400">These totals include previously settled trips.</p>
      </section>
      {t.exceptions > 0 && <p role="alert">{t.exceptions} trips excluded from amounts pending reconciliation.</p>}
      <dl className="grid grid-cols-3 gap-2 text-xs">
        {Object.entries({ Trips: t.trips, "Per trip": count ? money(Math.round(t.earned / count)) : "—",
          "Lifetime rating": data.rating == null ? "—" : data.rating.toFixed(2) + " (" + data.reviews + ")" })
          .map(([label, value]) => <div className="rounded-xl border p-3" key={label}><dt>{label}</dt>
            <dd className="mt-2 break-words text-base font-bold">{value}</dd></div>)}
      </dl>
      <Panel title="Daily performance" code="IST">
        <select aria-label="Chart metric" value={metric} className="min-h-11 rounded-lg border bg-background px-3"
          onChange={e => setMetric(e.target.value === "trips" ? "trips" : "earned")}>
          <option value="earned">Earnings</option><option value="trips">Trips</option>
        </select>
        {!t.trips && <p className="mt-3 text-sm">No completed trips in this period.</p>}
        <div className="mt-4 flex h-36 items-end overflow-x-auto" dir="rtl">
          {[...data.daily].reverse().map(d => <button dir="ltr" key={d.date} onClick={() => setDate(d.date)}
            aria-pressed={d.date === selected.date} aria-label={d.date + ", " + money(d.earned) + ", " + d.trips + " trips"}
            className="flex h-full min-w-8 flex-1 flex-col justify-end gap-2 px-1 text-xs">
            <span className={d.date === selected.date ? "w-full rounded-t bg-emerald-600" : "w-full rounded-t bg-zinc-400"}
              style={{ height: Math.max(2, d[metric] / peak * 110) }}/>
            {d.date.slice(-2)}
          </button>)}
        </div>
        <div aria-live="polite" className="mt-4 border-t pt-4 text-sm">
          <strong>{selected.date} · {selected.trips} trips · {money(selected.earned)} earned</strong>
          <p>{money(selected.cash)} cash collected · {money(selected.commission)} commission</p>
          <Link className="inline-flex min-h-11 items-center font-bold underline" href={"/partner/settlements?day=" + selected.date}>View daily statement →</Link>
        </div>
      </Panel>
    </>}
  </div>;
}
