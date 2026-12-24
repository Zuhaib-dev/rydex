"use client";

import { useEffect, useRef, useState } from "react";
import { checkRouteDeviation } from "@/lib/routeDeviation";
import { rideCheckIn } from "@/lib/rideCheckIn";

type Props = {
  id: string;
  active?: boolean;
  triggered?: boolean;
  onAlert?: () => void;
  position?: [number, number] | null;
  route?: GeoJSON.LineString;
};

export default function RideSafety({ id, active, triggered, onAlert, position, route }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [reason, setReason] = useState("");
  const [dismissed, setDismissed] = useState("");
  const sample = useRef<ReturnType<typeof rideCheckIn>["sample"]>(undefined);

  useEffect(() => {
    if (!position) {
      sample.current = undefined;
      setReason("");
      setDismissed("");
      return;
    }
    const offRoute = !!route?.coordinates?.length && route.coordinates.length > 1
      && checkRouteDeviation(position, route, 500);
    const next = rideCheckIn(sample.current, position, offRoute, Date.now());
    sample.current = next.sample;
    setReason(next.reason);
    if (!next.reason) setDismissed("");
  }, [position, route]);

  async function send(report?: FormData) {
    setBusy(true);
    setMessage("");
    try {
      const res = await fetch(report ? "/api/ride-reports" : "/api/booking/" + id + "/sos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: report ? JSON.stringify({ booking: id, ...Object.fromEntries(report) }) : undefined,
        signal: AbortSignal.timeout(10000),
      });
      const result = await res.json();
      if (!res.ok || !result.success) {
        setMessage(report ? result.error || "Report failed. Try again." : "SOS unconfirmed. Call 112 for emergencies.");
        return;
      }
      if (!report) onAlert?.();
      setMessage(report ? "Report saved for review." : "SOS recorded in the Rydex control tower.");
    } catch {
      setMessage(report ? "Report unconfirmed. Check your connection." : "SOS unconfirmed. Call 112 for emergencies.");
    } finally {
      setBusy(false);
    }
  }

  const prompt = reason && reason !== dismissed;
  return <div className="pointer-events-auto shrink-0 normal-case tracking-normal">
    <button type="button" onClick={() => dialog.current?.showModal()}
      className="min-h-11 rounded-full border border-red-200 bg-red-50 px-3 text-xs font-bold text-red-800 shadow-sm">
      {active ? triggered ? "SOS active" : prompt ? "Check in · SOS" : "SOS" : "Report issue"}
    </button>
    <dialog ref={dialog} aria-label="Ride safety" className="m-auto max-h-[90dvh] w-[min(92vw,420px)] overflow-y-auto rounded-3xl bg-white p-5 text-left font-sans text-sm font-normal text-zinc-900 shadow-xl backdrop:bg-black/60">
      <div className="mb-3 flex items-center justify-between">
        <strong className="text-lg">Ride safety</strong>
        <button type="button" onClick={() => dialog.current?.close()} className="min-h-11 px-3 font-bold">Close</button>
      </div>
      {active && <>
        <a className="block rounded-xl bg-red-700 p-3 text-center font-bold text-white" href="tel:112">Call 112 · India emergency</a>
        <p className="my-3">SOS is visible to Rydex, both ride participants and anyone with a live trip link. It does not call emergency services.</p>
        <button type="button" disabled={busy || triggered} onClick={() => send()}
          className="min-h-11 w-full rounded-xl border border-red-700 font-bold text-red-800 disabled:opacity-60">
          {triggered ? "SOS active" : "Send SOS to Rydex"}
        </button>
        {prompt && <div className="mt-3 rounded-xl bg-amber-50 p-3">
          <p>{reason}. Is everything OK?</p>
          <button className="min-h-11 font-bold" type="button" onClick={() => setDismissed(reason)}>Yes, dismiss</button>
        </div>}
      </>}
      <p role="status" className="my-2 font-semibold">{busy ? "Sending…" : message}</p>
      <form className="space-y-3 border-t pt-4" onSubmit={e => { e.preventDefault(); void send(new FormData(e.currentTarget)); }}>
        <strong>Non-emergency report</strong>
        <select name="category" aria-label="Issue type" className="block w-full rounded-lg border p-3">
          <option value="safety">Safety concern</option><option value="fare">Fare dispute</option><option value="cancellation">Cancellation</option>
        </select>
        <textarea className="block w-full rounded-lg border p-3 text-base" name="details" aria-label="Report details" required maxLength={1200} placeholder="Describe what happened" />
        <button disabled={busy} className="w-full rounded-xl bg-zinc-900 p-3 font-bold text-white">Submit report</button>
      </form>
    </dialog>
  </div>;
}
