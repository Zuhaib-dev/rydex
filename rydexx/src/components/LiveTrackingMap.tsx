"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Map, { Marker, Source, Layer, useMap } from "react-map-gl/maplibre";
import type { Marker as MapMarker } from "maplibre-gl";
import type { MapRef } from "react-map-gl/maplibre";
import "maplibre-gl/dist/maplibre-gl.css";
import {
  bearingDegrees,
  distanceMeters,
  fetchDrivingRoute,
  routeToGeoJSON,
  type LatLng,
} from "@/lib/mapboxRouting";
import {
  PickupMarker,
  DropMarker,
  DriverMarker,
} from "@/components/ride/RideMapMarkers";
import { useNavigationSimulator } from "@/hooks/useNavigationSimulator";
import { useRealNavigation } from "@/hooks/useRealNavigation";
import {
  LocateFixed,
  Sparkles,
  X,
  ArrowUpLeft,
  ArrowUpRight,
  ArrowUp,
  CheckCircle2,
  VolumeX,
  Volume2,
  Play,
  Pause,
  RotateCcw,
  Gauge,
  Clock,
} from "lucide-react";

import { getMapProps, OLA_MAPS_API_KEY, MAP_PROVIDER } from "@/lib/mapConfig";

export type RideMapPhase = "arriving" | "arrived" | "ongoing" | "completed" | "searching";

type Props = {
  driverLocation: LatLng | null;
  pickupLocation: LatLng;
  dropLocation: LatLng;
  status: RideMapPhase;
  smoothDuration?: number;
  driverSpeedKmh?: number;
  onStats?: (data: {
    distanceToPickup: number;
    durationToPickup: number;
    distanceToDrop: number;
    durationToDrop: number;
  }) => void;
  isDriver?: boolean;
  vehicleType?: string;
  driverHeading?: number | null;
};

function FitRouteBounds({
  points,
  active,
  phase,
}: {
  points: LatLng[];
  active: boolean;
  phase: RideMapPhase;
}) {
  const { current: map } = useMap();
  const fittedRef = useRef<string>("");

  useEffect(() => {
    if (!map || !active || points.length < 2) return;

    // Live GPS points change frequently. Fit once per phase so fitBounds does
    // not fight the follow camera on every location update.
    const key = phase;
    if (fittedRef.current === key) return;
    fittedRef.current = key;

    const lngs = points.map((p) => p[1]);
    const lats = points.map((p) => p[0]);

    map.fitBounds(
      [
        [Math.min(...lngs), Math.min(...lats)],
        [Math.max(...lngs), Math.max(...lats)],
      ],
      {
        padding: { top: 120, bottom: 200, left: 48, right: 48 },
        pitch: phase === "completed" ? 0 : 52,
        bearing: -18,
        duration: 1400,
        maxZoom: 16,
      },
    );
  }, [map, points, active, phase]);

  return null;
}

function FollowDriver({
  position,
  enabled,
}: {
  position: LatLng | null;
  enabled: boolean;
}) {
  const { current: map } = useMap();
  const lastFlyRef = useRef(0);
  const latitude = position?.[0];
  const longitude = position?.[1];

  useEffect(() => {
    if (!map || latitude === undefined || longitude === undefined || !enabled) return;
    const now = Date.now();
    if (now - lastFlyRef.current < 2200) return;
    lastFlyRef.current = now;

    const zoom = Math.max(map.getZoom(), 15.2);
    map.easeTo({
      center: [longitude, latitude],
      zoom,
      pitch: 58,
      duration: 650,
      essential: false,
    });
  }, [map, latitude, longitude, enabled]);

  return null;
}

function AnimatedDriverMarker({
  target,
  durationMs,
  bearing,
  etaMinutes,
  label,
  vehicleType,
}: {
  target: LatLng;
  durationMs: number;
  bearing: number;
  etaMinutes: number;
  label: string;
  vehicleType: string;
}) {
  const targetLatitude = target[0];
  const targetLongitude = target[1];
  const [position] = useState(target);
  const [displayBearing] = useState(bearing);
  const marker = useRef<MapMarker | null>(null);
  const rotation = useRef<HTMLDivElement>(null);
  const positionRef = useRef(position);
  const bearingRef = useRef(bearing);
  const frameRef = useRef<number | null>(null);

  // react-map-gl can reapply its original coordinates on a label rerender.
  useLayoutEffect(() => {
    const [lat, lng] = positionRef.current;
    marker.current?.setLngLat([lng, lat]);
  });

  useEffect(() => {
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    const from = positionRef.current;
    const fromBearing = bearingRef.current;
    const startedAt = performance.now();
    const bearingDelta = ((bearing - fromBearing + 540) % 360) - 180;
    const longitudeDelta = ((targetLongitude - from[1] + 540) % 360) - 180;

    const snap = document.hidden || window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
      distanceMeters(from, [targetLatitude, targetLongitude]) > 300;
    const tick = (now: number) => {
      const t = snap ? 1 : Math.min(1, Math.max(0, now - startedAt) / Math.max(250, durationMs));
      const eased = 1 - (1 - t) ** 2;
      const next: LatLng = [
        from[0] + (targetLatitude - from[0]) * eased,
        from[1] + longitudeDelta * eased,
      ];
      const nextBearing = (fromBearing + bearingDelta * eased + 360) % 360;
      positionRef.current = next;
      bearingRef.current = nextBearing;
      marker.current?.setLngLat([next[1], next[0]]);
      if (rotation.current) rotation.current.style.transform = "rotate(" + nextBearing + "deg)";
      if (t < 1) frameRef.current = requestAnimationFrame(tick);
    };

    if (snap) tick(startedAt);
    else frameRef.current = requestAnimationFrame(tick);
    return () => {
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    };
  }, [targetLatitude, targetLongitude, bearing, durationMs]);

  return (
    <Marker ref={marker} longitude={position[1]} latitude={position[0]} anchor="center">
      <DriverMarker
        rotationRef={rotation}
        bearing={displayBearing}
        etaMinutes={etaMinutes}
        label={label}
        vehicleType={vehicleType}
      />
    </Marker>
  );
}

export default function LiveRideMap({
  driverLocation,
  pickupLocation,
  dropLocation,
  status,
  smoothDuration = 1000,
  driverSpeedKmh,
  onStats,
  isDriver = false,
  vehicleType = "car",
  driverHeading,
}: Props) {
  const mapRef = useRef<MapRef | null>(null);
  const [exploring, setExploring] = useState(false);
  const [mapLoaded, setMapLoaded] = useState(false);
  const [routePD, setRoutePD] = useState<GeoJSON.Feature | null>(null);
  const [routeActive, setRouteActive] = useState<GeoJSON.Feature | null>(null);
  const [activeRoutePhase, setActiveRoutePhase] = useState<RideMapPhase | null>(null);
  const [activeRouteSteps, setActiveRouteSteps] = useState<NonNullable<Awaited<ReturnType<typeof fetchDrivingRoute>>>["navigationSteps"]>([]);
  const [leg, setLeg] = useState({km:0, minutes:0});
  const [bearing, setBearing] = useState(0);
  const [showSimControls, setShowSimControls] = useState(false);

  // Keep live GPS in the parent render loop at the location update cadence.
  // The vehicle marker interpolates independently so it does not re-render the
  // entire map and navigation HUD on every animation frame.
  const smoothDriver = driverLocation;
  const prevDriverRef = useRef<LatLng | null>(null);
  const routePhaseRef = useRef(status);
  const routeAbortRef = useRef<AbortController | null>(null);
  const lastRouteFetchRef = useRef(0);
  const lastRoutePosRef = useRef<LatLng | null>(null);

  const onStatsRef = useRef(onStats);
  useEffect(() => {
    onStatsRef.current = onStats;
  }, [onStats]);

  const visibleRouteActive = activeRoutePhase === status && driverLocation ? routeActive : null;
  const visibleRouteSteps = activeRoutePhase === status && driverLocation ? activeRouteSteps : [];

  // Active leg coordinates (geojson geometry) for simulation path
  const activeLegCoords = useMemo(() => {
    if (visibleRouteActive?.geometry && visibleRouteActive.geometry.type === "LineString") {
      return visibleRouteActive.geometry.coordinates as [number, number][];
    }
    return undefined;
  }, [visibleRouteActive]);

  const {
    currentPosition: simPosition,
    bearing: simBearing,
    speedKmh,
    nextTurnStep,
    nextTurnDistance,
    distanceRemaining,
    etaRemainingSeconds,
    progress,
    isActive: isSimActive,
    isPaused: isSimPaused,
    speedMultiplier,
    setSpeedMultiplier,
    voiceMuted,
    setVoiceMuted,
    startSimulation,
    pauseSimulation,
    resumeSimulation,
    stopSimulation,
  } = useNavigationSimulator(activeLegCoords);

  const {
    progress: liveProgress,
    nextTurnStep: realNextTurnStep,
    nextTurnDistance: realNextTurnDistance,
  } = useRealNavigation(smoothDriver, activeLegCoords, !isDriver || voiceMuted, visibleRouteSteps, status === "arriving");

  const offRoute = (liveProgress?.offRouteMeters ?? 0) > 80;
  const remaining = visibleRouteActive && !offRoute ? liveProgress?.remainingFraction ?? 1 : 0;
  const minutes = leg.minutes * remaining;
  const km = leg.km * remaining;
  useEffect(() => {
    onStatsRef.current?.({
      distanceToPickup: status === "arriving" ? km : 0,
      durationToPickup: status === "arriving" ? minutes : 0,
      distanceToDrop: status === "ongoing" ? km : 0,
      durationToDrop: status === "ongoing" ? minutes : 0,
    });
  }, [km, minutes, status]);
  const target = status === "arriving" ? pickupLocation : dropLocation;
  const nearTarget = driverLocation && (status === "arriving" || status === "ongoing") &&
    distanceMeters(driverLocation, target) < 75 && (!visibleRouteActive || km < 0.15);

  const activeNextTurnStep = isSimActive ? nextTurnStep : realNextTurnStep;
  const activeNextTurnDistance = isSimActive ? nextTurnDistance : realNextTurnDistance;
  
  // Force mute simulation if not driver
  useEffect(() => {
    if (!isDriver) setVoiceMuted(true);
  }, [isDriver, setVoiceMuted]);
  
  const showNavHUD = showSimControls || (isDriver && !isSimActive && activeNextTurnStep && status !== "completed" && status !== "searching" && activeLegCoords);

  // Dynamic values that switch between live GPS updates and simulator updates
  const displayPosition = useMemo(
    () => (isSimActive && simPosition ? [simPosition[1], simPosition[0]] as LatLng : liveProgress?.position ?? smoothDriver),
    [isSimActive, simPosition, smoothDriver, liveProgress],
  );
  const displayBearing = (isSimActive && simPosition) ? simBearing : bearing;
  const currentSpeed = isSimActive ? speedKmh : (driverSpeedKmh || 0);

  const simCompletedRouteFeature = useMemo(() => {
    if (!simPosition || !activeLegCoords) return null;
    let idx = 0;
    while (
      idx < activeLegCoords.length - 2 &&
      distanceMeters(
        [activeLegCoords[idx][1], activeLegCoords[idx][0]],
        [simPosition[1], simPosition[0]]
      ) > 12
    ) {
      idx++;
    }
    const completedCoords = [...activeLegCoords.slice(0, idx), simPosition];
    return {
      type: "Feature" as const,
      properties: {},
      geometry: {
        type: "LineString" as const,
        coordinates: completedCoords,
      },
    };
  }, [simPosition, activeLegCoords]);
  const displayEta = isSimActive
    ? Math.round(etaRemainingSeconds / 60)
    : Math.ceil(minutes);

  const boundsPoints = useMemo(() => {
    if (status === "arriving") {
      const pts: LatLng[] = [pickupLocation];
      if (displayPosition) pts.push(displayPosition);
      return pts;
    } else if (status === "ongoing") {
      const pts: LatLng[] = [dropLocation];
      if (displayPosition) pts.push(displayPosition);
      return pts;
    } else {
      const pts: LatLng[] = [pickupLocation, dropLocation];
      if (displayPosition) pts.push(displayPosition);
      return pts;
    }
  }, [pickupLocation, dropLocation, displayPosition, status]);

  // Pickup → Drop baseline route
  useEffect(() => {
    const ac = new AbortController();
    void fetchDrivingRoute([pickupLocation, dropLocation], {
      signal: ac.signal,
      vehicleType,
    }).then((r) => {
      if (ac.signal.aborted) return;
      setRoutePD(r ? routeToGeoJSON(r.geometry) : null);
    });
    return () => ac.abort();
  }, [pickupLocation, dropLocation, vehicleType]);

  const hasFix = Boolean(driverLocation);
  useEffect(() => {
    return () => {
      routeAbortRef.current?.abort();
      lastRouteFetchRef.current = 0;
    };
  }, [status, hasFix]);

  const refreshDriverRoutes = useCallback(
    async (driver: LatLng, force = false) => {
      const now = Date.now();
      if (status !== "arriving" && status !== "ongoing") return;
      const moved =
        lastRoutePosRef.current &&
        distanceMeters(lastRoutePosRef.current, driver) > 60;
      const elapsed = now - lastRouteFetchRef.current;
      if (!force && elapsed < (offRoute ? 4000 : moved ? 12000 : 30000)) {
        return;
      }

      lastRouteFetchRef.current = now;
      lastRoutePosRef.current = driver;

      routeAbortRef.current?.abort();
      const ac = new AbortController();
      routeAbortRef.current = ac;

      const target = status === "arriving" ? pickupLocation : dropLocation;
      const activeRoute = await fetchDrivingRoute([driver, target], {
        signal: ac.signal,
        vehicleType,
      });

      if (ac.signal.aborted) return;
      if (!activeRoute) {
        setActiveRoutePhase(null);
        return;
      }

      setLeg({km: activeRoute.distanceKm, minutes: activeRoute.durationMinutes});
      setRouteActive(routeToGeoJSON(activeRoute.geometry));
      setActiveRouteSteps(activeRoute.navigationSteps ?? []);
      setActiveRoutePhase(status);
    },
    [pickupLocation, dropLocation, status, offRoute, vehicleType],
  );

  useEffect(() => {
    const phaseChanged = routePhaseRef.current !== status;
    routePhaseRef.current = status;
    if ((status !== "arriving" && status !== "ongoing") || !driverLocation) return;
    let bearingFrame: number | undefined;
    const routeFrame = requestAnimationFrame(() => {
      void refreshDriverRoutes(driverLocation, phaseChanged);
    });
    if (prevDriverRef.current) {
      const movedMeters = distanceMeters(prevDriverRef.current, driverLocation);
      if (movedMeters > 3) {
        const gpsBearing = bearingDegrees(prevDriverRef.current, driverLocation);
        const nextBearing = Number.isFinite(driverHeading) ? driverHeading! : gpsBearing;
        bearingFrame = requestAnimationFrame(() => setBearing(nextBearing));
      }
    } else if (Number.isFinite(driverHeading)) {
      bearingFrame = requestAnimationFrame(() => setBearing(driverHeading!));
    }
    prevDriverRef.current = driverLocation;
    return () => {
      cancelAnimationFrame(routeFrame);
      if (bearingFrame !== undefined) cancelAnimationFrame(bearingFrame);
    };
  }, [driverLocation, driverHeading, status, refreshDriverRoutes]);

  // Auto-pan/rotate camera to follow the simulated vehicle marker in real-time
  useEffect(() => {
    if (isSimActive && simPosition && mapRef.current) {
      mapRef.current.easeTo({
        center: [simPosition[0], simPosition[1]],
        zoom: 16,
        pitch: 55,
        bearing: simBearing,
        duration: 350,
        essential: false,
      });
    }
  }, [simPosition, isSimActive, simBearing]);

  const followDriver =
    mapLoaded && !!displayPosition && status !== "completed" && status !== "searching";
  
  const followDriverEnabled = followDriver && !isSimActive && !exploring;
  const canSimulate = process.env.NODE_ENV !== "production" && isDriver;

  const handleExitSimulation = () => {
    stopSimulation();
    setShowSimControls(false);
  };

  const handleStartSimulation = () => {
    setShowSimControls(true);
    startSimulation();
  };

  const getTurnIcon = (type: string) => {
    switch (type) {
      case "left":
        return <ArrowUpLeft className="h-6 w-6 text-landing-accent" />;
      case "right":
        return <ArrowUpRight className="h-6 w-6 text-landing-accent" />;
      case "destination":
        return <CheckCircle2 className="h-6 w-6 text-emerald-400 animate-pulse" />;
      default:
        return <ArrowUp className="h-6 w-6 text-landing-accent" />;
    }
  };

  const formatEta = (seconds: number) => {
    if (seconds <= 0) return "0s";
    const mins = Math.floor(seconds / 60);
    const secs = Math.round(seconds % 60);
    if (mins > 0) return `${mins}m ${secs}s`;
    return `${secs}s`;
  };

  return (
    <div className="relative h-full w-full bg-[#0c0f14]" style={{ containerType: isDriver ? "size" : undefined }}>
      {MAP_PROVIDER === "ola" && !OLA_MAPS_API_KEY && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-zinc-950 text-sm text-white/50">
          Ola Maps API Key missing
        </div>
      )}

      <Map
        ref={mapRef}
        initialViewState={{
          longitude: pickupLocation[1],
          latitude: pickupLocation[0],
          zoom: 14,
          pitch: 50,
          bearing: -20,
        }}
        style={{ width: "100%", height: "100%" }}
        {...getMapProps()}
        attributionControl={false}
        onMoveStart={event => {
          if (!isSimActive && event.originalEvent) setExploring(true);
        }}
        onLoad={() => setMapLoaded(true)}
      >
        <FitRouteBounds
          points={boundsPoints}
          active={mapLoaded && !isSimActive && !exploring && !followDriverEnabled}
          phase={status}
        />
        {followDriverEnabled && <FollowDriver position={displayPosition} enabled />}

        {/* Planned route glow */}
        {routePD && (
          <Source id="route-pd" type="geojson" data={routePD}>
            <Layer
              id="route-pd-glow"
              type="line"
              paint={{
                "line-color": "#9eff6b",
                "line-width": 10,
                "line-opacity": 0.12,
                "line-blur": 4,
              }}
            />
            <Layer
              id="route-pd-line"
              type="line"
              layout={{ "line-join": "round", "line-cap": "round" }}
              paint={{
                "line-color": status === "ongoing" ? "#4b5563" : "#e5e7eb",
                "line-width": status === "ongoing" ? 3 : 5,
                "line-opacity": status === "ongoing" ? 0.35 : 0.85,
              }}
            />
          </Source>
        )}

        {/* Active leg (driver → pickup or drop) */}
        {visibleRouteActive && (
          <Source id="route-active" type="geojson" data={visibleRouteActive}>
            <Layer
              id="route-active-glow"
              type="line"
              paint={{
                "line-color": "#9eff6b",
                "line-width": 12,
                "line-opacity": 0.2,
                "line-blur": 3,
              }}
            />
            <Layer
              id="route-active-line"
              type="line"
              layout={{ "line-join": "round", "line-cap": "round" }}
              paint={{
                "line-color": isSimActive ? "#4b5563" : "#9eff6b",
                "line-width": 5,
                "line-opacity": isSimActive ? 0.4 : 0.95,
              }}
            />
          </Source>
        )}

        {/* Completed route track overlay during simulation */}
        {isSimActive && simCompletedRouteFeature && (
          <Source
            id="sim-completed-route"
            type="geojson"
            data={simCompletedRouteFeature}
          >
            <Layer
              id="sim-completed-line"
              type="line"
              paint={{
                "line-color": "#9eff6b",
                "line-width": 5,
                "line-opacity": 0.95,
              }}
              layout={{ "line-join": "round", "line-cap": "round" }}
            />
          </Source>
        )}

        {status !== "ongoing" && status !== "completed" && (
          <Marker
            longitude={pickupLocation[1]}
            latitude={pickupLocation[0]}
            anchor="bottom"
          >
            <PickupMarker />
          </Marker>
        )}

        <Marker
          longitude={dropLocation[1]}
          latitude={dropLocation[0]}
          anchor="bottom"
        >
          <DropMarker />
        </Marker>

        {displayPosition && status !== "searching" && (
          <AnimatedDriverMarker
            target={displayPosition}
            durationMs={smoothDuration}
            bearing={displayBearing}
            etaMinutes={displayEta}
            label={isSimActive ? "Simulated" : status === "arrived" ? "At pickup" : status === "ongoing" ? "En route" : "Driver"}
            vehicleType={vehicleType}
          />
        )}
      </Map>

      {!isSimActive && (offRoute || nearTarget) && (
        <div role="status" className={`pointer-events-none absolute left-1/2 z-30 -translate-x-1/2 whitespace-nowrap rounded-full bg-zinc-950 px-4 py-2 text-xs font-bold text-white shadow-lg ${isDriver ? "bottom-20 [@container(height<210px)]:hidden" : "bottom-56 lg:bottom-20"}`}>
          {offRoute ? "Updating route…" : status === "arriving" ? "Near pickup" : "Near destination"}
        </div>
      )}

      {exploring && followDriver && (
        <button type="button" onClick={() => setExploring(false)}
          className={`absolute right-4 z-30 flex min-h-11 items-center gap-2 rounded-full bg-white px-4 text-sm font-semibold text-zinc-950 shadow-xl lg:bottom-6 ${isDriver ? "bottom-3" : "bottom-44"}`}>
          <LocateFixed size={17}/> {isDriver ? "Recenter" : "Follow driver"}
        </button>
      )}

      {/* Floating turn-by-turn Navigation Panel */}
      {showNavHUD && (
        <div className="absolute [@container(height<210px)]:hidden top-[max(12px,env(safe-area-inset-top))] left-3 right-3 md:left-6 md:right-auto md:w-[360px] bg-zinc-950/95 border border-zinc-800 text-white p-3 rounded-2xl shadow-xl z-50 flex flex-col gap-2">
          <div className="flex items-center gap-4">
            <div className="p-3 bg-zinc-900 border border-zinc-800 rounded-2xl shrink-0">
              {activeNextTurnStep ? getTurnIcon(activeNextTurnStep.type) : <ArrowUp className="h-6 w-6 text-landing-accent" />}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-[10px] uppercase font-bold tracking-widest text-landing-accent">
                {activeNextTurnDistance > 1000 ? `In ${(activeNextTurnDistance/1000).toFixed(1)} km` : activeNextTurnDistance > 1 ? `In ${Math.round(activeNextTurnDistance)} meters` : "Nearby"}
              </p>
              <h4 className="text-sm font-bold line-clamp-2 text-white">
                {status === "arriving" && (!activeNextTurnStep || activeNextTurnStep.type === "destination")
                  ? "Arrive at pickup" : activeNextTurnStep?.instruction ?? "Arrived at destination"}
              </h4>
            </div>
            {isSimActive && (
              <button
                onClick={handleExitSimulation}
                className="p-1.5 bg-zinc-900 hover:bg-zinc-800 text-zinc-400 hover:text-white rounded-lg transition-colors border border-zinc-800"
              >
                <X size={14} />
              </button>
            )}
          </div>

          {isSimActive && <div className="h-1.5 overflow-hidden rounded-full bg-zinc-900">
            <div className="h-full origin-left bg-emerald-400" style={{transform: "scaleX("+progress/100+")"}}/>
          </div>}

          {isSimActive ? (
            <div className="flex items-center justify-between text-xs text-zinc-400 border-t border-zinc-900 pt-3">
              <div className="flex items-center gap-1.5">
                <Gauge size={13} className="text-landing-accent" />
                <span className="font-semibold text-white">{speedKmh.toFixed(0)} <span className="text-[10px] text-zinc-500 font-medium">km/h</span></span>
              </div>
              <div className="flex items-center gap-1.5">
                <Clock size={13} className="text-landing-accent" />
                <span className="font-semibold text-white">{formatEta(etaRemainingSeconds)}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="font-semibold text-white">{Math.round(distanceRemaining)} <span className="text-[10px] text-zinc-500 font-medium">m left</span></span>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <div className="flex items-center gap-1.5">
                <Gauge size={13} className="text-landing-accent" />
                <span className="font-semibold text-white">{Math.round(currentSpeed)} <span className="text-[10px] text-zinc-500 font-medium">km/h</span></span>
              </div>
              <div className="flex items-center gap-1.5">
                <Clock size={13} className="text-landing-accent" />
                <span className="font-semibold text-white">{displayEta > 0 ? Math.ceil(displayEta)+" min" : "Updating…"}</span>
              </div>
            </div>
          )}

          {isSimActive && (
            <div className="flex items-center justify-between border-t border-zinc-900 pt-3">
              <div className="flex items-center gap-2">
                <button
                  onClick={isSimPaused ? resumeSimulation : pauseSimulation}
                  className="flex h-9 w-9 items-center justify-center rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white transition-colors border border-zinc-800"
                  title={isSimPaused ? "Play" : "Pause"}
                >
                  {isSimPaused ? <Play size={14} className="fill-current" /> : <Pause size={14} />}
                </button>
                <button
                  onClick={() => startSimulation()}
                  className="flex h-9 w-9 items-center justify-center rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white transition-colors border border-zinc-800"
                  title="Restart"
                >
                  <RotateCcw size={14} />
                </button>
                {isDriver && (
                  <button
                    onClick={() => setVoiceMuted(!voiceMuted)}
                    className={`flex h-9 w-9 items-center justify-center rounded-xl transition-colors border ${
                      voiceMuted 
                        ? "bg-zinc-900 border-zinc-800 text-zinc-500 hover:text-zinc-300" 
                        : "bg-emerald-950 border-emerald-900/60 text-emerald-400"
                    }`}
                    title={voiceMuted ? "Unmute Voice" : "Mute Voice"}
                  >
                    {voiceMuted ? <VolumeX size={14} /> : <Volume2 size={14} />}
                  </button>
                )}
              </div>

              {/* Speed Selector */}
              <div className="flex items-center gap-1 bg-zinc-900 p-0.5 rounded-xl border border-zinc-800">
                {[1, 5, 15, 30].map(mult => (
                  <button
                    key={mult}
                    onClick={() => setSpeedMultiplier(mult)}
                    className={`px-2.5 py-1 text-[9px] font-black rounded-lg transition-all ${
                      speedMultiplier === mult 
                        ? "bg-landing-accent text-zinc-950" 
                        : "text-zinc-400 hover:text-white hover:bg-zinc-850"
                    }`}
                  >
                    {mult}x
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Floating Simulation Trigger Button */}
      {canSimulate && !showSimControls && status !== "completed" && status !== "searching" && activeLegCoords && (
        <button
          onClick={handleStartSimulation}
          className="absolute bottom-[240px] md:bottom-4 right-4 z-40 bg-zinc-950 hover:bg-zinc-900 border border-zinc-800 text-white px-4 py-2.5 rounded-2xl shadow-xl flex items-center gap-2 text-xs font-bold transition-all hover:scale-105"
        >
          <Sparkles size={14} className="text-landing-accent animate-pulse" />
          <span>Simulate Ride</span>
        </button>
      )}

      {/* Speedometer HUD */}
      {(status === "ongoing" || status === "arriving") && displayPosition && (
        <div className={`absolute z-40 pointer-events-none flex flex-col items-end gap-2 ${isDriver ? "bottom-4 left-4" : "bottom-[280px] md:bottom-24 right-4"}`}>
          {/* Mute Toggle outside of Simulator for Real Drivers */}
          {!showSimControls && isDriver && (
            <button
              onClick={() => setVoiceMuted(!voiceMuted)}
              aria-label={voiceMuted ? "Unmute navigation" : "Mute navigation"}
              className={`pointer-events-auto flex h-12 w-12 items-center justify-center rounded-full shadow-lg transition-colors border backdrop-blur-md ${
                voiceMuted 
                  ? "bg-zinc-900/80 border-zinc-700/50 text-zinc-400 hover:text-white" 
                  : "bg-emerald-500/20 border-emerald-500/50 text-emerald-400"
              }`}
              title={voiceMuted ? "Unmute Navigation" : "Mute Navigation"}
            >
              {voiceMuted ? <VolumeX size={16} /> : <Volume2 size={16} />}
            </button>
          )}

          {!showNavHUD && <div
            className={`flex flex-col items-center justify-center w-16 h-16 rounded-full border-4 shadow-2xl backdrop-blur-xl transition-colors duration-500 ${
              currentSpeed > 60 
                ? "bg-red-500/10 border-red-500 shadow-[0_0_20px_rgba(239,68,68,0.3)] text-red-50" 
                : currentSpeed > 0
                ? "bg-zinc-950/80 border-emerald-500 text-white shadow-[0_0_15px_rgba(16,185,129,0.2)]"
                : "bg-zinc-950/80 border-zinc-700 text-zinc-300"
            }`}
          >
            <span className="text-xl font-black leading-none tracking-tighter">
              {Math.round(currentSpeed)}
            </span>
            <span className="text-[9px] font-bold uppercase text-zinc-400 mt-0.5">km/h</span>
          </div>}
        </div>
      )}

      {/* Vignette for depth */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(ellipse 80% 60% at 50% 100%, transparent 40%, rgba(0,0,0,0.35) 100%)",
        }}
      />
    </div>
  );
}
