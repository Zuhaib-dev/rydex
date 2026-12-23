"use client";

import Map, { Marker, type MapRef } from "react-map-gl/maplibre";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState } from "react";
import { LocateFixed } from "lucide-react";
import { VehicleGlyph } from "@/components/ride/RideMapMarkers";
import { getMapProps } from "@/lib/mapConfig";

export default function ShiftMap({point, heading, type}: {
  point: GeolocationCoordinates | null;
  heading: number | null;
  type?: string;
}) {
  const map = useRef<MapRef>(null);
  const [follow, setFollow] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const lat = point?.latitude, lng = point?.longitude;
  useEffect(() => {
    if (!loaded || !follow || lat == null || lng == null) return;
    map.current?.easeTo({center:[lng,lat],zoom:15.5,duration:600,essential:false});
  }, [lat,lng,follow,loaded]);
  return <>
    <Map ref={map} {...getMapProps()} initialViewState={{latitude:lat ?? 34.0837,longitude:lng ?? 74.7973,zoom:point ? 15.5 : 11}}
      onLoad={() => setLoaded(true)} onMoveStart={event => {if (event.originalEvent) setFollow(false);}}>
      {point && <Marker latitude={point.latitude} longitude={point.longitude} anchor="center" rotationAlignment="map" rotation={heading ?? 0}>
        <div aria-label="Your position" className="grid size-16 place-items-center rounded-full border border-emerald-300 bg-emerald-400/25 shadow-lg">
          {type ? <VehicleGlyph vehicleType={type} size={34}/> : <span className="size-5 rounded-full border-4 border-white bg-emerald-600"/>}
        </div>
      </Marker>}
    </Map>
    {!follow && point && <button onClick={() => setFollow(true)} aria-label="Center on me" className="absolute bottom-10 right-4 grid size-12 place-items-center rounded-full bg-white text-zinc-950 shadow"><LocateFixed size={21}/></button>}
  </>;
}
