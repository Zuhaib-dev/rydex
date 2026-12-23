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
  error?: boolean;
};

export function useNearbyVehicles<T>(latitude: number, longitude: number, vehicleType: string, enabled: boolean) {
  const key = JSON.stringify({ latitude, longitude, vehicleType });
  const [result, setResult] = useState<Availability<T>>();
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    const socket = getSocket();
    let request: AbortController | undefined;
    let timer: number;
    let dirty = false;
    let disposed = false;

    const schedule = (delay: number) => {
      window.clearTimeout(timer);
      if (!disposed && !document.hidden) timer = window.setTimeout(refresh, delay);
    };
    const refresh = async () => {
      if (disposed || document.hidden) return;
      if (request) { dirty = true; return; }
      const controller = new AbortController();
      request = controller;
      const timeout = window.setTimeout(() => controller.abort(), 10000);
      setRefreshing(true);
      let nextRefresh = 8000;
      try {
        const response = await fetch("/api/vehicles/nearby", {
          method: "POST", headers: {"Content-Type": "application/json"}, body: key, signal: controller.signal,
        });
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error("Availability unavailable");
        // A driver can come online before this tab joins the nearby socket room.
        // Recheck empty searches even when the transport appears connected.
        nextRefresh = data.vehicles.length ? 30000 : 5000;
        if (!disposed && request === controller) setResult({...data, key});
      } catch {
        if (!disposed && request === controller) {
          setResult({key, vehicles: [], nearbyCount: 0, searchRadiusKm: null, error: true});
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
    subscribe();
    return () => {
      disposed = true;
      leave();
      socket.off("connect", subscribe);
      socket.off("disconnect", invalidate);
      socket.off("driver-availability-updated", invalidate);
      document.removeEventListener("visibilitychange", subscribe);
      window.removeEventListener("focus", invalidate);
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
