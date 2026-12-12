import React, { useMemo, useState } from 'react';
import { MapPin, Search, Trash2 } from 'lucide-react';
import type { PlateSighting } from '../types/anpr';
import {
  formatDateFa,
  formatDwellFa,
  formatTimeMsFa,
  searchAndFilterSightings,
  toPersianDigits,
} from '../utils/plateTracker';
import { IranPlateBadge } from './IranPlateBadge';

interface HistorySearchViewProps {
  sightings: PlateSighting[];
  onLocateOnMap: (sighting: PlateSighting) => void;
  onDeleteSighting: (id: string) => void;
}

export const HistorySearchView: React.FC<HistorySearchViewProps> = ({
  sightings,
  onLocateOnMap,
  onDeleteSighting,
}) => {
  const [query, setQuery] = useState('');
  const [dateStr, setDateStr] = useState('');
  const [fromTime, setFromTime] = useState('');
  const [toTime, setToTime] = useState('');
  const [passFilter, setPassFilter] = useState<'all' | '2x+' | '3x+'>('all');
  const [vehicleModel, setVehicleModel] = useState('all');

  const uniqueModels = useMemo(
    () => Array.from(new Set(sightings.map((s) => s.vehicleModel))).sort(),
    [sightings]
  );

  const results = useMemo(
    () =>
      searchAndFilterSightings(sightings, {
        query,
        dateStr,
        fromTime,
        toTime,
        passFilter,
        vehicleModel,
      }),
    [sightings, query, dateStr, fromTime, toTime, passFilter, vehicleModel]
  );

  return (
    <section className="space-y-3">
      <div className="rounded-xl border border-slate-800 bg-[#131922] p-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-white flex items-center gap-1.5">
            <Search className="w-4 h-4 text-sky-400" />
            جستجو و فیلتر پیشرفته پلاک‌ها
          </h2>
          <span className="text-xs font-mono-tabular text-sky-300">
            {toPersianDigits(results.length)} از {toPersianDigits(sightings.length)}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="شماره پلاک، استان، خیابان..."
            aria-label="جستجوی پلاک یا مکان"
            className="col-span-2 h-9 px-2.5 rounded-lg bg-[#0b0f14] border border-slate-700 text-white focus:outline-none focus:border-sky-500"
          />

          <input
            type="date"
            value={dateStr}
            onChange={(e) => setDateStr(e.target.value)}
            aria-label="فیلتر تاریخ"
            className="h-9 px-2 rounded-lg bg-[#0b0f14] border border-slate-700 text-slate-200 font-mono-tabular"
          />

          <div className="flex items-center gap-1">
            <input
              type="time"
              value={fromTime}
              onChange={(e) => setFromTime(e.target.value)}
              aria-label="از ساعت"
              className="w-1/2 h-9 px-1.5 rounded-lg bg-[#0b0f14] border border-slate-700 text-slate-200 font-mono-tabular"
            />
            <input
              type="time"
              value={toTime}
              onChange={(e) => setToTime(e.target.value)}
              aria-label="تا ساعت"
              className="w-1/2 h-9 px-1.5 rounded-lg bg-[#0b0f14] border border-slate-700 text-slate-200 font-mono-tabular"
            />
          </div>

          <select
            value={passFilter}
            onChange={(e) => setPassFilter(e.target.value as 'all' | '2x+' | '3x+')}
            aria-label="فیلتر تکرار تردد"
            className="h-9 px-2 rounded-lg bg-[#0b0f14] border border-slate-700 text-slate-200"
          >
            <option value="all">همه عبورها</option>
            <option value="2x+">فقط ۲X به بالا</option>
            <option value="3x+">فقط آژیر ۳X+</option>
          </select>

          <select
            value={vehicleModel}
            onChange={(e) => setVehicleModel(e.target.value)}
            aria-label="فیلتر مدل خودرو"
            className="h-9 px-2 rounded-lg bg-[#0b0f14] border border-slate-700 text-slate-200"
          >
            <option value="all">همه مدل‌ها</option>
            {uniqueModels.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </div>
      </div>

      {results.length === 0 ? (
        <div className="rounded-xl border border-slate-800 bg-[#131922] p-8 text-center text-xs text-slate-400">
          رکوردی مطابق با شرایط جستجو یافت نشد.
        </div>
      ) : (
        <div className="rounded-xl border border-slate-800 bg-[#131922] divide-y divide-slate-800/80">
          {results.map((s) => (
            <div
              key={s.id}
              className="p-3 flex flex-wrap items-center justify-between gap-2.5 text-xs"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                {s.thumbnailDataUrl && (
                  <img
                    src={s.thumbnailDataUrl}
                    alt={s.plate.displayText}
                    className="w-16 h-11 object-cover rounded border border-slate-700 bg-black shrink-0"
                  />
                )}
                <div className="space-y-1 min-w-0">
                  <IranPlateBadge
                    plate={s.plate}
                    passNumber={s.passNumber}
                    alertLevel={s.alertLevel}
                    size="sm"
                  />
                  <div className="text-[11px] text-slate-400 truncate">
                    {s.vehicleModel} ({s.vehicleColor}) · {s.plate.provinceName} · ورود{' '}
                    <span className="text-sky-300 font-mono-tabular">
                      {formatTimeMsFa(s.entryTimestamp)}
                    </span>{' '}
                    · خروج{' '}
                    <span className="font-mono-tabular">{formatTimeMsFa(s.exitTimestamp)}</span> ·
                    حضور {formatDwellFa(s.dwellMs)}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {formatDateFa(s.timestamp)} · {s.location.label || `${s.location.lat.toFixed(4)}, ${s.location.lng.toFixed(4)}`}
                    {s.recoveredFromOcclusion ? ' · تکمیل‌شده از حافظه نیمه‌پوشیده' : ''}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onLocateOnMap(s)}
                  className="h-8 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-300 inline-flex items-center gap-1 cursor-pointer"
                >
                  <MapPin className="w-3.5 h-3.5" />
                  نقشه
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteSighting(s.id)}
                  aria-label="حذف رکورد"
                  className="h-8 w-8 rounded-lg bg-slate-800 hover:bg-rose-900/60 text-slate-400 hover:text-rose-300 inline-flex items-center justify-center cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
};
