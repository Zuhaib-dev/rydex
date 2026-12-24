"use client";

import { useSearchParams } from "next/navigation";
import {Suspense, useState} from "react";
import useSWR from "swr";
import {useSession} from "next-auth/react";
import {money,type TripEntry,type summarizeTrips} from "@/lib/settlement";
import TripStatement from "@/components/TripStatement";
import {PageHead,Panel} from "@/components/partner/shared";

type Statement={rows:TripEntry[];totals:ReturnType<typeof summarizeTrips>;closed:boolean;
  request?:{status:string;reference?:string;reason?:string;net:number}};
export default function Settlements(){
  return <Suspense fallback={<p>Loading statement…</p>}><StatementPage /></Suspense>;
}
function StatementPage(){
  const requested = useSearchParams().get("day");
  const today=new Date(Date.now()+19800000).toISOString().slice(0,10);
  const [day,setDay]=useState(requested && /^\d{4}-\d{2}-\d{2}$/.test(requested) && requested <= today ? requested : today);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState("");
  const id=useSession().data?.user.id;
  const {data,error,mutate}=useSWR<Statement>(id && day ? ["settlements",id,day]:null,async()=>{
    const res=await fetch("/api/settlements?day="+day,{cache:"no-store"});
    if(!res.ok)throw new Error();
    return res.json();
  },{refreshInterval:30000});
  const t=data?.totals;
  async function submit(){
    setBusy(true);
    setNotice("");
    try{
      const res=await fetch("/api/settlements",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"request",day})});
      if(!res.ok)setNotice((await res.json()).error);
      await mutate();
    }catch{setNotice("Could not confirm. Refresh the day before trying again.");}
    finally{setBusy(false);}
  }
  return <div className="space-y-5">
    <PageHead code="IST" title="Settlements" subtitle="Daily trip earnings and cash reconciliation"/>
    <label className="flex flex-wrap items-center gap-3 text-sm font-bold">Statement date
      <input type="date" disabled={busy} value={day} max={today} onChange={e=>{setDay(e.target.value);setNotice("");}} className="min-h-11 rounded-lg border px-3"/>
    </label>
    {error?<button onClick={()=>mutate()}>Statement unavailable · Retry</button>:!data||!t?<p>{day?"Loading trips…":"Select a date"}</p>:<>
      <div className="rounded-2xl bg-zinc-950 p-5 text-white">
        <div className="text-sm">{t.net<0?"Cash commission due": "Earnings after cash collected"}</div>
        <p className="my-2 text-3xl font-bold">{money(Math.abs(t.net))}</p>
        <p className="text-xs leading-5 text-zinc-300">{money(t.earned)} earned · {money(t.cash)} cash fares · {money(t.commission)} commission</p>
        {t.exceptions>0 && <p className="text-amber-200">{t.exceptions} trip(s) excluded pending reconciliation.</p>}
        {data.request?<p role="status" className="mt-4 text-sm">Review · {data.request.status} · {money(Math.abs(data.request.net))} {data.request.reference} {data.request.reason}</p>:
          !data.closed?<p className="mt-3 text-sm">Request review after midnight IST.</p>:
          !!t.net && !t.exceptions && <button disabled={busy} onClick={submit} className="mt-4 min-h-11 rounded-xl bg-emerald-300 px-4 font-bold text-black">{busy?"Submitting…":t.net>0?"Request payout review":"Request cash reconciliation"}</button>}
        {notice && <p role="alert">{notice}</p>}
      </div>
      <Panel code={String(t.trips)} title="Completed trips"><TripStatement rows={data.rows}/></Panel>
    </>}
  </div>;
}
