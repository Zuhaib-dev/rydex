"use client";

import { useEffect, useState } from "react";
import { MATCH_ACCEPT_TIMEOUT_MS, MATCH_RADIUS_TIERS_METERS } from "@/lib/matching/config";

export type MatchUpdate = {
  driverAssignedAt?: string;
  matchRadiusMeters?: number;
  dispatchEtaMinutes?: number;
  searchingMessage?: string;
};

export function mergeMatch(previous: MatchUpdate, next: MatchUpdate): MatchUpdate {
  const before = Date.parse(previous.driverAssignedAt ?? "");
  const after = Date.parse(next.driverAssignedAt ?? "");
  if (after < before) return previous;
  const changed = Number.isFinite(after) && after !== before;
  return {
    driverAssignedAt: next.driverAssignedAt ?? previous.driverAssignedAt,
    matchRadiusMeters: next.matchRadiusMeters ?? previous.matchRadiusMeters,
    dispatchEtaMinutes: next.dispatchEtaMinutes ?? (changed ? undefined : previous.dispatchEtaMinutes),
    searchingMessage: next.searchingMessage ?? (changed ? undefined : previous.searchingMessage),
  };
}

export default function MatchingStatusBanner({match, delayed}: {match: MatchUpdate; delayed: boolean}) {
  const [now, setNow] = useState(Date.now);
  const deadline = Date.parse(match.driverAssignedAt ?? "") + MATCH_ACCEPT_TIMEOUT_MS;
  const seconds = Math.ceil((deadline - now) / 1000);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const waiting = seconds > 0 && !delayed;
  return (
    <div className="w-full space-y-4 rounded-2xl bg-zinc-50 p-5 text-left">
      <p role="status" className="text-sm font-semibold text-zinc-900">
        {delayed ? "Connection interrupted. Checking your request again…" :
          waiting ? match.searchingMessage || "Waiting for a driver to respond" :
          "Checking for a driver update…"}
      </p>
      {waiting && <>
        <div className="flex items-center justify-between gap-2 text-xs text-zinc-600">
          <span>Current offer</span>
          <span className="font-bold tabular-nums">{Math.min(seconds, MATCH_ACCEPT_TIMEOUT_MS / 1000)}s remaining</span>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-zinc-200">
          <div className="h-full origin-left bg-emerald-600 motion-safe:transition-transform"
            style={{transform: "scaleX(" + Math.min(1, seconds * 1000 / MATCH_ACCEPT_TIMEOUT_MS) + ")"}}/>
        </div>
      </>}
      {!!match.matchRadiusMeters && <div className="flex gap-1.5" aria-label="Search radius">
        {MATCH_RADIUS_TIERS_METERS.map(meters => (
          <span key={meters} aria-current={meters === match.matchRadiusMeters ? "step" : undefined}
            className="flex-1 rounded-lg bg-zinc-200 py-2 text-center text-xs font-medium text-zinc-600 aria-[current=step]:bg-emerald-900 aria-[current=step]:text-white">
            {meters / 1000} km
          </span>
        ))}
      </div>}
      <p className="text-xs leading-5 text-zinc-600">
        {waiting && match.dispatchEtaMinutes ? "Estimated pickup in " + match.dispatchEtaMinutes + " min if accepted. " : ""}
        We’ll keep looking if this driver doesn’t respond. You can cancel while we search.
      </p>
    </div>
  );
}
