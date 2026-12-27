import React, { useEffect, useRef } from "react";
import L from "leaflet";
import { cn } from "../../lib/utils";
import type { LatLng } from "../../types";

export interface MapMarkerSpec {
  id: string;
  position: LatLng;
  kind: "restaurant" | "customer" | "rider" | "rider-idle";
  label: string;
  sublabel?: string;
}

export interface MapRouteSpec {
  points: LatLng[];
  color?: string;
  dashed?: boolean;
}

function buildMarkerIcon(kind: MapMarkerSpec["kind"], label: string): L.DivIcon {
  if (kind === "rider") {
    return L.divIcon({
      className: "tl-custom-marker",
      html: `
        <div style="position:relative;width:40px;height:40px;display:flex;align-items:center;justify-content:center;">
          <span class="tl-pulse-ring" style="position:absolute;left:50%;top:50%;width:32px;height:32px;border-radius:9999px;background:#E76814;opacity:0.4;"></span>
          <div style="position:relative;width:32px;height:32px;border-radius:9999px;background:#E76814;border:3px solid #fff;box-shadow:0 4px 12px rgba(35,20,16,.3);display:flex;align-items:center;justify-content:center;color:#fff;font-size:14px;">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="18.5" cy="17.5" r="3.5"/><circle cx="5.5" cy="17.5" r="3.5"/><circle cx="15" cy="5" r="1"/><path d="M12 17.5V14l-3-3 4-3 2 3h2"/></svg>
          </div>
        </div>
      `,
      iconSize: [40, 40],
      iconAnchor: [20, 20],
    });
  }

  if (kind === "rider-idle") {
    return L.divIcon({
      className: "tl-custom-marker",
      html: `
        <div style="width:26px;height:26px;border-radius:9999px;background:#10B981;border:2.5px solid #fff;box-shadow:0 3px 10px rgba(16,185,129,.35);display:flex;align-items:center;justify-content:center;color:#fff;font-size:10px;font-weight:800;">
          R
        </div>
      `,
      iconSize: [26, 26],
      iconAnchor: [13, 13],
    });
  }

  if (kind === "restaurant") {
    return L.divIcon({
      className: "tl-custom-marker",
      html: `
        <div style="width:32px;height:32px;border-radius:10px;background:#891A10;border:2.5px solid #fff;box-shadow:0 4px 12px rgba(137,26,16,.35);display:flex;align-items:center;justify-content:center;color:#fff;">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m2 7 4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7"/><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><path d="M2 7h20"/></svg>
        </div>
      `,
      iconSize: [32, 32],
      iconAnchor: [16, 16],
    });
  }

  return L.divIcon({
    className: "tl-custom-marker",
    html: `
      <div style="width:30px;height:30px;border-radius:9999px;background:#231410;border:2.5px solid #fff;box-shadow:0 4px 12px rgba(35,20,16,.35);display:flex;align-items:center;justify-content:center;color:#fff;" title="${label}">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>
      </div>
    `,
    iconSize: [30, 30],
    iconAnchor: [15, 15],
  });
}

export function DeliveryMap({
  markers,
  routes = [],
  className,
  showLegend = true,
  onMapClick,
}: {
  markers: MapMarkerSpec[];
  routes?: MapRouteSpec[];
  className?: string;
  showLegend?: boolean;
  onMapClick?: (coords: LatLng) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const hasFittedRef = useRef(false);
  const onMapClickRef = useRef(onMapClick);
  onMapClickRef.current = onMapClick;

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const initial = markers[0]?.position ?? { lat: 12.9716, lng: 77.614 };
    const map = L.map(containerRef.current, {
      center: [initial.lat, initial.lng],
      zoom: 14,
      zoomControl: false,
    });

    L.control.zoom({ position: "bottomright" }).addTo(map);

    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 19,
    }).addTo(map);

    const group = L.layerGroup().addTo(map);
    mapRef.current = map;
    layerGroupRef.current = group;

    map.on("click", (ev: L.LeafletMouseEvent) => {
      if (onMapClickRef.current) {
        onMapClickRef.current({ lat: ev.latlng.lat, lng: ev.latlng.lng });
      }
    });

    return () => {
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
      hasFittedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();

    routes.forEach((route) => {
      if (route.points.length < 2) return;
      L.polyline(
        route.points.map((p) => [p.lat, p.lng] as L.LatLngTuple),
        {
          color: route.color ?? "#E76814",
          weight: route.dashed ? 3 : 4,
          opacity: route.dashed ? 0.65 : 0.92,
          dashArray: route.dashed ? "8 8" : undefined,
        }
      ).addTo(group);
    });

    markers.forEach((m) => {
      const marker = L.marker([m.position.lat, m.position.lng], {
        icon: buildMarkerIcon(m.kind, m.label),
      }).addTo(group);
      marker.bindPopup(
        `<div style="min-width:140px"><strong style="font-size:13px">${m.label}</strong>${
          m.sublabel ? `<div style="font-size:11px;color:#6C5249;margin-top:2px">${m.sublabel}</div>` : ""
        }</div>`
      );
    });

    if (!hasFittedRef.current && markers.length > 0) {
      const bounds = L.latLngBounds(markers.map((m) => [m.position.lat, m.position.lng] as L.LatLngTuple));
      map.fitBounds(bounds.pad(0.28), { maxZoom: 15 });
      hasFittedRef.current = true;
    }
  }, [markers, routes]);

  return (
    <div
      className={cn(
        "relative w-full overflow-hidden rounded-2xl border border-[#E5DEC9] bg-[#F3EFE4]",
        className
      )}
    >
      <div ref={containerRef} className="h-full w-full min-h-[300px]" />
      {showLegend && (
        <div className="pointer-events-none absolute left-3 top-3 z-[400] flex flex-wrap items-center gap-2 rounded-xl border border-[#E5DEC9] bg-white/92 px-3 py-1.5 text-[11px] font-semibold text-[#231410] shadow-sm backdrop-blur-sm">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-[#891A10]" /> Kitchen
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#E76814]" /> Rider
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#231410]" /> Drop-off
          </span>
        </div>
      )}
    </div>
  );
}
