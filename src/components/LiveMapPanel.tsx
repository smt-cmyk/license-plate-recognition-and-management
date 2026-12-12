import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Calendar, MapPin, Navigation } from 'lucide-react';
import type { GeoPoint, PlateSighting, RoutePoint } from '../types/anpr';
import {
  computeRouteDistanceKm,
  computeRouteStops,
  formatDateFa,
  formatDwellFa,
  formatTimeMsFa,
  getAvailableRouteDates,
  toLocalDateKey,
  toPersianDigits,
} from '../utils/plateTracker';

interface LiveMapPanelProps {
  currentLocation: GeoPoint;
  sightings: PlateSighting[];
  routePoints: RoutePoint[];
  selectedSightingId: string | null;
  onSelectSighting: (sighting: PlateSighting) => void;
  stopMinSeconds: number;
  compactHeight?: boolean;
}

/**
 * 100% Offline-capable Tactical Grid Tile Layer (zero external Google Maps dependency).
 * Draws dark street grid locally on canvas even without internet.
 */
function createOfflineGridLayer(): L.GridLayer {
  const Grid = L.GridLayer.extend({
    createTile() {
      const tile = document.createElement('canvas');
      const size = this.getTileSize();
      tile.width = size.x;
      tile.height = size.y;
      const ctx = tile.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#0d131c';
        ctx.fillRect(0, 0, size.x, size.y);

        ctx.strokeStyle = '#182231';
        ctx.lineWidth = 1;
        for (let i = 0; i <= size.x; i += 32) {
          ctx.beginPath();
          ctx.moveTo(i, 0);
          ctx.lineTo(i, size.y);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(0, i);
          ctx.lineTo(size.x, i);
          ctx.stroke();
        }

        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(0, 0, size.x, size.y);
      }
      return tile;
    },
  });
  return new (Grid as unknown as new () => L.GridLayer)();
}

export const LiveMapPanel: React.FC<LiveMapPanelProps> = ({
  currentLocation,
  sightings,
  routePoints,
  selectedSightingId,
  onSelectSighting,
  stopMinSeconds,
  compactHeight = false,
}) => {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);

  const [selectedDate, setSelectedDate] = useState<string>('all');

  const availableDates = useMemo(
    () => getAvailableRouteDates(routePoints),
    [routePoints]
  );

  const filteredRoutePoints = useMemo(() => {
    if (selectedDate === 'all') return routePoints;
    return routePoints.filter((p) => toLocalDateKey(p.timestamp) === selectedDate);
  }, [routePoints, selectedDate]);

  const filteredSightings = useMemo(() => {
    if (selectedDate === 'all') return sightings;
    return sightings.filter(
      (s) => toLocalDateKey(s.entryTimestamp || s.timestamp) === selectedDate
    );
  }, [sightings, selectedDate]);

  const stops = useMemo(
    () => computeRouteStops(filteredRoutePoints, stopMinSeconds),
    [filteredRoutePoints, stopMinSeconds]
  );

  const totalDistanceKm = useMemo(
    () => computeRouteDistanceKm(filteredRoutePoints),
    [filteredRoutePoints]
  );

  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [currentLocation.lat, currentLocation.lng],
      zoom: 15,
      zoomControl: false,
      attributionControl: false,
    });

    createOfflineGridLayer().addTo(map);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      opacity: 0.35,
    }).addTo(map);

    const group = L.layerGroup().addTo(map);
    mapRef.current = map;
    layerGroupRef.current = group;

    const resizeTimer = window.setTimeout(() => map.invalidateSize(), 150);

    return () => {
      window.clearTimeout(resizeTimer);
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    };
  }, []);

  useEffect(() => {
    mapRef.current?.invalidateSize();
  }, [compactHeight]);

  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();

    // 1. Daily Route Polyline
    if (filteredRoutePoints.length >= 2) {
      const latlngs: L.LatLngExpression[] = filteredRoutePoints.map((p) => [p.lat, p.lng]);
      L.polyline(latlngs, {
        color: '#38bdf8',
        weight: 3.5,
        opacity: 0.85,
      }).addTo(group);
    }

    // 2. Route Stops with Dwell Duration
    for (const stop of stops) {
      L.circleMarker([stop.lat, stop.lng], {
        radius: 6,
        color: '#f59e0b',
        fillColor: '#f59e0b',
        fillOpacity: 0.9,
        weight: 2,
      })
        .bindPopup(
          `<div dir="rtl" style="font-family:Vazirmatn,sans-serif;font-size:12px;">
            <b>توقف: ${stop.streetName}</b><br/>
            مدت توقف: ${formatDwellFa(stop.durationMs)}<br/>
            ${formatTimeMsFa(stop.startTimestamp)} تا ${formatTimeMsFa(stop.endTimestamp)}
          </div>`
        )
        .addTo(group);
    }

    // 3. Sighting Markers
    for (const s of filteredSightings.slice(0, 60)) {
      const isSelected = s.id === selectedSightingId;
      const color =
        s.passNumber >= 3 ? '#f43f5e' : s.passNumber === 2 ? '#f59e0b' : '#10b981';

      const marker = L.circleMarker([s.location.lat, s.location.lng], {
        radius: isSelected ? 8 : 5,
        color: isSelected ? '#ffffff' : color,
        fillColor: color,
        fillOpacity: 0.95,
        weight: isSelected ? 2.5 : 1.5,
      }).addTo(group);

      marker.bindPopup(
        `<div dir="rtl" style="font-family:Vazirmatn,sans-serif;font-size:12px;">
          <b>${s.plate.displayText}</b> (${toPersianDigits(s.passNumber)}X)<br/>
          ${s.vehicleModel} · ${s.vehicleColor}<br/>
          ورود: ${formatTimeMsFa(s.entryTimestamp)} · حضور: ${formatDwellFa(s.dwellMs)}
        </div>`
      );
      marker.on('click', () => onSelectSighting(s));

      if (isSelected) {
        map.panTo([s.location.lat, s.location.lng], { animate: true });
      }
    }

    // 4. Current Vehicle GPS Pin
    L.circleMarker([currentLocation.lat, currentLocation.lng], {
      radius: 7,
      color: '#ffffff',
      fillColor: '#0ea5e9',
      fillOpacity: 1,
      weight: 2,
    }).addTo(group);
  }, [
    currentLocation,
    filteredSightings,
    filteredRoutePoints,
    stops,
    selectedSightingId,
    onSelectSighting,
  ]);

  const handleRecenter = () => {
    mapRef.current?.setView([currentLocation.lat, currentLocation.lng], 15, { animate: true });
  };

  return (
    <section
      aria-label="نقشه مسیر و لوکیشن آفلاین"
      className="rounded-lg border border-white/10 bg-[#0d1117] overflow-hidden flex flex-col"
    >
      <div className="px-2.5 py-1.5 bg-[#121720] border-b border-white/10 flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
        <div className="flex items-center gap-1.5 min-w-0">
          <MapPin className="w-3.5 h-3.5 text-sky-400 shrink-0" />
          <span className="font-semibold text-white truncate max-w-[140px]">
            {currentLocation.label || 'موقعیت آفلاین'}
          </span>
          <span className="text-slate-400 font-mono-tabular shrink-0">
            · {toPersianDigits(currentLocation.speedKmh ?? 0)} km/h
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {availableDates.length > 0 && (
            <label className="inline-flex items-center gap-1 bg-[#1b222e] border border-white/10 rounded px-1.5 h-6">
              <Calendar className="w-3 h-3 text-teal-400" />
              <select
                aria-label="انتخاب روز مسیر"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="bg-transparent text-slate-200 text-[10px] outline-none cursor-pointer"
              >
                <option value="all" className="bg-[#121720]">
                  همه روزها
                </option>
                {availableDates.map((d) => (
                  <option key={d} value={d} className="bg-[#121720]">
                    {formatDateFa(new Date(`${d}T12:00:00`).getTime())}
                  </option>
                ))}
              </select>
            </label>
          )}

          <span className="text-sky-300 font-mono-tabular">
            {toPersianDigits(totalDistanceKm.toFixed(2))} ک‌م
          </span>

          <span className="text-amber-300 font-mono-tabular">
            توقف: {toPersianDigits(stops.length)}
          </span>

          <button
            type="button"
            onClick={handleRecenter}
            title="تمرکز روی موقعیت فعلی"
            className="h-6 px-2 rounded bg-[#1b222e] hover:bg-slate-700 border border-white/10 text-sky-300 inline-flex items-center gap-1 cursor-pointer"
          >
            <Navigation className="w-3 h-3" />
            <span>مرکز</span>
          </button>
        </div>
      </div>

      <div
        ref={mapContainerRef}
        className={`w-full bg-[#0b1018] ${
          compactHeight
            ? 'h-[calc(100dvh-215px)] min-h-[290px]'
            : 'h-[260px] lg:h-[340px]'
        }`}
      />

      {stops.length > 0 && (
        <div className="px-2.5 py-1.5 bg-[#10151d] border-t border-white/10 flex items-center gap-2 overflow-x-auto text-[11px]">
          <span className="text-slate-400 shrink-0">توقف‌های مسیر:</span>
          {stops.slice(-4).map((st) => (
            <span
              key={st.id}
              className="px-2 py-0.5 rounded bg-amber-500/10 border border-amber-500/30 text-amber-200 whitespace-nowrap font-mono-tabular"
            >
              {st.streetName} ({formatDwellFa(st.durationMs)})
            </span>
          ))}
        </div>
      )}
    </section>
  );
};
