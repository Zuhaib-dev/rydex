"use client";

import { useSyncExternalStore } from "react";

function subscribe(refresh: () => void) {
  window.addEventListener("storage", refresh);
  window.addEventListener("driver-availability", refresh);
  return () => {
    window.removeEventListener("storage", refresh);
    window.removeEventListener("driver-availability", refresh);
  };
}

export function useDriverAvailability(id?: string) {
  const key = "rydex:available:" + id;
  const online = useSyncExternalStore(subscribe,
    () => Boolean(id) && localStorage.getItem(key) !== "off",
    () => false);
  return { online, toggle() {
    if (!id) return;
    localStorage.setItem(key, online ? "off" : "on");
    window.dispatchEvent(new Event("driver-availability"));
  } };
}
