"use client";

import { useRef, useState } from "react";
import { KeyRound, MapPin } from "lucide-react";
import type { BookingStatus } from "./types";

export function ActionBar({rideId, status, onTransition, onExpand, onRefresh}: {
  rideId: string;
  status: BookingStatus;
  onTransition: (next: "arrived" | "started" | "completed" | "awaiting_payment") => void;
  onExpand: () => void;
  onRefresh: () => void;
}) {
  const drop = status === "started";
  const leg = drop ? "drop" : "pickup";
  const [editing,setEditing] = useState(status === "arrived");
  const [code,setCode] = useState("");
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const inFlight = useRef(false);

  async function submit(action: "send" | "verify") {
    if (inFlight.current || (action === "verify" && !/^\d{4}$/.test(code))) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/partner/bookings/"+action+"-"+leg+"-otp", {
        method:"POST", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({bookingId:rideId,...(action === "verify" ? {otp:code} : {})}),
        signal:AbortSignal.timeout(12000),
      });
      const data = await response.json();
      if (!response.ok || !data.success) {
        setError(data.message || "Please check the ride and try again.");
        if (response.status === 409) onRefresh();
        return;
      }
      setCode("");
      if (action === "send") {
        setEditing(true);
        onExpand();
        if (!drop) onTransition("arrived");
      } else if (drop ? ["completed","awaiting_payment"].includes(data.status) : data.status === "started") {
        onTransition(data.status);
      } else onRefresh();
    } catch {
      setError("Couldn’t confirm the update. Checking the ride again…");
      onRefresh();
    } finally {
      setBusy(false);
      inFlight.current = false;
    }
  }

  return <div className="shrink-0 border-t border-zinc-100 bg-white px-5 pt-3 pb-[max(14px,env(safe-area-inset-bottom))]">
    {error && <p role="alert" className="mb-2 text-sm font-semibold text-rose-700">{error}</p>}
    {editing ? <form onSubmit={event => {event.preventDefault();void submit("verify");}}>
      <label className="block text-sm font-semibold">
        Ask the rider for the {drop ? "drop-off" : "pickup"} code
        <input inputMode="numeric" autoComplete="off" disabled={busy} maxLength={4} value={code}
          onChange={e => setCode(e.target.value.replace(/\D/g,"").slice(0,4))}
          className="my-2 h-12 w-full rounded-xl border border-zinc-300 text-center text-2xl font-bold tracking-[0.5em] text-zinc-950" placeholder="••••"/>
      </label>
      <div className="flex gap-2">
        <button type="button" className="min-h-12 rounded-xl bg-zinc-100 px-4 text-sm font-semibold" disabled={busy} onClick={()=>submit("send")}>Resend</button>
        <button className="min-h-12 flex-1 rounded-xl bg-emerald-800 font-bold text-white disabled:opacity-50" disabled={busy || code.length!==4}>
          {busy ? "Checking…" : drop ? "Verify drop-off" : "Start ride"}
        </button>
      </div>
    </form> : <>
      <button className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-emerald-800 text-sm font-bold text-white disabled:opacity-50"
        disabled={busy} onClick={()=>submit("send")}>
        <MapPin size={16}/>{busy ? "Sending code…" : drop ? "At destination · Send code" : "At pickup · Send code"}
      </button>
      {(drop || error) && <button disabled={busy} onClick={()=>{setEditing(true);setError("");onExpand();}}
        className="flex min-h-11 w-full items-center justify-center gap-2 text-sm font-semibold"><KeyRound size={14}/>Enter existing code</button>}
    </>}
  </div>;
}
