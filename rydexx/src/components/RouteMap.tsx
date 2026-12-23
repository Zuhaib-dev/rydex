"use client";

import { useEffect, useState, useRef } from "react";
import Map, { type MarkerDragEvent, Marker, Source, Layer, useMap } from "react-map-gl/maplibre";
import "maplibre-gl/dist/maplibre-gl.css";
import { motion, AnimatePresence } from "framer-motion";
import { MapPin, Navigation2, Plus, Minus } from "lucide-react";

import { getMapProps, OLA_MAPS_API_KEY } from "@/lib/mapConfig";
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
  onChange?: (pickup: string, drop: string) => void;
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

      map.fitBounds(
        [[minLng, minLat], [maxLng, maxLat]],
        { padding: 72, maxZoom: 15.5, pitch: 65, duration: 2000, essential: true }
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
        pitch: 65,
        essential: true,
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
      style={{ position: "absolute", bottom: 24, right: 16, zIndex: 500, display: "flex", flexDirection: "column", gap: 6 }}
      onClick={e => e.stopPropagation()}
    >
      {[
        { icon: <Plus size={18} />, action: () => map?.zoomIn() },
        { icon: <Minus size={18} />, action: () => map?.zoomOut() },
      ].map((btn, i) => (
        <button
          key={i}
          onClick={btn.action}
          style={{
            width: 40, height: 40,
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
  pickup,
  drop,
  pickupCoord,
  dropCoord,
  areas = [], vehicleType,
  previewMode = false,
  onDistance,
  onChange,
}: Props) {
  const [p1,    setP1]    = useState<[number, number] | null>(null);
  const [p2,    setP2]    = useState<[number, number] | null>(null);
  const [route, setRoute] = useState<GeoJSON.Feature<GeoJSON.LineString> | null>(null);
  const [ready, setReady] = useState(false);
  const [km,    setKm]    = useState<number | null>(null);

  const routeRequest = useRef<AbortController | null>(null);
  const reverseGeocode = async (lat: number, lon: number): Promise<string> => {
    if (!OLA_MAPS_API_KEY) return "";
    try {
      const r = await fetch(`https://api.olamaps.io/places/v1/reverse-geocode?latlng=${lat},${lon}&api_key=${OLA_MAPS_API_KEY}`);
      const d = await r.json();
      if (!d?.results?.length) return "";
      return d.results[0].formatted_address;
    } catch {
      return "";
    }
  };

  const loadRoute = async (a: [number, number], b: [number, number]) => {
    routeRequest.current?.abort();
    const controller = new AbortController();
    routeRequest.current = controller;
    try {
      const r = await fetch(`/api/routing/directions?start=${a[0]},${a[1]}&end=${b[0]},${b[1]}`, {signal: controller.signal});
      const d = await r.json();
      if (controller.signal.aborted || d.error) return;
      
      setRoute({
        type: "Feature",
        properties: {},
        geometry: d.geometry,
      });
      
      setKm(d.distanceKm);
      onDistance?.(d.distanceKm);
    } catch (err) {
      if (!controller.signal.aborted) console.warn("Ola Maps Route failed", err);
    }
  };

  useEffect(() => {
    let disposed = false;
    (async () => {
      await Promise.resolve();
      if (disposed) return;
      setReady(false);
      setRoute(null);
      setKm(null);
      const a = pickupCoord ?? null;
      const b = dropCoord ?? null;

      if (!a) {
        setP1(null);
        setP2(null);
        return;
      }
      setP1(a);

      if (!b) {
        setP2(null);
        setReady(true);
        return;
      }
      setP2(b);
      await loadRoute(a, b);
      if (disposed) return;
      setReady(true);

      if (a) {
        try {
          await fetch("/api/metrics/search-log", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ latitude: a[0], longitude: a[1] }),
          });
        } catch {
          /* ignore */
        }
      }
    })();
    return () => {
      disposed = true;
      routeRequest.current?.abort();
    };
  }, [pickupCoord?.[0], pickupCoord?.[1], dropCoord?.[0], dropCoord?.[1]]);

  const onDragPickup = previewMode
    ? undefined
    : async (e: MarkerDragEvent) => {
    const lngLat = e.lngLat;
    const lat = lngLat.lat;
    const lon = lngLat.lng;
    
    setP1([lat, lon]);
    const addr = await reverseGeocode(lat, lon);
    onChange?.(addr, drop);
    if (p2) loadRoute([lat, lon], p2);
  };

  const onDragDrop = previewMode
    ? undefined
    : async (e: MarkerDragEvent) => {
    const lngLat = e.lngLat;
    const lat = lngLat.lat;
    const lon = lngLat.lng;
    
    setP2([lat, lon]);
    const addr = await reverseGeocode(lat, lon);
    onChange?.(pickup, addr);
    if (p1) loadRoute(p1, [lat, lon]);
  };

  const pickupDraggable = !previewMode;
  const dropDraggable = !previewMode;

  return (
    <div className="relative h-full w-full bg-[#e8eae9]">

      {/* ── MAP ── */}
      <Map
        initialViewState={{
          longitude: p1 ? p1[1] : 74.7973, // Srinagar coordinates fallback
          latitude: p1 ? p1[0] : 34.0837,
          zoom: p1 ? 14 : 12,
          pitch: 65,
          bearing: -20,
        }}
        style={{ width: "100%", height: "100%" }}
        {...getMapProps()}
        interactive={true}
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
            draggable={pickupDraggable}
            onDragEnd={onDragPickup}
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
            draggable={dropDraggable}
            onDragEnd={onDragDrop}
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

      {areas.length > 0 && (
        <span className="absolute right-4 top-24 pointer-events-none rounded-xl bg-white/95 px-3 py-2 text-[11px] font-semibold text-zinc-700 shadow">
          Approximate vehicle locations
        </span>
      )}

      {/* ── LOADING OVERLAY ── */}
      <AnimatePresence>
        {!ready && (
          <motion.div
            initial={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.45 }}
            className="absolute inset-0 z-999 bg-white/90 backdrop-blur-md flex flex-col items-center justify-center gap-4"
          >
            <div className="relative w-14 h-14 flex items-center justify-center">
              <motion.div
                animate={{ rotate: 360 }}
                transition={{ duration: 1.1, repeat: Infinity, ease: "linear" }}
                className="absolute inset-0 rounded-full border-2 border-transparent border-t-zinc-900"
              />
              <motion.div
                animate={{ rotate: -360 }}
                transition={{ duration: 1.8, repeat: Infinity, ease: "linear" }}
                className="absolute inset-2 rounded-full border border-transparent border-t-zinc-300"
              />
              <MapPin size={15} className="text-zinc-800" />
            </div>
            <div className="text-center">
              <p className="text-zinc-900 text-xs font-black tracking-[0.22em] uppercase">Loading Map</p>
              <p className="text-zinc-400 text-[10px] font-medium tracking-wider mt-0.5">Plotting your route…</p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── ROUTE BADGE (bottom left) ── */}
      <AnimatePresence>
        {ready && km !== null && (
          <motion.div
            initial={{ opacity: 0, y: 8, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
            className="absolute bottom-6 left-4 z-500 flex items-center gap-2 bg-white border border-zinc-200 px-3.5 py-2 rounded-xl shadow-lg"
          >
            <Navigation2 size={13} className="text-zinc-900" />
            <span className="text-zinc-900 text-xs font-bold">{km} km</span>
            <span className="w-px h-3 bg-zinc-200" />
            <span className="text-zinc-400 text-xs font-medium">
              ~{Math.max(3, Math.round((km / 25) * 60))} min
            </span>
          </motion.div>
        )}
      </AnimatePresence>

      {!previewMode && (
        <AnimatePresence>
          {ready && <DragHintBadge />}
        </AnimatePresence>
      )}
    </div>
  );
}

/* ── Drag hint auto-hides after 3s ── */
function DragHintBadge() {
  const [show, setShow] = useState(true);
  useEffect(() => {
    const t = setTimeout(() => setShow(false), 3200);
    return () => clearTimeout(t);
  }, []);

  return (
    <AnimatePresence>
      {show && (
        <motion.div
          initial={{ opacity: 0, y: -6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ delay: 0.5, duration: 0.35 }}
          className="absolute top-14 left-1/2 -translate-x-1/2 z-500 pointer-events-none flex items-center gap-2 bg-white border border-zinc-200 shadow-md px-3 py-1.5 rounded-full"
        >
          <motion.div
            animate={{ x: [0, 4, 0, -4, 0] }}
            transition={{ duration: 1.2, repeat: 2, ease: "easeInOut" }}
          >
            <MapPin size={11} className="text-zinc-500" />
          </motion.div>
          <span className="text-zinc-500 text-[10px] font-semibold tracking-wide">Drag pins to adjust</span>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
