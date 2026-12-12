import React, { useState } from 'react';
import { Check, HelpCircle, Trash2 } from 'lucide-react';
import type { UnreadableCapture } from '../types/anpr';
import { formatTimeMsFa, toPersianDigits } from '../utils/plateTracker';

interface UnreadableMenuViewProps {
  captures: UnreadableCapture[];
  onResolveCapture: (capture: UnreadableCapture, manualPlateText: string) => void;
  onDeleteCapture: (id: string) => void;
}

export const UnreadableMenuView: React.FC<UnreadableMenuViewProps> = ({
  captures,
  onResolveCapture,
  onDeleteCapture,
}) => {
  const [inputs, setInputs] = useState<Record<string, string>>({});

  return (
    <section className="space-y-3">
      <div className="rounded-xl border border-slate-800 bg-[#131922] p-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <HelpCircle className="w-4 h-4 text-rose-400" />
          <div>
            <h2 className="text-sm font-bold text-white">منوی پلاک‌های ناخوانا و تکمیل دستی</h2>
            <p className="text-[11px] text-slate-400">
              خودروهایی که به علت سرعت، زاویه یا پوشش کامل خوانده نشده‌اند با عکس ذخیره می‌شوند.
            </p>
          </div>
        </div>
        <span className="text-xs font-mono-tabular text-rose-300 font-bold">
          {toPersianDigits(captures.length)} مورد
        </span>
      </div>

      {captures.length === 0 ? (
        <div className="rounded-xl border border-slate-800 bg-[#131922] p-8 text-center text-xs text-slate-400">
          در حال حاضر پلاک ناخوانایی در صف بررسی وجود ندارد.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {captures.map((cap) => {
            const val = inputs[cap.id] ?? cap.partialHint ?? '';
            return (
              <div
                key={cap.id}
                className="rounded-xl border border-slate-800 bg-[#131922] p-3 space-y-2.5"
              >
                <div className="flex gap-3">
                  <img
                    src={cap.plateCropDataUrl || cap.photoDataUrl}
                    alt="پلاک ناخوانا"
                    className="w-28 h-20 object-cover rounded-lg border border-slate-700 bg-black shrink-0"
                  />
                  <div className="text-xs space-y-1 min-w-0">
                    <div className="font-semibold text-rose-300">{cap.reason}</div>
                    <div className="text-slate-300">
                      {cap.vehicleModel} · {cap.vehicleColor}
                    </div>
                    <div className="text-[11px] text-slate-400 font-mono-tabular">
                      ساعت {formatTimeMsFa(cap.timestamp)} · {cap.laneLabel}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate">
                      {cap.location.label || `${cap.location.lat.toFixed(4)}, ${cap.location.lng.toFixed(4)}`}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={val}
                    onChange={(e) => setInputs((p) => ({ ...p, [cap.id]: e.target.value }))}
                    placeholder="مثال: ۱۲ ب ۳۴۵ ۱۱"
                    aria-label="ثبت دستی شماره پلاک"
                    className="flex-1 h-9 px-2.5 text-xs rounded-lg bg-[#0b0f14] border border-slate-700 text-white focus:outline-none focus:border-sky-500"
                  />
                  <button
                    type="button"
                    disabled={!val.trim()}
                    onClick={() => onResolveCapture(cap, val)}
                    className="h-9 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    ثبت پلاک
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteCapture(cap.id)}
                    aria-label="حذف مورد ناخوانا"
                    className="h-9 w-9 rounded-lg bg-slate-800 hover:bg-rose-900/60 text-slate-300 hover:text-rose-300 inline-flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
