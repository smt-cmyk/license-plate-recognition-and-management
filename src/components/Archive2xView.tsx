import React, { useState } from 'react';
import { Aperture, Bike, Images, MapPin, ShieldAlert, Trash2 } from 'lucide-react';
import type { ManualOncomingBurst, MotorcycleCapture, PlateSighting } from '../types/anpr';
import { formatDateFa, formatDwellFa, formatTimeMsFa, toPersianDigits } from '../utils/plateTracker';
import { IranPlateBadge } from './IranPlateBadge';

interface Archive2xViewProps {
  sightings: PlateSighting[];
  motorcycles: MotorcycleCapture[];
  manualBursts: ManualOncomingBurst[];
  onLocateOnMap: (sighting: PlateSighting) => void;
  onDeleteMotorcycle: (id: string) => void;
  onDeleteManualBurst: (id: string) => void;
}

export const Archive2xView: React.FC<Archive2xViewProps> = ({
  sightings,
  motorcycles,
  manualBursts,
  onLocateOnMap,
  onDeleteMotorcycle,
  onDeleteManualBurst,
}) => {
  const repeated = sightings.filter((s) => s.passNumber >= 2);
  const [subTab, setSubTab] = useState<'2x' | 'oncoming' | 'motorcycles'>('2x');
  const [expandedId, setExpandedId] = useState<string | null>(repeated[0]?.id ?? null);

  return (
    <section className="space-y-3">
      <div className="rounded-xl border border-slate-800 bg-[#131922] p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {subTab === '2x' ? (
            <Images className="w-4 h-4 text-amber-400" />
          ) : subTab === 'oncoming' ? (
            <Aperture className="w-4 h-4 text-cyan-400" />
          ) : (
            <Bike className="w-4 h-4 text-sky-400" />
          )}
          <div>
            <h2 className="text-sm font-bold text-white">
              {subTab === '2x'
                ? 'بایگانی ترددهای تکراری (۲X و ۳X)'
                : subTab === 'oncoming'
                  ? 'ثبت دستی روبرو (۵ فریم ادیت‌شده واضح)'
                  : 'عکسبرداری موتورسیکلت‌ها (فقط عکس)'}
            </h2>
            <p className="text-[11px] text-slate-400">
              {subTab === '2x'
                ? 'ذخیره ۵ عکس با کیفیت بالا از خودرو در عبور دوم و آژیر سه‌باره در عبور سوم'
                : subTab === 'oncoming'
                  ? '۵ فریم پشت‌سرهم از خودروهای عبوری از روبرو همراه با وضوح‌سازی خودکار و حذف محوشدگی'
                  : 'موتورسیکلت‌ها به‌طور خودکار شناسایی شده و فقط تصویر آن‌ها ذخیره می‌شود'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <button
            type="button"
            onClick={() => setSubTab('2x')}
            className={`h-8 px-2.5 rounded-lg border font-semibold cursor-pointer ${
              subTab === '2x'
                ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                : 'bg-[#0b0f14] border-slate-700 text-slate-400'
            }`}
          >
            ۲X ({toPersianDigits(repeated.length)})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('oncoming')}
            className={`h-8 px-2.5 rounded-lg border font-semibold inline-flex items-center gap-1 cursor-pointer ${
              subTab === 'oncoming'
                ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200'
                : 'bg-[#0b0f14] border-slate-700 text-slate-400'
            }`}
          >
            <Aperture className="w-3.5 h-3.5" />
            روبرو ۵× ({toPersianDigits(manualBursts.length)})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('motorcycles')}
            className={`h-8 px-2.5 rounded-lg border font-semibold inline-flex items-center gap-1 cursor-pointer ${
              subTab === 'motorcycles'
                ? 'bg-sky-500/20 border-sky-400/50 text-sky-200'
                : 'bg-[#0b0f14] border-slate-700 text-slate-400'
            }`}
          >
            <Bike className="w-3.5 h-3.5" />
            موتورسیکلت ({toPersianDigits(motorcycles.length)})
          </button>
        </div>
      </div>

      {subTab === '2x' ? (
        repeated.length === 0 ? (
          <div className="rounded-xl border border-slate-800 bg-[#131922] p-8 text-center text-xs text-slate-400">
            هنوز خودرویی برای بار دوم یا سوم از کادر عبور نکرده است. پس از عبور مجدد یک پلاک، ۵ عکس خودرو به‌طور خودکار در اینجا ذخیره می‌شود.
          </div>
        ) : (
          <div className="space-y-3">
            {repeated.map((s) => {
              const isOpen = expandedId === s.id;
              return (
                <div
                  key={s.id}
                  className="rounded-xl border border-slate-800 bg-[#131922] overflow-hidden"
                >
                  <div className="p-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <IranPlateBadge
                          plate={s.plate}
                          passNumber={s.passNumber}
                          alertLevel={s.alertLevel}
                          size="sm"
                        />
                        {s.passNumber >= 3 && (
                          <span className="text-[10px] text-rose-300 inline-flex items-center gap-1 font-semibold">
                            <ShieldAlert className="w-3 h-3" />
                            آژیر سنایی ۳X
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {s.vehicleModel} · {s.vehicleColor} · ورود {formatTimeMsFa(s.entryTimestamp)} · خروج{' '}
                        {formatTimeMsFa(s.exitTimestamp)} · {formatDwellFa(s.dwellMs)}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {formatDateFa(s.timestamp)} ·{' '}
                        {s.location.label || `${s.location.lat.toFixed(4)}, ${s.location.lng.toFixed(4)}`}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setExpandedId(isOpen ? null : s.id)}
                        className="h-8 px-2.5 rounded-lg bg-amber-500/15 text-amber-300 border border-amber-500/30 text-xs font-medium cursor-pointer"
                      >
                        {isOpen ? 'بستن ۵ عکس' : `مشاهده ${toPersianDigits(s.burstPhotos.length)} عکس`}
                      </button>
                      <button
                        type="button"
                        onClick={() => onLocateOnMap(s)}
                        className="h-8 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-300 text-xs inline-flex items-center gap-1 cursor-pointer"
                      >
                        <MapPin className="w-3.5 h-3.5" />
                        نقشه
                      </button>
                    </div>
                  </div>

                  {isOpen && (
                    <div className="p-3 pt-0 border-t border-slate-800/80 grid grid-cols-2 sm:grid-cols-5 gap-2 mt-2">
                      {s.burstPhotos.length === 0 ? (
                        <div className="col-span-full text-xs text-slate-500 py-3 text-center">
                          تصویر انفجاری برای این رکورد ثبت نشده است.
                        </div>
                      ) : (
                        s.burstPhotos.map((photo, idx) => (
                          <div key={idx} className="space-y-1">
                            <img
                              src={photo}
                              alt={`عکس ${idx + 1} از ${s.plate.displayText}`}
                              className="w-full h-24 object-cover rounded-lg border border-slate-700 bg-black"
                            />
                            <div className="text-[10px] text-center text-slate-400 font-mono-tabular">
                              فریم {toPersianDigits(idx + 1)} از ۵
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )
      ) : subTab === 'oncoming' ? (
        manualBursts.length === 0 ? (
          <div className="rounded-xl border border-slate-800 bg-[#131922] p-8 text-center text-xs text-slate-400">
            هنوز ثبت دستی انجام نشده است. هنگام عبور خودرو از روبرو، دکمه «روبرو ۵×» را در بالای دوربین بزنید تا ۵ فریم واضح و ادیت‌شده اینجا ذخیره شود.
          </div>
        ) : (
          <div className="space-y-3">
            {manualBursts.map((b) => (
              <div
                key={b.id}
                className="rounded-xl border border-slate-800 bg-[#131922] p-3 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-bold text-cyan-300">
                      ثبت دستی روبرو · ۵ فریم واضح‌سازی‌شده
                    </div>
                    <div className="text-[11px] text-slate-400 font-mono-tabular">
                      {formatDateFa(b.timestamp)} · {formatTimeMsFa(b.timestamp)} ·{' '}
                      {b.location.label || `${b.location.lat.toFixed(4)}, ${b.location.lng.toFixed(4)}`}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeleteManualBurst(b.id)}
                    title="حذف بسته ۵ فریمی"
                    className="h-7 w-7 rounded bg-rose-950/60 border border-rose-800/50 text-rose-300 inline-flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {b.frames.map((photo, idx) => (
                    <div key={idx} className="space-y-1">
                      <img
                        src={photo}
                        alt={`فریم روبرو ${idx + 1}`}
                        className="w-full h-24 object-cover rounded-lg border border-cyan-800/40 bg-black"
                      />
                      <div className="text-[10px] text-center text-slate-400 font-mono-tabular">
                        فریم {toPersianDigits(idx + 1)} از ۵
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )
      ) : motorcycles.length === 0 ? (
        <div className="rounded-xl border border-slate-800 bg-[#131922] p-8 text-center text-xs text-slate-400">
          هنوز موتورسیکلتی در کادر ثبت نشده است. به محض عبور موتورسیکلت، بدون خواندن پلاک فقط عکس آن ذخیره می‌شود.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {motorcycles.map((m) => (
            <div
              key={m.id}
              className="rounded-xl border border-slate-800 bg-[#131922] overflow-hidden"
            >
              <img
                src={m.cropDataUrl || m.photoDataUrl}
                alt={`${m.vehicleModel} - ${m.laneLabel}`}
                className="w-full h-40 object-cover bg-black border-b border-slate-800"
              />
              <div className="p-2.5 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="font-semibold text-white truncate">
                    {m.vehicleModel} · {m.vehicleColor}
                  </div>
                  <div className="text-[11px] text-slate-400 font-mono-tabular">
                    {formatDateFa(m.timestamp)} · {formatTimeMsFa(m.timestamp)} · {m.laneLabel}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onDeleteMotorcycle(m.id)}
                  title="حذف عکس"
                  className="h-7 w-7 rounded bg-rose-950/60 border border-rose-800/50 text-rose-300 inline-flex items-center justify-center shrink-0 cursor-pointer"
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
