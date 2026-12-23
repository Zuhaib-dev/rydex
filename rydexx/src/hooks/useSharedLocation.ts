"use client";

import { useEffect, useRef, useState } from "react";

import { gpsPoint, usableFix } from "@/lib/gps";

type LocationIssue = { code: number; message: string };
type Listener = (pos: GeolocationPosition | null, issue: LocationIssue | null) => void;
const listeners = new Set<Listener>();
let position: GeolocationPosition | null = null;
let issue: LocationIssue | null = null;
let stop: (() => void) | undefined;

function notify() {
  listeners.forEach(listener => listener(position, issue));
}

function start() {
  stop?.();
  if (!listeners.size) return;
  const geo = navigator.geolocation;
  if (!geo || window.isSecureContext === false) {
    issue = {code: 0, message: window.isSecureContext === false
      ? "Open this page on HTTPS or localhost to use GPS."
      : "Location is unavailable in this browser."};
    notify();
    return;
  }

  let disposed = false;
  let polling = false;
  let poll: ReturnType<typeof setTimeout>;
  let expiry: ReturnType<typeof setTimeout>;
  const schedule = (delay: number) => {
    clearTimeout(poll);
    poll = setTimeout(() => {
      if (disposed || polling || document.hidden) return;
      polling = true;
      const last = position;
      geo.getCurrentPosition(next => {
        if (disposed) return;
        polling = false;
        accept(next);
        if (last && position === last) schedule(2000);
      }, error => {
        polling = false;
        if (position === last || error.code === 1) fail(error);
      }, {enableHighAccuracy:true, maximumAge:0, timeout:8000});
    }, delay);
  };
  function fail(error: LocationIssue) {
    if (disposed) return;
    issue = error;
    if (error.code === 1) {
      position = null;
      clearTimeout(expiry);
      clearTimeout(poll);
      stop?.();
      stop = undefined;
    } else if (!position) schedule(5000);
    else schedule(2000);
    notify();
  }
  function accept(next: GeolocationPosition) {
    if (disposed) return;
    const fix = gpsPoint(next);
    if (!usableFix(fix, position && gpsPoint(position), Date.now())) {
      if (!position) fail({code: 2, message: fix.accuracy != null && fix.accuracy > 150
        ? "Location accuracy is ±" + Math.ceil(fix.accuracy) + " m. Enable precise location (150 m or better)."
        : "Waiting for a fresh GPS reading."});
      return;
    }
    position = next;
    issue = null;
    clearTimeout(expiry);
    const age = Math.max(0, Date.now() - fix.at);
    // Anchor the fallback to the fix, not the time the watch was registered.
    schedule(Math.max(0, 15000 - age));
    expiry = setTimeout(() => {
      position = null;
      schedule(2000);
      issue ??= {code: 3, message: "Location expired. Waiting for a new reading."};
      notify();
    }, 20000 - age);
    notify();
  }
  function onVisible() {
    if (document.hidden || issue?.code === 1) return;
    // Timers can be frozen while the browser is suspended.
    if (position && !usableFix(gpsPoint(position), null, Date.now())) {
      clearTimeout(expiry);
      position = null;
      notify();
    }
    if (!position || Date.now() - position.timestamp >= 5000) schedule(0);
  }
  const watch = geo.watchPosition(accept, fail, {enableHighAccuracy:true, maximumAge:2000, timeout:15000});
  document.addEventListener("visibilitychange", onVisible);
  stop = () => {
    disposed = true;
    geo.clearWatch(watch);
    clearTimeout(poll);
    clearTimeout(expiry);
    document.removeEventListener("visibilitychange", onVisible);
  };
}

export function retryLocation() {
  if (!listeners.size || position) return;
  issue = null;
  notify();
  start();
}

function subscribeToLocation(listener: Listener) {
  listeners.add(listener);
  listener(position, issue);
  if (listeners.size === 1) start();
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      stop?.();
      stop = undefined;
      position = null;
      issue = null;
    }
  };
}

function distanceMeters(a: GeolocationPosition, b: GeolocationPosition) {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const earthRadiusMeters = 6_371_000;
  const lat1 = radians(a.coords.latitude);
  const lat2 = radians(b.coords.latitude);
  const dLat = lat2 - lat1;
  const dLng = radians(b.coords.longitude - a.coords.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return earthRadiusMeters * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function bearingDegrees(a: GeolocationPosition, b: GeolocationPosition) {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const lat1 = radians(a.coords.latitude);
  const lat2 = radians(b.coords.latitude);
  const dLng = radians(b.coords.longitude - a.coords.longitude);
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

export function useSharedLocation(enabled = true) {
  const [position, setPosition] = useState<GeolocationPosition | null>(null);
  const [error, setError] = useState<LocationIssue | null>(null);
  const [speedKmh, setSpeedKmh] = useState(0);
  const [headingDegreesValue, setHeadingDegreesValue] = useState<number | null>(null);
  const previousPositionRef = useRef<GeolocationPosition | null>(null);
  const speedRef = useRef(0);

  useEffect(() => {
    if (!enabled) return;
    const unsubscribe = subscribeToLocation(
      (next, issue) => {
        setError(next ? null : issue);
        setPosition(next);
        if (!next) {
          previousPositionRef.current = null;
          speedRef.current = 0;
          setSpeedKmh(0);
          setHeadingDegreesValue(null);
          return;
        }

        const previous = previousPositionRef.current;
        const timestamp = next.timestamp || Date.now();
        const previousTimestamp = previous?.timestamp || 0;
        if (previous && timestamp <= previousTimestamp) return;

        const nativeSpeed = next.coords.speed;
        let measuredSpeed = typeof nativeSpeed === "number" && Number.isFinite(nativeSpeed)
          ? nativeSpeed * 3.6
          : null;
        let movedMeters = 0;

        if (previous) {
          const elapsedSeconds = (timestamp - previousTimestamp) / 1000;
          movedMeters = distanceMeters(previous, next);
          if (measuredSpeed === null && elapsedSeconds > 0) {
            const accuracyAllowance = Math.min(
              20,
              (Number.isFinite(previous.coords.accuracy) ? previous.coords.accuracy : 0) / 2 +
                (Number.isFinite(next.coords.accuracy) ? next.coords.accuracy : 0) / 2,
            );
            measuredSpeed = Math.max(0, movedMeters - accuracyAllowance) / elapsedSeconds * 3.6;
          }
        }

        if (measuredSpeed !== null && Number.isFinite(measuredSpeed)) {
          const boundedSpeed = Math.min(160, Math.max(0, measuredSpeed));
          const filteredSpeed = boundedSpeed < 2 ? 0 : speedRef.current + (boundedSpeed - speedRef.current) * 0.4;
          speedRef.current = filteredSpeed;
          setSpeedKmh(filteredSpeed);
        }

        if (typeof next.coords.heading === "number" && Number.isFinite(next.coords.heading) && speedRef.current > 2) {
          setHeadingDegreesValue(next.coords.heading);
        } else if (previous && movedMeters > 4 && speedRef.current > 2) {
          setHeadingDegreesValue(bearingDegrees(previous, next));
        }

        previousPositionRef.current = next;
      },
    );
    return () => {
      unsubscribe();
      setPosition(null);
      setError(null);
    };
  }, [enabled]);

  return { position: enabled ? position : null, error, speedKmh, headingDegrees: headingDegreesValue };
}
