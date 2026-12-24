"use client";

import { useEffect, useState } from "react";
import { getSocket } from "@/lib/socket";

import type { VehicleArea } from "@/lib/matching/preview";

type Availability<T> = {
  key: string;
  vehicles: T[];
  areas?: VehicleArea[];
  nearbyCount: number;
  searchRadiusKm: number | null;
  error?: string;
};

export function useNearbyVehicles<T>(latitude: number, longitude: number, vehicleType: string, enabled: boolean, passengers = 1) {
  const key = JSON.stringify({ latitude, longitude, vehicleType, passengers });
  const [result, setResult] = useState<Availability<T>>();
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    const socket = getSocket();
    let request: AbortController | undefined;
    let timer: number;
    let dirty = false;
    let retryAt = 0;
    let disposed = false;

    const schedule = (delay: number) => {
      window.clearTimeout(timer);
      if (!disposed && !document.hidden) timer = window.setTimeout(refresh, Math.max(delay, retryAt - Date.now()));
    };
    const refresh = async () => {
      if (disposed || document.hidden) return;
      if (request) { dirty = true; return; }
      const controller = new AbortController();
      request = controller;
      const timeout = window.setTimeout(() => controller.abort(), 10000);
      setRefreshing(true);
      let nextRefresh = 8000;
      let message = "Couldn’t reach the booking service. Check your connection. Retrying…";
      try {
        const response = await fetch("/api/vehicles/nearby", {
          method: "POST", headers: {"Content-Type": "application/json"}, body: key, signal: controller.signal,
        });
        const status = response.status;
        if (status === 429) {
          const seconds = Math.min(120, Math.max(1, Number(response.headers.get("Retry-After")) || 60));
          retryAt = Date.now() + seconds * 1000;
          message = "Too many searches (429). We’ll retry automatically.";
        } else if (status === 401 || response.redirected) {
          message = "Your session expired. Sign in again to check nearby drivers.";
        } else if (status === 403) {
          message = "Search was denied (403). Reopen the booking page and sign in again.";
        } else if (status === 400) {
          message = "The pickup couldn’t be read (400). Edit your trip and select it again.";
        } else {
          message = response.ok ? "Unexpected booking response. Retrying…" :
            "Booking service error (" + status + "). Retrying…";
        }
        if (!response.ok || response.redirected) throw new Error("Search failed");
        const data = await response.json();
        if (!data?.success || !Array.isArray(data.vehicles)) throw new Error("Invalid search response");
        // A driver can come online before this tab joins the nearby socket room.
        // Recheck empty searches even when the transport appears connected.
        nextRefresh = data.vehicles.length ? 30000 : 5000;
        if (!disposed && request === controller) setResult({...data, key});
      } catch {
        if (!disposed && request === controller) {
          if (controller.signal.aborted) message = "Nearby search timed out. Retrying…";
          setResult({key, vehicles: [], nearbyCount: 0, searchRadiusKm: null, error: message});
        }
      } finally {
        window.clearTimeout(timeout);
        if (!disposed && request === controller) {
          request = undefined;
          setRefreshing(false);
          schedule(dirty ? 300 : socket.connected ? nextRefresh : Math.min(nextRefresh, 8000));
          dirty = false;
        }
      }
    };
    const invalidate = () => schedule(250);
    const leave = () => {
      window.clearTimeout(timer);
      request?.abort();
      request = undefined;
      if (socket.connected) socket.emit("leave-nearby");
    };
    const subscribe = () => {
      if (document.hidden) return leave();
      if (socket.connected) socket.emit("watch-nearby", {latitude, longitude});
      schedule(0);
    };
    socket.on("connect", subscribe);
    socket.on("disconnect", invalidate);
    socket.on("driver-availability-updated", invalidate);
    document.addEventListener("visibilitychange", subscribe);
    window.addEventListener("focus", invalidate);
    window.addEventListener("online", invalidate);
    subscribe();
    return () => {
      disposed = true;
      leave();
      socket.off("connect", subscribe);
      socket.off("disconnect", invalidate);
      socket.off("driver-availability-updated", invalidate);
      document.removeEventListener("visibilitychange", subscribe);
      window.removeEventListener("focus", invalidate);
      window.removeEventListener("online", invalidate);
    };
  }, [enabled, key, latitude, longitude]);

  const current = enabled && result?.key === key ? result : null;
  return {
    areas: current?.areas ?? [],
    vehicles: current?.vehicles ?? [], nearbyCount: current?.nearbyCount ?? 0,
    searchRadiusKm: current?.searchRadiusKm, availabilityError: current?.error,
    loading: enabled && !current, refreshingAvailability: refreshing && Boolean(current),
  };
}
