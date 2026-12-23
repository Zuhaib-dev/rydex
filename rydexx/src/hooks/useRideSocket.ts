"use client";

import { useEffect, useState } from "react";
import { usableFix, markerDuration, type Point } from "@/lib/gps";
import { getSocket } from "@/lib/socket";
import type { LatLng } from "@/lib/mapboxRouting";

export type RideSocketStatus =
  | "connecting"
  | "connected"
  | "reconnecting"
  | "disconnected";

type UseRideSocketOptions = {
  bookingId: string | undefined;
  enabled?: boolean;
  initialDriverAt?: string;
  initialDriverLocation?: LatLng | null;
};

/** GPS + connection only. Booking state sync lives in useBookingRealtime. */
export function useRideSocket({
  bookingId,
  enabled = true,
  initialDriverLocation, initialDriverAt,
}: UseRideSocketOptions) {
  const [latestLocation, setLatestLocation] = useState<Point & {
    bookingId: string;
    position: LatLng;
    sequence?: number;
    duration: number;
    speedKmh?: number;
    heading?: number;
  } | null>(null);
  const currentLocation = latestLocation?.bookingId === bookingId ? latestLocation : null;
  const [connectionStatus, setConnectionStatus] = useState<RideSocketStatus>("connecting");
  const [now, setNow] = useState(Date.now);
  const seedAt = Date.parse(initialDriverAt ?? "");
  const seed = initialDriverLocation && usableFix({
    latitude: initialDriverLocation[0], longitude: initialDriverLocation[1], at: seedAt,
  }, null, now) ? initialDriverLocation : null;
  const useSeed = seed && seedAt > (currentLocation?.at ?? 0);
  const lastLocationAt = useSeed ? seedAt : currentLocation?.at ?? null;
  const fresh = enabled && lastLocationAt !== null && now - lastLocationAt < 20000;
  const driverPosition = fresh ? (useSeed ? seed : currentLocation?.position ?? null) : null;

  useEffect(() => {
    if (!bookingId || !enabled) return;

    const socket = getSocket();

    const handleConnect = () => {
      setConnectionStatus("connected");
    };
    const handleDisconnect = () => setConnectionStatus("disconnected");
    const handleReconnect = () => setConnectionStatus("reconnecting");

    const handleDriverLocation = (data: Point & {
      bookingId: string; sequence?: number; speedKmh?: number; heading?: number;
    }) => {
      if (data?.bookingId !== bookingId) return;
      const received = Date.now();
      setLatestLocation(previous => {
        const prev = previous?.bookingId === bookingId ? previous : null;
        if (!usableFix(data, prev, received) || (prev?.sequence != null &&
            data.sequence != null && data.sequence <= prev.sequence)) return previous;
        return {
          ...data, bookingId, position: [data.latitude, data.longitude],
          duration: prev ? markerDuration(data.at - prev.at) : 1000,
          speedKmh: Number.isFinite(data.speedKmh) ? Math.max(0, Math.min(160, data.speedKmh!)) : 0,
          heading: Number.isFinite(data.heading) ? data.heading : prev?.heading,
        };
      });
    };

    if (socket.connected) {
      handleConnect();
    }

    socket.on("connect", handleConnect);
    socket.on("disconnect", handleDisconnect);
    socket.io.on("reconnect_attempt", handleReconnect);
    socket.on("connect_error", handleReconnect);
    socket.on("driver-location", handleDriverLocation);

    return () => {
      socket.off("connect", handleConnect);
      socket.off("disconnect", handleDisconnect);
      socket.io.off("reconnect_attempt", handleReconnect);
      socket.off("connect_error", handleReconnect);
      socket.off("driver-location", handleDriverLocation);
    };
  }, [bookingId, enabled]);

  useEffect(() => {
    if (!enabled) return;
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, [enabled]);

  const isLive = connectionStatus === "connected" && fresh && !useSeed;

  return {
    driverPosition,
    connectionStatus,
    lastLocationAt,
    driverSpeedKmh: isLive ? currentLocation?.speedKmh ?? 0 : 0,
    driverHeading: isLive ? currentLocation?.heading ?? null : null,
    smoothDuration: currentLocation?.duration ?? 1000,
    isLive,
  };
}
