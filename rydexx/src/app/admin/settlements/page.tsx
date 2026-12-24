"use client";

import {useState} from "react";
import Link from "next/link";
import useSWR from "swr";
import {useSession} from "next-auth/react";
import {money,type TripEntry} from "@/lib/settlement";
import TripStatement from "@/components/TripStatement";

type Entry={_id:string;day:string;driver:{name:string;_id:string}|null;net:number;status:string;rows:TripEntry[]};
export default function Review(){
  const {data:session,status}=useSession();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const {data,error:failure,mutate}=useSWR<Entry[]>(session?.user.role==="admin"?["settlements",session.user.id]:null,async()=>{
    const res=await fetch("/api/settlements",{cache:"no-store"});
    if(!res.ok)throw new Error();
    return (await res.json()).requests;
  },{refreshInterval:30000});
  async function processEntry(entry:Entry,action:string){
    const reason=action==="reject"?window.prompt("Reason for the driver"):undefined;
    const reference=action==="settle"?window.prompt("Enter the completed transfer reference. This only records an existing transfer."):undefined;
    if(reason===null||reference===null||!window.confirm(action+" · "+entry.driver?.name+" · "+entry.day+" · "+money(Math.abs(entry.net))+"?"))return;
    setBusy(true);setError("");
    try{
      const res=await fetch("/api/settlements",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id:entry._id,action,reason,reference})});
      if(!res.ok)setError((await res.json()).error);
      await mutate();
    }catch{setError("Unable to confirm. Refresh before retrying.");}
    finally{setBusy(false);}
  }
  return <main className="mx-auto max-w-3xl space-y-4 px-4 py-8">
    <Link href="/admin/tower">← Control tower</Link>
    <h1 className="text-3xl font-bold">Settlement review</h1>
    <p>Verify trip records and any previous payments before approval. Transfers are handled separately.</p>
    {error && <p role="alert">{error}</p>}
    {failure || (status!=="loading" && session?.user.role!=="admin")?<p>Admin access required or service unavailable.</p>:!data?<p>Loading…</p>:!data.length?<p>No open requests.</p>:data.map(entry=>
      <section key={entry._id} className="rounded-2xl border bg-white p-5 text-zinc-950">
        <strong>{entry.driver?.name ?? "Unavailable driver"} · {entry.day} IST · {entry.status}</strong>
        <p className="break-all text-xs">{entry.driver?._id}</p>
        <h2 className="py-3 text-xl font-bold">{entry.net>0?"Pay driver":"Collect from driver"} · {money(Math.abs(entry.net))}</h2>
        <details><summary className="cursor-pointer">Review {entry.rows.length} trips</summary><TripStatement rows={entry.rows}/></details>
        <div className="mt-3 flex flex-wrap gap-2">{(entry.status==="approved"?["settle"]:["approve","reject"]).map(action=>
          <button key={action} disabled={busy||!entry.driver} onClick={()=>processEntry(entry,action)} className="min-h-11 rounded-lg bg-black px-4 capitalize text-white">{action==="settle"?"Record completed transfer":action}</button>)}</div>
      </section>)}
  </main>;
}
