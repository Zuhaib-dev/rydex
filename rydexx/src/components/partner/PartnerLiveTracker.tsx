"use client";

import { useSession, signOut } from "next-auth/react";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { mutate } from "swr";
import { triggerHapticFeedback, playNotificationSound } from "@/lib/chatEffects";
import { getSocket } from "@/lib/socket";

import { cadence, gpsPoint, separation, usableFix, type Point } from "@/lib/gps";
import { useDriverAvailability } from "@/hooks/useDriverAvailability";
import { useSharedLocation } from "@/hooks/useSharedLocation";

type Presence = "connecting" | "online" | "offline" | "unavailable";
const DriverPresence = createContext<Presence>("connecting");
export const useDriverPresence = () => useContext(DriverPresence);

const SetActiveRide = createContext<(value: boolean) => void>(() => {});

export function useActiveRideTracking(active: boolean) {
  const setActive = useContext(SetActiveRide);
  useEffect(() => {
    if (!active) return;
    setActive(true);
    return () => setActive(false);
  }, [active, setActive]);
}

/**
 * Keeps partner GPS + availability synced on every partner route.
 * Mount via app/partner/layout.tsx (not only the home dashboard).
 */
export default function PartnerLiveTracker({ children }: { children: React.ReactNode }) {
  const { data: session, status } = useSession();
  const driverId = status === "authenticated" && session.user.role === "partner" ? session.user.id : undefined;
  const { online } = useDriverAvailability(driverId);
  const [presence, setPresence] = useState<Presence>("connecting");
  const [active, setActive] = useState(false);
  const { position, error, speedKmh, headingDegrees } = useSharedLocation(Boolean(driverId && (online || active)));
  const latest = useRef({ position, speedKmh, headingDegrees });
  const send = useRef<(() => void) | null>(null);
  useEffect(() => {
    latest.current = { position, speedKmh, headingDegrees };
    send.current?.();
  }, [position, speedKmh, headingDegrees]);

  useEffect(() => {
    if (!driverId) return;
    const socket = getSocket();
    let sent: Point | null = null;
    let ready = false;
    let disposed = false;
    const publish = () => {
      const { position, speedKmh, headingDegrees } = latest.current;
      if (!ready || !socket.connected || !position || (!active && !online)) return;
      const fix = gpsPoint(position);
      if (!usableFix(fix, sent, Date.now())) return;
      if (sent && fix.at - sent.at < cadence(active, speedKmh, separation(sent, fix))) return;
      socket.volatile.emit("update-location", { ...fix, speedKmh, heading: headingDegrees });
      sent = fix;
    };
    send.current = publish;
    let generation = 0;
    const disconnect = () => {
      generation++;
      ready = false;
      setPresence("connecting");
    };
    const identify = () => {
      const attempt = ++generation;
      ready = false;
      sent = null;
      socket.emit("identity", driverId);
      socket.timeout(5000).emit("partner-availability", { available: online }, (err: Error | null, approved: boolean) => {
        if (disposed || generation !== attempt) return;
        if (err || !approved) {
          setPresence("unavailable");
          return;
        }
        setPresence(online ? "online" : "offline");
        ready = true;
        publish();
      });
    };
    if (socket.connected) identify();
    socket.on("connect", identify);
    socket.on("disconnect", disconnect);

    const handleAdminAction = (data: { action: string }) => {
      if (data.action === "ping") {
        playNotificationSound("request");
        triggerHapticFeedback();
        toast.custom(
          (t) => (
            <div className={`bg-blue-600 text-white px-6 py-4 shadow-xl rounded-2xl flex items-center gap-3 ${t.visible ? 'animate-enter' : 'animate-leave'}`}>
              <span className="text-2xl">📡</span>
              <div>
                <p className="font-bold text-sm">Tower Ping</p>
                <p className="text-xs opacity-90">Admin is requesting your attention.</p>
              </div>
            </div>
          ),
          { duration: 8000 }
        );
      } else if (data.action === "logout") {
        signOut({ callbackUrl: "/auth/signin" });
      }
    };

    socket.on("admin-action", handleAdminAction);

    const handleNewBooking = () => {
      // The partner is notified immediately by Socket.IO; revalidate both the
      // navigation badge and the open request list without waiting for polling.
      void mutate("/api/partner/bookings/pending");
    };
    socket.on("new-booking", handleNewBooking);

    const heartbeat = setInterval(() => {
      if (!socket.connected) return;
      if (!ready) identify();
      else if (online) socket.emit("partner-heartbeat");
    }, 15_000);

    return () => {
      disposed = true;
      send.current = null;
      clearInterval(heartbeat);
      socket.off("connect", identify);
      socket.off("disconnect", disconnect);
      socket.off("admin-action", handleAdminAction);
      socket.off("new-booking", handleNewBooking);
    };
  }, [driverId, active, online]);

  useEffect(() => {
    if (error && error.code !== error.POSITION_UNAVAILABLE) {
      console.warn("Partner location unavailable:", error.message);
    }
  }, [error]);

  const confirmed = (presence === "online" && !online) || (presence === "offline" && online)
    ? "connecting" : presence;
  return <DriverPresence.Provider value={confirmed}>
    <SetActiveRide.Provider value={setActive}>{children}</SetActiveRide.Provider>
  </DriverPresence.Provider>;
}
