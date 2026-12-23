"use client";

import { useEffect, useState, useMemo } from "react";
import Map, { Marker, Source, Layer, useMap } from "react-map-gl/maplibre";
import "maplibre-gl/dist/maplibre-gl.css";
import { Plus, Minus } from "lucide-react";

import { getMapProps } from "@/lib/mapConfig";
import { VehicleGlyph } from "./ride/RideMapMarkers";
import type { VehicleArea } from "@/lib/matching/preview";

type Props = {
  areas?: VehicleArea[];
  vehicleType?: string;
  pickup: string;
  drop: string;
  /** When set, skip geocoding and use these coords [lat, lng] */
  pickupCoord?: [number, number] | null;
  dropCoord?: [number, number] | null;
  /** Preview only — no drag / no address reverse-geocode updates */
  previewMode?: boolean;
  onDistance?: (km: number) => void;
  onPin?: (target: "pickup" | "drop", lat: number, lng: number) => void;
  pinTarget?: "pickup" | "drop";
  onDuration?: (minutes: number) => void;
};

/* ─── FIT BOUNDS ──────────────────────────────────────────────────── */
function FitBounds({ p1, p2 }: { p1: [number, number]; p2: [number, number] }) {
  const { current: map } = useMap();
  useEffect(() => {
    if (map && p1 && p2) {
      // Calculate bounds
      const minLng = Math.min(p1[1], p2[1]);
      const maxLng = Math.max(p1[1], p2[1]);
      const minLat = Math.min(p1[0], p2[0]);
      const maxLat = Math.max(p1[0], p2[0]);

      const height = map.getContainer().clientHeight;
      map.fitBounds(
        [[minLng, minLat], [maxLng, maxLat]],
        { padding: {top: Math.min(132,height * 0.39), bottom: Math.min(88,height * 0.24), left: 64, right: 76}, maxZoom: 15.5, pitch: 0, duration: 550, essential: false }
      );
    }
  }, [p1, p2, map]);
  return null;
}

/* ─── RECENTER MAP ────────────────────────────────────────────────── */
function RecenterMap({ p1 }: { p1: [number, number] | null }) {
  const { current: map } = useMap();
  useEffect(() => {
    if (map && p1) {
      map.flyTo({
        center: [p1[1], p1[0]],
        zoom: 14,
        pitch: 22,
        essential: false,
        duration: 1500,
      });
    }
  }, [p1, map]);
  return null;
}

/* ─── ZOOM CONTROLS ───────────────────────────────────────────────── */
function ZoomControlsWrapper() {
  const { current: map } = useMap();
  return (
    <div
      style={{ position: "absolute", bottom: 42, right: 16, zIndex: 500, display: "flex", flexDirection: "column", gap: 6 }}
      onClick={e => e.stopPropagation()}
    >
      {[
        { icon: <Plus size={18} />, action: () => map?.zoomIn() },
        { icon: <Minus size={18} />, action: () => map?.zoomOut() },
      ].map((btn, i) => (
        <button
          aria-label={i === 0 ? "Zoom in" : "Zoom out"} key={i}
          onClick={btn.action}
          style={{
            width: 44, height: 44,
            background: "#fff",
            border: "1.5px solid #e4e4e7",
            borderRadius: 12,
            display: "flex", alignItems: "center", justifyContent: "center",
            cursor: "pointer", color: "#0a0a0a",
            boxShadow: "0 2px 12px rgba(0,0,0,0.1)",
            transition: "background 0.15s, box-shadow 0.15s",
          }}
          onMouseEnter={e => { e.currentTarget.style.background = "#f4f4f5"; e.currentTarget.style.boxShadow = "0 4px 16px rgba(0,0,0,0.14)"; }}
          onMouseLeave={e => { e.currentTarget.style.background = "#fff";    e.currentTarget.style.boxShadow = "0 2px 12px rgba(0,0,0,0.1)";  }}
        >{btn.icon}</button>
      ))}
    </div>
  );
}

/* ─── MAIN ────────────────────────────────────────────────────────── */
export default function RouteMap({
  pinTarget, onPin, onDuration,
  pickupCoord,
  dropCoord,
  areas = [], vehicleType,
  previewMode = false,
  onDistance,
 }: Props) {
  const [a,b] = pickupCoord ?? [];
  const [c,d] = dropCoord ?? [];
  const p1 = useMemo<[number, number] | null>(() => a == null || b == null ? null : [a,b], [a,b]);
  const p2 = useMemo<[number, number] | null>(() => c == null || d == null ? null : [c,d], [c,d]);
  const [path, setPath] = useState<{
    key: string; route: GeoJSON.Feature<GeoJSON.LineString>; km: number; minutes: number;
  }>();
  const key = p1 && p2 ? p1.join(",") + "&end=" + p2.join(",") : "";
  const current = path?.key === key ? path : null;
  const route = current?.route;

  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const signal = controller.signal;
    const timeout = setTimeout(() => controller.abort(), 12000);
    fetch("/api/routing/directions?start=" + key, {signal})
      .then(response => response.ok ? response.json() : null)
      .then(data => {
        if (signal.aborted || !data?.geometry || !Number.isFinite(data.distanceKm)) return;
        const km = Number(data.distanceKm.toFixed(1));
        const minutes = Math.max(1, Math.ceil(data.durationMinutes));
        setPath({key, km, minutes, route: {type: "Feature", properties: {}, geometry: data.geometry}});
        onDistance?.(km);
        if (Number.isFinite(minutes)) onDuration?.(minutes);
      })
      .catch(() => { /* Pins stay usable when directions are unavailable. */ })
      .finally(() => clearTimeout(timeout));
    if (previewMode && p1) {
      void fetch("/api/metrics/search-log", {
        method: "POST", headers: {"Content-Type": "application/json"},
        body: JSON.stringify({ latitude: p1[0], longitude: p1[1] }), signal,
      }).catch(() => {});
    }
    return () => { controller.abort(); clearTimeout(timeout); };
  }, [key, p1, onDistance, onDuration, previewMode]);

  return (
    <div className="relative h-full w-full bg-[#e8eae9]">

      {/* ── MAP ── */}
      <Map
        initialViewState={{
          longitude: p1 ? p1[1] : 74.7973, // Srinagar coordinates fallback
          latitude: p1 ? p1[0] : 34.0837,
          zoom: p1 ? 14 : 12,
          pitch: 22,
          bearing: -20,
        }}
        style={{ width: "100%", height: "100%" }}
        {...getMapProps()}
        interactive={true}
        onClick={event => {
          if (pinTarget && onPin && !(event.originalEvent.target as Element)?.closest?.(".maplibregl-marker,button")) {
            onPin(pinTarget, event.lngLat.lat, event.lngLat.lng);
          }
        }}
      >

        {p1 && !p2 && <RecenterMap p1={p1} />}
        {p1 && p2 && <FitBounds p1={p1} p2={p2} />}

        {areas.map(({latitude, longitude, count}) => (
          <Marker key={latitude + "," + longitude} latitude={latitude} longitude={longitude} anchor="center">
            <div className="relative grid h-9 w-9 place-items-center rounded-full border border-white bg-white/85 shadow-md pointer-events-none">
              <VehicleGlyph vehicleType={vehicleType} size={18} color="#047857" />
              {count > 1 && <span className="absolute -right-2 -top-1 rounded-full bg-emerald-800 px-1.5 text-[10px] font-bold text-white">{count}</span>}
            </div>
          </Marker>
        ))}

        {p1 && (
          <Marker
            longitude={p1[1]}
            latitude={p1[0]}
            draggable={Boolean(onPin)}
            onDragEnd={event => onPin?.("pickup", event.lngLat.lat, event.lngLat.lng)}
            anchor="bottom"
            pitchAlignment="map"
          >
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", filter: "drop-shadow(0 12px 16px rgba(0,0,0,0.4))", cursor: "grab" }}>
              <div style={{ background: "#0a0a0a", color: "#fff", padding: "6px 14px", borderRadius: "10px", fontSize: "11px", fontWeight: 900, letterSpacing: "0.1em", textTransform: "uppercase", whiteSpace: "nowrap", fontFamily: "system-ui", boxShadow: "0 6px 0 #000" }}>PICKUP</div>
              <div style={{ width: "4px", height: "16px", background: "#0a0a0a", marginTop: "-2px" }}></div>
              <div style={{ width: "16px", height: "16px", background: "#0a0a0a", borderRadius: "50%", border: "4px solid #fff", boxShadow: "0 0 0 2px rgba(0,0,0,0.15), 0 3px 10px rgba(0,0,0,0.3)" }}></div>
            </div>
          </Marker>
        )}

        {p2 && (
          <Marker
            longitude={p2[1]}
            latitude={p2[0]}
            draggable={Boolean(onPin)}
            onDragEnd={event => onPin?.("drop", event.lngLat.lat, event.lngLat.lng)}
            anchor="bottom"
            pitchAlignment="map"
          >
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", filter: "drop-shadow(0 12px 16px rgba(0,0,0,0.4))", cursor: "grab" }}>
              <div style={{ background: "#fff", color: "#0a0a0a", padding: "6px 14px", borderRadius: "10px", fontSize: "11px", fontWeight: 900, letterSpacing: "0.1em", textTransform: "uppercase", whiteSpace: "nowrap", fontFamily: "system-ui", border: "2px solid #0a0a0a", boxShadow: "0 6px 0 rgba(0,0,0,0.25)" }}>DROP</div>
              <div style={{ width: "4px", height: "16px", background: "#0a0a0a", marginTop: "-2px" }}></div>
              <div style={{ width: "16px", height: "16px", background: "#fff", borderRadius: "50%", border: "4px solid #0a0a0a", boxShadow: "0 0 0 2px rgba(0,0,0,0.08), 0 3px 10px rgba(0,0,0,0.2)" }}></div>
            </div>
          </Marker>
        )}

        {/* Route — glowing blue layer on navigation map */}
        {route && (
          <Source type="geojson" data={route}>
            <Layer
              id="route-bg"
              type="line"
              layout={{ "line-join": "round", "line-cap": "round" }}
              paint={{ "line-color": "#2563eb", "line-width": 16, "line-opacity": 0.15 }}
            />
            <Layer
              id="route-mg"
              type="line"
              layout={{ "line-join": "round", "line-cap": "round" }}
              paint={{ "line-color": "#3b82f6", "line-width": 8, "line-opacity": 0.4 }}
            />
            <Layer
              id="route-fg"
              type="line"
              layout={{ "line-join": "round", "line-cap": "round" }}
              paint={{ "line-color": "#1d4ed8", "line-width": 4.5, "line-opacity": 1 }}
            />
          </Source>
        )}

        <ZoomControlsWrapper />
      </Map>

      <div className="pointer-events-none absolute bottom-4 left-3 flex flex-col items-start gap-1">
      {areas.length > 0 && (
        <span className="rounded-xl bg-white/95 px-3 py-2 text-[11px] font-semibold text-zinc-700 shadow">
          Approximate vehicle locations
        </span>
      )}

      {!previewMode && current && (
        <span className="rounded-full bg-white px-4 py-2 text-xs font-bold text-zinc-900 shadow">
          {current.km} km {Number.isFinite(current.minutes) && <> · {current.minutes} min trip</>}
        </span>
      )}
      </div>
    </div>
  );
}
