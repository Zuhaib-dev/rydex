"use client";

import useSWR from "swr";
import { useState } from "react";
import Link from "next/link";

type Queue = {
  alerts: { _id: string; status: string; user: string; driver: string; sosTriggeredAt: string }[];
  reports: { _id: string; reporter: string; booking: string; category: string; details: string; createdAt: string }[];
};
const path = "/api/ride-reports";
async function load(): Promise<Queue> {
  const res = await fetch(path, { cache: "no-store" });
  if (!res.ok) throw new Error();
  return res.json();
}

export default function Reports() {
  const { data, error, mutate } = useSWR(path, load, { refreshInterval: 10000 });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function close(id: string, resolution?: string, at?: string) {
    if (!resolution && !confirm("Confirm this SOS has been handled and clear the alert?")) return;
    setBusy(true);
    setMessage("");
    try {
      const res = await fetch(resolution ? path : "/api/admin/bookings/" + id + "/resolve-sos", {
        method: resolution ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(resolution ? { id, resolution } : { at }),
      });
      if (!res.ok) throw new Error();
      await mutate();
    } catch {
      setMessage("Could not confirm resolution. Refresh the queue and try again.");
    } finally {
      setBusy(false);
    }
  }

  return <main className="mx-auto max-w-3xl space-y-4 p-5">
    <Link className="text-sm underline" href="/admin/tower">← Control tower</Link>
    <h1 className="text-3xl font-bold">Ride safety &amp; reports</h1>
    <p role="status">{error ? "Queue unavailable. Check your connection and permissions." : !data ? "Loading…" : message}</p>
    <h2 className="font-bold">Unresolved SOS</h2>
    {data?.alerts.length === 0 && <p>No open alerts</p>}
    {data?.alerts.map(alert => <article key={alert._id} className="space-y-2 rounded-xl bg-red-50 p-4 text-sm text-red-950">
      <strong>SOS · {new Date(alert.sosTriggeredAt).toLocaleString()}</strong>
      <p>Ride {alert._id} · {alert.status}</p>
      <p>Rider {alert.user}<br/>Driver {alert.driver}</p>
      <button className="rounded-xl bg-red-700 p-3 font-bold text-white" disabled={busy} onClick={() => close(alert._id, undefined, alert.sosTriggeredAt)}>Resolve SOS</button>
    </article>)}
    <h2 className="font-bold">Open reports</h2>
    {data?.reports.length === 0 && <p>No open reports</p>}
    {data?.reports.map(r => <form key={r._id} className="space-y-3 rounded-xl border p-4 text-sm"
      onSubmit={e => { e.preventDefault(); const note = String(new FormData(e.currentTarget).get("note")).trim(); if (note) void close(r._id, note); }}>
      <strong className="capitalize">{r.category} · {new Date(r.createdAt).toLocaleString()}</strong>
      <p>Ride {r.booking}<br/>Reporter {r.reporter}</p>
      <p className="whitespace-pre-wrap break-words">{r.details}</p>
      <textarea className="block w-full rounded-xl border p-3" name="note" placeholder="Record how this was handled" aria-label="Resolution" maxLength={600} required />
      <button className="rounded-xl bg-zinc-900 p-3 font-bold text-white" disabled={busy}>Close report</button>
    </form>)}
  </main>;
}
