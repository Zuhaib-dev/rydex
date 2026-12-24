"use client";

import Link from "next/link";
import { Suspense, useMemo, useEffect, useState, useRef, useCallback } from "react";
import { useNearbyVehicles } from "@/hooks/useNearbyVehicles";
import { useRouter, useSearchParams } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import { OLA_MAPS_API_KEY } from "@/lib/mapConfig";
import { sortKashmirResultsFirst, KASHMIR_CENTER_LAT, KASHMIR_CENTER_LNG, KASHMIR_RADIUS_METERS } from "@/lib/kashmirBias";
import dynamic from "next/dynamic";
import {
  ArrowLeft, ArrowRight, MapPin, Navigation,
  Bike, Car, Truck, LocateFixed, Phone,
  Calendar, User, FileText, Info, Clock
} from "lucide-react";


const RouteMap = dynamic(() => import("@/components/RouteMap"), { ssr: false });
import { rideOptions } from "@/lib/rideOptions";
import WeatherWidget from "@/components/WeatherWidget";

interface LocationData {
  address: string;
  lat: number;
  lng: number;
  id?: string;
}

type VehicleType = "bike" | "auto" | "car" | "loading" | "truck";

// Helper hook for debouncing input
function useDebounce<T>(value: T, delay: number): T {
  const [debouncedValue, setDebouncedValue] = useState<T>(value);
  useEffect(() => {
    const handler = setTimeout(() => setDebouncedValue(value), delay);
    return () => clearTimeout(handler);
  }, [value, delay]);
  return debouncedValue;
}

const VEHICLES = [
  { id: "bike",    label: "Bike",    Icon: Bike,  desc: "Quick & affordable", capacity: "1 Pax" },
  { id: "auto",    label: "Auto",    Icon: Car,   desc: "Everyday rides",     capacity: "3 Pax" },
  { id: "car",     label: "Car",     Icon: Car,   desc: "Comfort rides",      capacity: "4 Pax" },
  { id: "loading", label: "Loading", Icon: Truck, desc: "Small cargo",        capacity: "500 kg" },
  { id: "truck",   label: "Truck",   Icon: Truck, desc: "Heavy transport",    capacity: "2 tons" },
];



const stepVariants = {
  hidden: { opacity: 0, y: 16 },
  visible: { opacity: 1, y: 0 },
};

import { useSelector } from "react-redux";
import { RootState } from "@/redux/store";

export default function BookPage() {
  return <Suspense fallback={<div className="h-dvh bg-zinc-900"/>}><BookingStart /></Suspense>;
}

function BookingStart() {
  const params = useSearchParams();
  const repeat = params.get("repeat");
  if (repeat === null) return <TripEditor params={params} />;
  const reverse = params.get("return") === "1";
  return <RepeatTrip key={repeat + ":" + reverse} id={repeat} reverse={reverse} />;
}

function RepeatTrip({ id, reverse }: { id: string; reverse: boolean }) {
  const [draft, setDraft] = useState<URLSearchParams | null>(null);
  const [failed, setFailed] = useState(() => !/^[a-f0-9]{24}$/i.test(id));
  useEffect(() => {
    if (!/^[a-f0-9]{24}$/i.test(id)) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    let disposed = false;
    fetch(`/api/booking/${id}/repeat?return=${reverse ? 1 : 0}`, { cache: "no-store", signal: controller.signal })
      .then(async res => {
        if (!res.ok) throw new Error();
        const data = await res.json();
        if (!disposed) setDraft(new URLSearchParams(data));
      })
      .catch(() => { if (!disposed) setFailed(true); })
      .finally(() => clearTimeout(timeout));
    return () => { disposed = true; clearTimeout(timeout); controller.abort(); };
  }, [id, reverse]);
  if (draft) return <TripEditor params={draft} />;
  return <main className="grid h-dvh place-content-center gap-4 text-center">
    <p role="status">{failed ? "Could not load this trip." : "Loading your stops…"}</p>
    {failed && <Link href="/user/book" className="underline">Plan a new ride</Link>}
  </main>;
}

function TripEditor({ params }: { params: Pick<URLSearchParams, "get"> }) {
  const initialVehicle = params.get("vehicle") as VehicleType;
  const scheduled = new Date(params.get("scheduledAt") || "");
  const localTime = Number.isFinite(scheduled.getTime())
    ? new Date(scheduled.getTime() - scheduled.getTimezoneOffset()*60000).toISOString() : "";
  const coordinate = (key: string) => {
    const value = Number(params.get(key));
    return value && Number.isFinite(value) ? value : null;
  };
  const router = useRouter();
  const [mounted, setMounted] = useState(false);
  const userData = useSelector((state: RootState) => state.user.userData);

  // Client Hydration Check
  useEffect(() => {
    setMounted(true);
  }, []);

  // Form Parameters
  const [pickup, setPickup] = useState(params.get("pickup") || "");
  const [drop, setDrop] = useState(params.get("drop") || "");
  const [vehicle, setVehicle] = useState<VehicleType>(Object.hasOwn(rideOptions, initialVehicle) ? initialVehicle : "car");
  const [mobile, setMobile] = useState(params.get("mobileNumber") || "");
  
  useEffect(() => {
    if (userData?.mobileNumber) {
      setMobile(previous => previous || userData.mobileNumber!.replace(/\D/g, ""));
    }
  }, [userData?.mobileNumber]);
  const [passengerCount, setPassengerCount] = useState(Number(params.get("passengers")) || 1);
  const [notes, setNotes] = useState(params.get("notes") || "");

  // Coordinates
  const [pickupLat, setPickupLat] = useState<number | null>(coordinate("pickupLat"));
  const [pickupLng, setPickupLng] = useState<number | null>(coordinate("pickupLng"));
  const [dropLat, setDropLat] = useState<number | null>(coordinate("dropLat"));
  const [dropLng, setDropLng] = useState<number | null>(coordinate("dropLng"));

  // Search Results
  const [pickupResults, setPickupResults] = useState<LocationData[]>([]);
  const [dropResults, setDropResults] = useState<LocationData[]>([]);
  const [activeInput, setActiveInput] = useState<"pickup" | "drop" | null>(null);

  // Debounced Values
  const debouncedPickup = useDebounce(pickup, 300);
  const debouncedDrop = useDebounce(drop, 300);

  // Scheduling Toggles
  const [scheduleMode, setScheduleMode] = useState<"now" | "later">(localTime ? "later" : "now");
  const {areas} = useNearbyVehicles(pickupLat ?? 0, pickupLng ?? 0, vehicle,
    pickupLat != null && pickupLng != null && scheduleMode === "now", passengerCount);
  const [scheduleDate, setScheduleDate] = useState(localTime.slice(0,10));
  const [scheduleTime, setScheduleTime] = useState(localTime.slice(11,16));

  const [pinTarget, setPinTarget] = useState<"pickup" | "drop">("pickup");
  const revisions = useRef({pickup: 0, drop: 0});
  const [expanded, setExpanded] = useState(false);
  // Status & Validation Error states
  const [locating, setLocating] = useState(false);
  const [validationError, setValidationError] = useState("");
  const [continuing, setContinuing] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const maxSeats = useMemo(() => {
    return rideOptions[vehicle].seats;
  }, [vehicle]);

  useEffect(() => {
    const max = rideOptions[vehicle].seats;
    if (passengerCount > max) {
      setPassengerCount(max);
    }
  }, [vehicle, passengerCount]);

  useEffect(() => {
    if (scheduleMode === "later" && !scheduleDate && !scheduleTime) {
      const now = new Date();
      const future = new Date(now.getTime() + 30 * 60 * 1000);
      
      const yyyy = future.getFullYear();
      const mm = String(future.getMonth() + 1).padStart(2, '0');
      const dd = String(future.getDate()).padStart(2, '0');
      setScheduleDate(`${yyyy}-${mm}-${dd}`);
      
      const hh = String(future.getHours()).padStart(2, '0');
      const min = String(future.getMinutes()).padStart(2, '0');
      setScheduleTime(`${hh}:${min}`);
    }
  }, [scheduleMode, scheduleDate, scheduleTime]);

  // Optimized Mapbox Search implementation
  const searchAddress = useCallback(async (signal: AbortSignal, query: string, setResults: React.Dispatch<React.SetStateAction<LocationData[]>>) => {
    if (!query || query.trim().length < 2) {
      setResults([]);
      setSearchError(null);
      return;
    }

    if (!OLA_MAPS_API_KEY) {
      setSearchError("Ola Maps token is missing.");
      return;
    }

    try {
      setSearchError(null);
      const url = new URL(`https://api.olamaps.io/places/v1/autocomplete`);
      url.searchParams.append("input", query.trim());
      url.searchParams.append("api_key", OLA_MAPS_API_KEY);
      url.searchParams.append("location", `${KASHMIR_CENTER_LAT},${KASHMIR_CENTER_LNG}`);
      url.searchParams.append("radius", String(KASHMIR_RADIUS_METERS));

      const res = await fetch(url.toString(), {
        signal, headers: { 'Accept': 'application/json' },
      });

      if (!res.ok) {
        throw new Error(`Ola Maps API error: ${res.status}`);
      }

      const data = await res.json();
      
      if (signal.aborted) return;
      if (!data.predictions || data.predictions.length === 0) {
        setResults([]);
        setSearchError("No results found in operational area.");
        return;
      }

      const sortedPredictions = sortKashmirResultsFirst<{ place_id: string; description: string; geometry?: { location?: { lat: number; lng: number } } }>(data.predictions);

      const results: LocationData[] = sortedPredictions.map((f) => {
        return {
          id: f.place_id,
          address: f.description,
          lat: f.geometry?.location?.lat || 0,
          lng: f.geometry?.location?.lng || 0,
        };
      });

      setResults(sortKashmirResultsFirst(results.filter(p => p.lat && p.lng)));
    } catch (error) {
      if (signal.aborted) return;
      console.error("Address search failed:", error);
      setSearchError("Network error. Could not fetch suggestions.");
      setResults([]);
    }
  }, []);

  useEffect(() => {
    const request = new AbortController();
    if (activeInput === "pickup" && pickup === debouncedPickup && pickupLat == null)
      void searchAddress(request.signal, pickup, setPickupResults);
    if (activeInput === "drop" && drop === debouncedDrop && dropLat == null)
      void searchAddress(request.signal, drop, setDropResults);
    return () => request.abort();
  }, [activeInput, pickup, drop, pickupLat, dropLat, debouncedPickup, debouncedDrop, searchAddress]);

  const handleQueryChange = (query: string, inputType: "pickup" | "drop") => {
    revisions.current[inputType]++;
    setValidationError("");
    if (inputType === "pickup") {
      setPickupResults([]);
      setLocating(false);
      setPickup(query);
      setPickupLat(null);
      setPickupLng(null);
    } else {
      setDropResults([]);
      setDrop(query);
      setDropLat(null);
      setDropLng(null);
    }
  };

  const selectSuggestion = (p: LocationData, type: "pickup" | "drop") => {
    revisions.current[type]++;
    setValidationError("");
    if (type === "pickup") {
      setLocating(false);
      if (dropLat === null) setPinTarget("drop");
      setPickup(p.address);
      setPickupLat(p.lat);
      setPickupLng(p.lng);
      setPickupResults([]);
    } else {
      setDrop(p.address);
      setDropLat(p.lat);
      setDropLng(p.lng);
      setDropResults([]);
    }
    setActiveInput(null);
    setSearchError(null);
  };

  // Pre-configured Kashmir Location Shortcuts (Chadoora, Chanapora, Dal Lake)
  const selectShortcut = (address: string, lat: number, lng: number, defaultType: "pickup" | "drop") => {
    const targetType = activeInput || defaultType;
    selectSuggestion({address, lat, lng}, targetType);
  };

  const placePin = async (type: "pickup" | "drop", lat: number, lng: number) => {
    const label = type === "pickup" ? "Pickup" : "Destination";
    selectSuggestion({lat, lng, address: label + " pin (" + lat.toFixed(5) + ", " + lng.toFixed(5) + ")"}, type);
    const version = revisions.current[type];
    if (!OLA_MAPS_API_KEY) return;
    try {
      const response = await fetch(`https://api.olamaps.io/places/v1/reverse-geocode?latlng=${lat},${lng}&api_key=${OLA_MAPS_API_KEY}`);
      const address = (await response.json())?.results?.[0]?.formatted_address;
      if (address && version === revisions.current[type]) {
        if (type === "pickup") setPickup(address);
        else setDrop(address);
      }
    } catch { /* A coordinate pin remains valid without an address. */ }
  };

  const useCurrentLocation = () => {
    if (!navigator.geolocation) return setValidationError("Choose your pickup on the map.");
    const version = ++revisions.current.pickup;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      ({coords}) => {
        if (version === revisions.current.pickup) void placePin("pickup", coords.latitude, coords.longitude);
      },
      () => {
        if (version !== revisions.current.pickup) return;
        setLocating(false);
        setValidationError("Location unavailable. Search or tap the map to choose pickup.");
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  // Form validations & redirection
  const handleContinue = async () => {
    setValidationError("");
    if (!vehicle) {
      setValidationError("Please select a vehicle class to check rates.");
      return;
    }
    if (!/^\d{10,15}$/.test(mobile)) {
      setValidationError("Enter your mobile number, including the country code if needed.");
      return;
    }
    if (!pickup) {
      setValidationError("Pickup location is required.");
      return;
    }
    if (!drop) {
      setValidationError("Dropoff location is required.");
      return;
    }

    // Coords duplicate checks
    if (pickupLat && dropLat && Math.abs(pickupLat - dropLat) < 0.0001 && Math.abs((pickupLng || 0) - (dropLng || 0)) < 0.0001) {
      setValidationError("Pickup and destination coordinates cannot be identical.");
      return;
    }

    // Schedule checks
    if (scheduleMode === "later") {
      if (!scheduleDate || !scheduleTime) {
        setValidationError("Please specify both date and time for scheduled booking.");
        return;
      }
      const sched = new Date(`${scheduleDate}T${scheduleTime}`);
      if (sched.getTime() < Date.now() + 10 * 60 * 1000) {
        setValidationError("Scheduled booking time must be in the future (minimum 10 mins).");
        return;
      }
    }

    setContinuing(true);
    try {
      const resolvedPickupLat = pickupLat;
      const resolvedPickupLng = pickupLng;
      const resolvedDropLat = dropLat;
      const resolvedDropLng = dropLng;

      // Geocode fallbacks if pins not resolved
      if (resolvedPickupLat == null || resolvedPickupLng == null) {
        setValidationError("Please choose a valid pickup from autocomplete suggestions.");
        setContinuing(false);
        return;
      }
      if (resolvedDropLat == null || resolvedDropLng == null) {
        setValidationError("Please choose a valid dropoff from autocomplete suggestions.");
        setContinuing(false);
        return;
      }

      const urlParams: Record<string, string> = {
        pickup,
        drop,
        vehicle,
        mobileNumber: mobile,
        pickupLat: String(resolvedPickupLat),
        pickupLng: String(resolvedPickupLng),
        dropLat: String(resolvedDropLat),
        dropLng: String(resolvedDropLng),
        passengers: String(passengerCount),
        ...(notes ? { notes } : {}),
        ...(scheduleMode === "later" ? { scheduledAt: new Date(`${scheduleDate}T${scheduleTime}`).toISOString() } : {}),
      };

      const url = new URLSearchParams(urlParams);
      router.push(`/user/search?${url.toString()}`);
    } catch {
      setValidationError("Geocoding failed. Select from suggested results.");
    } finally {
      setContinuing(false);
    }
  };



  if (!mounted) {
    return <div className="min-h-screen bg-zinc-50" />;
  }

  return (
    <div className="h-dvh overflow-hidden bg-zinc-900 text-zinc-900 flex flex-col lg:flex-row-reverse relative">
      
      <section aria-label="Trip map" className="relative flex-1 min-h-0 min-w-0 isolate">
        <RouteMap pickup={pickup} drop={drop}
          pickupCoord={pickupLat != null && pickupLng != null ? [pickupLat, pickupLng] : null}
          dropCoord={dropLat != null && dropLng != null ? [dropLat, dropLng] : null}
          areas={areas} vehicleType={vehicle} pinTarget={pinTarget} onPin={placePin} />
        <div className="absolute top-[max(12px,env(safe-area-inset-top))] left-3 right-3 flex items-start gap-2 pointer-events-none">
          <button aria-label="Go back" onClick={() => router.back()} className="pointer-events-auto grid place-items-center size-11 rounded-full bg-white shadow"><ArrowLeft size={19}/></button>
          <div className="mx-auto rounded-3xl bg-zinc-950/95 p-1 shadow text-white pointer-events-auto">
            {(["pickup","drop"] as const).map(t => <button key={t} aria-pressed={pinTarget === t}
              onClick={() => {setPinTarget(t); setExpanded(false); setActiveInput(null);}}
              className="min-h-11 px-3 rounded-full font-semibold text-xs aria-pressed:bg-emerald-300 aria-pressed:text-zinc-950">
              {t === "pickup" ? "Set pickup" : "Set destination"}
            </button>)}
          </div>
        </div>
      </section>
      <section aria-label="Ride details" className={`relative z-10 flex flex-col shrink-0 bg-white rounded-t-3xl lg:rounded-none lg:w-[440px] lg:h-full shadow-2xl [&_input]:text-base [&_input]:min-w-0 [&_button]:touch-manipulation ${expanded ? "h-[80dvh]" : "h-[55dvh]"}`}>
        <button aria-expanded={expanded} onClick={() => setExpanded(!expanded)} className="min-h-11 flex items-center justify-between px-5 lg:hidden">
          <strong>Plan your ride</strong>
          <span className="text-xs font-semibold text-emerald-800">{expanded ? "Show more map ↓" : "Show details ↑"}</span>
        </button>
        <div className="px-5 pb-6 lg:pt-6 space-y-5 flex-1 overflow-y-auto overscroll-contain">
          <h1 className="hidden lg:block text-2xl font-bold">Plan your ride</h1>
          {/* ══ STEP 3: ROUTE INPUTS ══ */}
          <motion.div variants={stepVariants} initial="hidden" animate="visible" transition={{ delay: 0.15 }} className="space-y-4">
            <div className="flex items-center gap-2">
              <span className="w-5 h-5 rounded-full bg-black text-white flex items-center justify-center text-[10px] font-black">1</span>
              <p className="text-xs font-bold text-zinc-400 uppercase tracking-widest">Search or tap the map</p>
            </div>

            <div className="bg-zinc-50 border border-zinc-200 rounded-2xl">
              {/* Pickup location */}
              <div className="relative">
                <div className="flex items-center gap-3 px-4 py-3.5 focus-within:bg-white rounded-t-2xl transition">
                  <div className="w-2.5 h-2.5 rounded-full bg-black border-2 border-white shadow shrink-0" />
                  <input
                    aria-label="Pickup" value={pickup}
                    onFocus={() => {setActiveInput("pickup"); setPinTarget("pickup"); setExpanded(true);}}
                    onChange={e => handleQueryChange(e.target.value, "pickup")}
                    placeholder="Enter pickup address"
                    className="flex-1 bg-transparent text-xs font-bold text-zinc-900 outline-none placeholder:text-zinc-400"
                  />
                  <motion.button
                    whileTap={{ scale: 0.90 }}
                    onClick={useCurrentLocation}
                    disabled={locating}
                    className="w-11 h-11 rounded-xl bg-zinc-200 hover:bg-zinc-300 transition flex items-center justify-center shrink-0"
                    title="Locate coordinates"
                  >
                    <LocateFixed size={13} className={`text-zinc-700 ${locating ? "animate-spin" : ""}`} />
                  </motion.button>
                </div>

                <AnimatePresence>
                  {activeInput === "pickup" && pickupResults.length > 0 && (
                    <motion.div
                      initial={{ opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0 }}
                      className="relative mt-1 bg-white border border-zinc-200 rounded-2xl shadow-2xl max-h-48 overflow-y-auto z-50 p-1"
                    >
                      {pickupResults.map(p => (
                        <motion.button
                          key={p.id}
                          whileTap={{ scale: 0.98 }}
                          onClick={() => selectSuggestion(p, "pickup")}
                          className="w-full text-left text-xs font-semibold p-2.5 hover:bg-zinc-50 rounded-xl flex items-start gap-2 text-zinc-800 transition"
                        >
                          <MapPin size={12} className="text-zinc-400 shrink-0 mt-0.5" />
                          <span className="truncate">{p.address}</span>
                        </motion.button>
                      ))}
                      {searchError && (
                        <div className="p-3 text-xs text-zinc-500 font-medium text-center">
                          {searchError}
                        </div>
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* Separator Line */}
              <div className="h-px bg-zinc-200 mx-4" />

              {/* Drop location */}
              <div className="relative">
                <div className="flex items-center gap-3 px-4 py-3.5 focus-within:bg-white rounded-b-2xl transition">
                  <div className="w-2.5 h-2.5 rounded-sm bg-black border-2 border-white shadow shrink-0" />
                  <input
                    aria-label="Destination" value={drop}
                    onFocus={() => {setActiveInput("drop"); setPinTarget("drop"); setExpanded(true);}}
                    onChange={e => handleQueryChange(e.target.value, "drop")}
                    placeholder="Enter destination address"
                    className="flex-1 bg-transparent text-xs font-bold text-zinc-900 outline-none placeholder:text-zinc-400"
                  />
                </div>

                <AnimatePresence>
                  {activeInput === "drop" && dropResults.length > 0 && (
                    <motion.div
                      initial={{ opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0 }}
                      className="relative mt-1 bg-white border border-zinc-200 rounded-2xl shadow-2xl max-h-48 overflow-y-auto z-50 p-1"
                    >
                      {dropResults.map(p => (
                        <motion.button
                          key={p.id}
                          whileTap={{ scale: 0.98 }}
                          onClick={() => selectSuggestion(p, "drop")}
                          className="w-full text-left text-xs font-semibold p-2.5 hover:bg-zinc-50 rounded-xl flex items-start gap-2 text-zinc-800 transition"
                        >
                          <Navigation size={12} className="text-zinc-400 shrink-0 mt-0.5" />
                          <span className="truncate">{p.address}</span>
                        </motion.button>
                      ))}
                      {searchError && (
                        <div className="p-3 text-xs text-zinc-500 font-medium text-center">
                          {searchError}
                        </div>
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>

            {/* Quick Pins shortcuts */}
            <div className="flex flex-wrap gap-1.5 mt-2">
              {[
                ...(userData?.savedPlaces || []).map((p: { label: string; address: string; lat: number; lng: number }) => ({
                  name: p.label, address: p.address, lat: p.lat, lng: p.lng, defaultType: "pickup" as const
                })),
                { name: "Chadoora (Budgam)", address: "Chadoora, Budgam, J&K", lat: 33.9189, lng: 74.7979, defaultType: "pickup" as const },
                { name: "Chanapora (Srinagar)", address: "Chanapora, Srinagar, J&K", lat: 34.0298, lng: 74.8052, defaultType: "drop" as const },
                { name: "Dal Lake (Srinagar)", address: "Dal Lake, Srinagar, J&K", lat: 34.0772, lng: 74.8727, defaultType: "drop" as const },
              ].map((item, idx) => {

                return (
                  <motion.button
                    key={`${item.name}-${idx}`}
                    type="button"
                    whileTap={{ scale: 0.93 }}
                    onClick={() => selectShortcut(item.address, item.lat, item.lng, item.defaultType)}
                    className={`min-h-11 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider rounded-lg transition-colors border ${
                      activeInput === "pickup"
                        ? "bg-emerald-50 hover:bg-emerald-100 border-emerald-200 text-emerald-700"
                        : activeInput === "drop"
                        ? "bg-blue-50 hover:bg-blue-100 border-blue-200 text-blue-700"
                        : "bg-zinc-100 hover:bg-zinc-200 border-zinc-200/60 text-zinc-600"
                    }`}
                  >
                    {item.name} {activeInput ? `→ ${activeInput}` : ""}
                  </motion.button>
                );
              })}
            </div>
          </motion.div>

          {/* DIVIDER */}
          <div className="h-px bg-zinc-100" />

          {searchError && <p role="status" className="text-sm text-amber-800">{searchError}</p>}
          {/* ══ STEP 1: CHOOSE VEHICLE ══ */}
          <motion.div variants={stepVariants} initial="hidden" animate="visible">
            <div className="flex items-center gap-2 mb-4">
              <span className="w-5 h-5 rounded-full bg-black text-white flex items-center justify-center text-[10px] font-black">2</span>
              <p className="text-xs font-bold text-zinc-400 uppercase tracking-widest">Choose Vehicle</p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-2 gap-2.5">
              {VEHICLES.map((v, i) => {
                const active = vehicle === v.id;
                return (
                  <motion.button
                    key={v.id}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: i * 0.05 }}
                    whileTap={{ scale: 0.95 }}
                    aria-pressed={active}
                    onClick={() => setVehicle(v.id as VehicleType)}
                    className={`relative p-3.5 rounded-2xl border flex items-center gap-3 text-left transition-colors ${
                      active ? "bg-black border-black text-white shadow-lg" : "bg-zinc-50 border-zinc-200 hover:border-zinc-300 text-zinc-800"
                    }`}
                  >
                    <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${active ? "bg-white text-black" : "bg-zinc-200 text-zinc-600"}`}>
                      <v.Icon size={16} />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold truncate leading-tight">{v.label}</p>
                      <p className={`text-[9px] mt-0.5 truncate ${active ? "text-zinc-400" : "text-zinc-400"}`}>{v.capacity}</p>
                    </div>
                  </motion.button>
                );
              })}
            </div>
          </motion.div>

          {/* DIVIDER */}
          <div className="h-px bg-zinc-100" />

          {/* ══ STEP 2: PASSENGER DETAILS ══ */}
          <motion.div variants={stepVariants} initial="hidden" animate="visible" transition={{ delay: 0.1 }}>
            <div className="flex items-center gap-2 mb-4">
              <span className="w-5 h-5 rounded-full bg-black text-white flex items-center justify-center text-[10px] font-black">3</span>
              <p className="text-xs font-bold text-zinc-400 uppercase tracking-widest">Contact & Notes</p>
            </div>

            <div className="space-y-3">
              {/* Mobile Phone */}
              <div className="flex items-center gap-3 bg-zinc-50 border border-zinc-200 rounded-2xl px-4 py-3 focus-within:border-black focus-within:bg-white transition-colors">
                <Phone size={14} className="text-zinc-400 shrink-0" />
                <input
                  type="tel" maxLength={15} aria-label="Mobile number"
                  value={mobile}
                  onChange={e => setMobile(e.target.value.replace(/\D/g, ""))}
                  placeholder="Enter 10-digit phone number"
                  className="flex-1 bg-transparent text-xs font-bold text-zinc-900 outline-none placeholder:text-zinc-400"
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {/* Passenger Count */}
                <div className="flex items-center gap-3 bg-zinc-50 border border-zinc-200 rounded-2xl px-4 py-3">
                  <User size={14} className="text-zinc-400 shrink-0" />
                  <div className="flex-1 flex items-center justify-between">
                    <span className="text-2xs font-bold text-zinc-500">Seat count:</span>
                    <select
                      value={passengerCount}
                      onChange={e => setPassengerCount(Number(e.target.value))}
                      className="bg-transparent text-xs font-bold text-zinc-900 outline-none"
                    >
                      {Array.from({ length: maxSeats }, (_, i) => i + 1).map(n => (
                        <option key={n} value={n}>{n} Seat{n > 1 ? "s" : ""}</option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Driver Instructions */}
                <div className="flex items-center gap-3 bg-zinc-50 border border-zinc-200 rounded-2xl px-4 py-3 focus-within:border-black focus-within:bg-white transition-colors">
                  <FileText size={14} className="text-zinc-400 shrink-0" />
                  <input
                    type="text"
                    value={notes}
                    onChange={e => setNotes(e.target.value)}
                    placeholder="Instructions for driver (luggage, etc)"
                    className="flex-1 bg-transparent text-xs font-bold text-zinc-900 outline-none placeholder:text-zinc-400"
                  />
                </div>
              </div>
            </div>
          </motion.div>

          {/* DIVIDER */}
          <div className="h-px bg-zinc-100" />

          <WeatherWidget lat={pickupLat} lng={pickupLng} />
          {/* ══ STEP 4: SCHEDULING SELECTION ══ */}
          <motion.div variants={stepVariants} initial="hidden" animate="visible" transition={{ delay: 0.2 }}>
            <div className="flex items-center gap-2 mb-4">
              <span className="w-5 h-5 rounded-full bg-black text-white flex items-center justify-center text-[10px] font-black">4</span>
              <p className="text-xs font-bold text-zinc-400 uppercase tracking-widest">Schedule Options</p>
            </div>

            <div className="flex bg-zinc-100 p-1 rounded-2xl mb-4">
              <motion.button
                whileTap={{ scale: 0.97 }}
                onClick={() => setScheduleMode("now")}
                className={`flex-1 py-2 text-xs font-bold rounded-xl transition ${scheduleMode === "now" ? "bg-white shadow-xs font-black text-black" : "text-gray-400"}`}
              >
                Book Now (Instant)
              </motion.button>
              <motion.button
                whileTap={{ scale: 0.97 }}
                onClick={() => setScheduleMode("later")}
                className={`flex-1 py-2 text-xs font-bold rounded-xl transition ${scheduleMode === "later" ? "bg-white shadow-xs font-black text-black" : "text-gray-400"}`}
              >
                Schedule Ride
              </motion.button>
            </div>

            <AnimatePresence>
              {scheduleMode === "later" && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  className="overflow-hidden space-y-3"
                >
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="flex items-center gap-3 bg-zinc-50 border border-zinc-200 rounded-2xl px-4 py-3">
                      <Calendar size={14} className="text-zinc-400" />
                      <input
                        type="date"
                        value={scheduleDate}
                        min={new Date().toISOString().split("T")[0]}
                        onChange={e => setScheduleDate(e.target.value)}
                        className="bg-transparent text-xs font-bold text-zinc-900 outline-none w-full"
                      />
                    </div>
                    <div className="flex items-center gap-3 bg-zinc-50 border border-zinc-200 rounded-2xl px-4 py-3">
                      <Clock size={14} className="text-zinc-400" />
                      <input
                        type="time"
                        value={scheduleTime}
                        onChange={e => setScheduleTime(e.target.value)}
                        className="bg-transparent text-xs font-bold text-zinc-900 outline-none w-full"
                      />
                    </div>
                  </div>

                  {(() => {
                    if (!scheduleDate || !scheduleTime) return null;
                    const d = new Date(`${scheduleDate}T${scheduleTime}`);
                    if (isNaN(d.getTime())) return null;
                    return (
                      <motion.div
                        initial={{ opacity: 0, scale: 0.95 }}
                        animate={{ opacity: 1, scale: 1 }}
                        className="bg-emerald-50 border border-emerald-100 p-3 py-2.5 rounded-2xl text-[10px] text-emerald-800 font-bold flex items-center gap-2"
                      >
                        <Clock size={12} className="text-emerald-600 animate-pulse shrink-0" />
                        <span className="truncate">
                          Scheduled pickup: {d.toLocaleString("en-US", {
                            weekday: 'short',
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit'
                          })}
                        </span>
                      </motion.div>
                    );
                  })()}
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>

        </div>

        {/* Dynamic validation messages and booking confirm CTA */}
        <div className="px-5 pt-3 pb-[max(12px,env(safe-area-inset-bottom))] bg-white border-t border-zinc-200 space-y-2">
          <AnimatePresence>
            {validationError && (
              <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className="bg-rose-50 border border-rose-100 p-3.5 rounded-2xl text-xs text-rose-600 font-bold flex items-start gap-2"
              >
                <Info size={14} className="shrink-0 mt-0.5" />
                <span>{validationError}</span>
              </motion.div>
            )}
          </AnimatePresence>

          <motion.button
            whileTap={{ scale: 0.97 }}
            onClick={handleContinue}
            disabled={continuing}
            className="w-full h-14 bg-zinc-950 hover:bg-black text-white font-black rounded-2xl text-xs tracking-wider uppercase transition flex items-center justify-center gap-2 shadow-lg"
          >
            {continuing ? "Pre-routing..." : scheduleMode === "later" ? "See scheduled fares" : "See rides and prices"}
            <ArrowRight size={14} />
          </motion.button>
        </div>

      </section>
    </div>
  );
}
