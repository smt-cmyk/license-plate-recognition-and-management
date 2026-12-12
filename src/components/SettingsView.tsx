import React, { useEffect, useState } from 'react';
import { Bell, Camera, Cpu, MapPin, ShieldCheck, Trash2 } from 'lucide-react';
import type { MonitorSettings } from '../types/anpr';
import { play2xAlarm, play3xSirenAlarm, speakBehaviorWarningFa } from '../utils/alarmAudio';
import { classifyVideoInputDevice, type VideoInputSummary } from '../utils/cameraDevices';
import { toPersianDigits } from '../utils/plateTracker';

interface SettingsViewProps {
  settings: MonitorSettings;
  onUpdateSettings: (patch: Partial<MonitorSettings>) => void;
  onClearAllData: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  onUpdateSettings,
  onClearAllData,
}) => {
  const [confirmClear, setConfirmClear] = useState(false);
  const [videoDevices, setVideoDevices] = useState<VideoInputSummary[]>([]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return;
    let active = true;
    const refresh = async () => {
      try {
        const all = await navigator.mediaDevices.enumerateDevices();
        if (!active) return;
        const cams = all
          .filter((d) => d.kind === 'videoinput')
          .map((d, idx) => {
            const label = d.label || `دوربین ${toPersianDigits(idx + 1)}`;
            return {
              deviceId: d.deviceId,
              label,
              kind: classifyVideoInputDevice(label),
            };
          });
        setVideoDevices(cams);
      } catch {
        // Ignore device enumeration restrictions
      }
    };
    void refresh();
    navigator.mediaDevices.addEventListener?.('devicechange', refresh);
    return () => {
      active = false;
      navigator.mediaDevices.removeEventListener?.('devicechange', refresh);
    };
  }, []);

  return (
    <section className="space-y-3 text-xs">
      {/* High-Res Camera, External Night Camera, Phone Lens & Optics */}
      <div className="rounded-xl border border-slate-800 bg-[#131922] p-3.5 space-y-3">
        <h2 className="text-sm font-bold text-white flex items-center gap-1.5">
          <Camera className="w-4 h-4 text-sky-400" />
          دوربین شب خارجی (4K)، لنز گوشی و اپتیک
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <label className="space-y-1">
            <span className="text-slate-400 block">اولویت دوربین و لنز</span>
            <select
              value={settings.cameraDeviceMode}
              onChange={(e) =>
                onUpdateSettings({
                  cameraDeviceMode: e.target.value as MonitorSettings['cameraDeviceMode'],
                })
              }
              className="w-full h-9 px-2 rounded-lg bg-[#0b0f14] border border-slate-700 text-white"
            >
              <option value="external-night">دوربین خارجی باکیفیت در شب + لنز گوشی</option>
              <option value="phone-lens-only">فقط از لنز گوشی استفاده شود</option>
              <option value="auto">انتخاب خودکار بهترین حسگر</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-slate-400 block">رزولوشن دوربین شب / خارجی</span>
            <select
              value={settings.nightResolution}
              onChange={(e) =>
                onUpdateSettings({
                  nightResolution: e.target.value as MonitorSettings['nightResolution'],
                })
              }
              className="w-full h-9 px-2 rounded-lg bg-[#0b0f14] border border-slate-700 text-white font-mono-tabular"
            >
              <option value="3840x2160">4K UHD (3840×2160) — فوق‌باکیفیت</option>
              <option value="2560x1440">2K QHD (2560×1440)</option>
              <option value="1920x1080">Full HD (1920×1080)</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-slate-400 block">رزولوشن تصویربرداری عادی</span>
            <select
              value={settings.resolution}
              onChange={(e) =>
                onUpdateSettings({
                  resolution: e.target.value as MonitorSettings['resolution'],
                })
              }
              className="w-full h-9 px-2 rounded-lg bg-[#0b0f14] border border-slate-700 text-white font-mono-tabular"
            >
              <option value="3840x2160">4K UHD (3840×2160)</option>
              <option value="1920x1080">Full HD (1920×1080)</option>
              <option value="1280x720">HD (1280×720)</option>
            </select>
          </label>

          {videoDevices.length > 0 && (
            <label className="space-y-1 sm:col-span-2">
              <span className="text-slate-400 block">دوربین متصل (خارجی USB/UVC یا لنز گوشی)</span>
              <select
                value={settings.selectedDeviceId}
                onChange={(e) => onUpdateSettings({ selectedDeviceId: e.target.value })}
                className="w-full h-9 px-2 rounded-lg bg-[#0b0f14] border border-slate-700 text-white"
              >
                <option value="">انتخاب هوشمند خودکار</option>
                {videoDevices.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.kind === 'external' ? '[خارجی] ' : '[لنز گوشی] '}
                    {d.label}
                  </option>
                ))}
              </select>
            </label>
          )}

          <label className="space-y-1">
            <span className="text-slate-400 block">لنز گوشی</span>
            <select
              value={settings.facingMode}
              onChange={(e) =>
                onUpdateSettings({ facingMode: e.target.value as 'environment' | 'user' })
              }
              className="w-full h-9 px-2 rounded-lg bg-[#0b0f14] border border-slate-700 text-white"
            >
              <option value="environment">لنز پشت گوشی (اصلی)</option>
              <option value="user">لنز جلو گوشی</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-slate-400 block">نرخ پردازش موازی (FPS)</span>
            <select
              value={settings.scanFps}
              onChange={(e) => onUpdateSettings({ scanFps: Number(e.target.value) })}
              className="w-full h-9 px-2 rounded-lg bg-[#0b0f14] border border-slate-700 text-white font-mono-tabular"
            >
              <option value={4}>۴ فریم/ثانیه</option>
              <option value={6}>۶ فریم/ثانیه</option>
              <option value={10}>۱۰ فریم/ثانیه (فوق‌سریع)</option>
              <option value={15}>۱۵ فریم/ثانیه (بالاترین سرعت عمل / توربو)</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-slate-400 block">
              بزرگ‌نمایی دیجیتال ({toPersianDigits(settings.zoomLevel.toFixed(1))}×)
            </span>
            <input
              type="range"
              min="1"
              max="3"
              step="0.2"
              value={settings.zoomLevel}
              onChange={(e) => onUpdateSettings({ zoomLevel: Number(e.target.value) })}
              className="w-full accent-sky-500"
            />
          </label>

          <label className="space-y-1">
            <span className="text-slate-400 block">
              روشنایی ({toPersianDigits(settings.brightness)}٪)
            </span>
            <input
              type="range"
              min="80"
              max="140"
              value={settings.brightness}
              onChange={(e) => onUpdateSettings({ brightness: Number(e.target.value) })}
              className="w-full accent-sky-500"
            />
          </label>

          <label className="space-y-1">
            <span className="text-slate-400 block">
              کنتراست پلاک ({toPersianDigits(settings.contrast)}٪)
            </span>
            <input
              type="range"
              min="90"
              max="155"
              value={settings.contrast}
              onChange={(e) => onUpdateSettings({ contrast: Number(e.target.value) })}
              className="w-full accent-sky-500"
            />
          </label>
        </div>

        <div className="flex flex-wrap gap-3 pt-1">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.hdrEnhance}
              onChange={(e) => onUpdateSettings({ hdrEnhance: e.target.checked })}
              className="w-4 h-4 accent-sky-500"
            />
            <span>بهبود کنتراست HDR پلاک</span>
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.nightBoost}
              onChange={(e) => onUpdateSettings({ nightBoost: e.target.checked })}
              className="w-4 h-4 accent-sky-500"
            />
            <span>تقویت دید در شب</span>
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.nightAntiGlare}
              onChange={(e) => onUpdateSettings({ nightAntiGlare: e.target.checked })}
              className="w-4 h-4 accent-sky-500"
            />
            <span>ضد بازتاب نور چراغ (Anti-Glare)</span>
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.nightIrMonochrome}
              onChange={(e) => onUpdateSettings({ nightIrMonochrome: e.target.checked })}
              className="w-4 h-4 accent-sky-500"
            />
            <span>حالت مادون‌قرمز کنتراست بالا (IR)</span>
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.autoNightDetection}
              onChange={(e) => onUpdateSettings({ autoNightDetection: e.target.checked })}
              className="w-4 h-4 accent-sky-500"
            />
            <span>فعال‌سازی خودکار شب در تاریکی</span>
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.torchEnabled}
              onChange={(e) => onUpdateSettings({ torchEnabled: e.target.checked })}
              className="w-4 h-4 accent-sky-500"
            />
            <span>فلاش / چراغ دوربین</span>
          </label>
        </div>

        <label className="space-y-1 block max-w-xs pt-1">
          <span className="text-slate-400 block">
            گین نوردهی شب ({toPersianDigits(settings.exposureGain.toFixed(1))}×)
          </span>
          <input
            type="range"
            min="1"
            max="2.4"
            step="0.1"
            value={settings.exposureGain}
            onChange={(e) => onUpdateSettings({ exposureGain: Number(e.target.value) })}
            className="w-full accent-sky-500"
          />
        </label>
      </div>

      {/* Electronic Image Stabilization (Anti-Shake EIS) */}
      <div className="rounded-xl border border-slate-800 bg-[#131922] p-3.5 space-y-3">
        <h2 className="text-sm font-bold text-white flex items-center gap-1.5">
          <ShieldCheck className="w-4 h-4 text-emerald-400" />
          لرزش‌گیر الکترونیکی دوربین در حرکت (Anti-Shake EIS)
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.stabilizationEnabled}
              onChange={(e) => onUpdateSettings({ stabilizationEnabled: e.target.checked })}
              className="w-4 h-4 accent-emerald-500"
            />
            <span>فعال‌سازی لرزش‌گیر برای خوانایی پلاک و عکس‌های ۲X</span>
          </label>

          <label className="space-y-1">
            <span className="text-slate-400 block">شدت حذف لرزش جاده</span>
            <select
              value={settings.stabilizationStrength}
              onChange={(e) =>
                onUpdateSettings({
                  stabilizationStrength: e.target.value as 'standard' | 'strong',
                })
              }
              disabled={!settings.stabilizationEnabled}
              className="w-full h-9 px-2 rounded-lg bg-[#0b0f14] border border-slate-700 text-white disabled:opacity-50"
            >
              <option value="standard">استاندارد (جاده شهری)</option>
              <option value="strong">قوی (دست‌انداز و جاده ناهموار)</option>
            </select>
          </label>
        </div>
      </div>

      {/* Parallel 10-Car Engine & Occlusion Memory */}
      <div className="rounded-xl border border-slate-800 bg-[#131922] p-3.5 space-y-3">
        <h2 className="text-sm font-bold text-white flex items-center gap-1.5">
          <Cpu className="w-4 h-4 text-sky-400" />
          پایش موازی همزمان (۱۰ خودرو) و حافظه پلاک نیمه‌پوشیده
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <label className="space-y-1">
            <span className="text-slate-400 block">
              ظرفیت کانال‌های موازی ({toPersianDigits(settings.parallelWorkers)} خودرو همزمان)
            </span>
            <input
              type="range"
              min="4"
              max="12"
              step="1"
              value={settings.parallelWorkers}
              onChange={(e) => onUpdateSettings({ parallelWorkers: Number(e.target.value) })}
              className="w-full accent-sky-500"
            />
          </label>

          <label className="space-y-1">
            <span className="text-slate-400 block">
              حداقل فاصله ثبت عبور مجدد ({toPersianDigits(settings.cooldownSeconds)} ثانیه)
            </span>
            <input
              type="range"
              min="4"
              max="45"
              value={settings.cooldownSeconds}
              onChange={(e) => onUpdateSettings({ cooldownSeconds: Number(e.target.value) })}
              className="w-full accent-sky-500"
            />
          </label>

          <label className="space-y-1">
            <span className="text-slate-400 block">حالت ترافیک شبیه‌ساز</span>
            <select
              value={settings.trafficDensity}
              onChange={(e) =>
                onUpdateSettings({
                  trafficDensity: e.target.value as MonitorSettings['trafficDensity'],
                })
              }
              className="w-full h-9 px-2 rounded-lg bg-[#0b0f14] border border-slate-700 text-white"
            >
              <option value="heavy10">تراکم بالا — ۱۰ خودرو همزمان در کادر</option>
              <option value="normal">عادی — ۴ خودرو در کادر</option>
            </select>
          </label>
        </div>

        <label className="inline-flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={settings.occlusionMemoryEnabled}
            onChange={(e) => onUpdateSettings({ occlusionMemoryEnabled: e.target.checked })}
            className="w-4 h-4 accent-sky-500"
          />
          <span>حفظ ارقام پلاک‌های نیمه‌پوشیده پشت خودروی دیگر و تکمیل خودکار در فریم بعدی</span>
        </label>
      </div>

      {/* Alarms & GPS */}
      <div className="rounded-xl border border-slate-800 bg-[#131922] p-3.5 space-y-3">
        <h2 className="text-sm font-bold text-white flex items-center gap-1.5">
          <Bell className="w-4 h-4 text-amber-400" />
          آلارم ۲X / آژیر ۳X و موقعیت مکانی آفلاین
        </h2>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => play2xAlarm()}
            className="h-9 px-3 rounded-lg bg-amber-500/20 border border-amber-500/40 text-amber-300 font-semibold cursor-pointer"
          >
            تست آلارم ۲X
          </button>
          <button
            type="button"
            onClick={() => play3xSirenAlarm()}
            className="h-9 px-3 rounded-lg bg-rose-500/20 border border-rose-500/40 text-rose-300 font-semibold cursor-pointer"
          >
            تست آژیر سنایی ۳X
          </button>
          <button
            type="button"
            onClick={() =>
              speakBehaviorWarningFa('هشدار رفتار حرکتی غیرمعمول و تغییر مسیر مشکوک', 'high')
            }
            className="h-9 px-3 rounded-lg bg-violet-500/20 border border-violet-500/40 text-violet-200 font-semibold cursor-pointer"
          >
            تست اعلام صوتی رفتار مشکوک
          </button>
        </div>

        <label className="inline-flex items-center gap-2 cursor-pointer pt-1">
          <input
            type="checkbox"
            checked={settings.voiceBehaviorAlerts}
            onChange={(e) => onUpdateSettings({ voiceBehaviorAlerts: e.target.checked })}
            className="w-4 h-4 accent-violet-500"
          />
          <span>تحلیل روانشناختی حرکت و اعلام فقط صوتی رفتارهای مشکوک (لایی‌کشی، تعقیب، نوسان)</span>
        </label>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
          <label className="space-y-1">
            <span className="text-slate-400 flex items-center gap-1">
              <MapPin className="w-3.5 h-3.5 text-sky-400" />
              منبع GPS (بدون گوگل مپ)
            </span>
            <select
              value={settings.gpsMode}
              onChange={(e) =>
                onUpdateSettings({ gpsMode: e.target.value as MonitorSettings['gpsMode'] })
              }
              className="w-full h-9 px-2 rounded-lg bg-[#0b0f14] border border-slate-700 text-white"
            >
              <option value="simulator">GPS شبیه‌ساز متحرک شهری</option>
              <option value="live">GPS واقعی دستگاه (آفلاین)</option>
              <option value="manual">موقعیت ثابت دستی</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-slate-400 block">
              حداقل زمان ثبت توقف مسیر ({toPersianDigits(settings.stopMinSeconds)} ثانیه)
            </span>
            <input
              type="number"
              min="2"
              max="60"
              value={settings.stopMinSeconds}
              onChange={(e) => onUpdateSettings({ stopMinSeconds: Number(e.target.value) || 4 })}
              className="w-full h-9 px-2.5 rounded-lg bg-[#0b0f14] border border-slate-700 text-white font-mono-tabular"
            />
          </label>
        </div>

        {settings.gpsMode === 'manual' && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-white/10">
            <label className="space-y-1">
              <span className="text-slate-400 block">عرض جغرافیایی (Lat)</span>
              <input
                type="number"
                step="0.0001"
                value={settings.manualLocation.lat}
                onChange={(e) => {
                  const lat = Number(e.target.value);
                  if (!Number.isNaN(lat)) {
                    onUpdateSettings({
                      manualLocation: { ...settings.manualLocation, lat },
                    });
                  }
                }}
                className="w-full h-9 px-2.5 rounded-lg bg-[#0b0f14] border border-slate-700 text-white font-mono-tabular"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400 block">طول جغرافیایی (Lng)</span>
              <input
                type="number"
                step="0.0001"
                value={settings.manualLocation.lng}
                onChange={(e) => {
                  const lng = Number(e.target.value);
                  if (!Number.isNaN(lng)) {
                    onUpdateSettings({
                      manualLocation: { ...settings.manualLocation, lng },
                    });
                  }
                }}
                className="w-full h-9 px-2.5 rounded-lg bg-[#0b0f14] border border-slate-700 text-white font-mono-tabular"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400 block">نام ایستگاه / خیابان</span>
              <input
                type="text"
                value={settings.manualLocation.label ?? ''}
                onChange={(e) =>
                  onUpdateSettings({
                    manualLocation: { ...settings.manualLocation, label: e.target.value },
                  })
                }
                placeholder="مثال: تهران — میدان ونک"
                className="w-full h-9 px-2.5 rounded-lg bg-[#0b0f14] border border-slate-700 text-white"
              />
            </label>
          </div>
        )}
      </div>

      {/* Local Storage Clear */}
      <div className="rounded-xl border border-slate-800 bg-[#131922] p-3.5 flex flex-wrap items-center justify-between gap-2">
        <span className="text-slate-400">
          تمامی تصاویر، ۵ عکس ۲X، ناخواناها و مسیر روزانه فقط روی حافظه محلی دستگاه ذخیره می‌شوند.
        </span>
        {!confirmClear ? (
          <button
            type="button"
            onClick={() => setConfirmClear(true)}
            className="h-9 px-3 rounded-lg bg-rose-950/60 border border-rose-800 text-rose-300 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            پاک‌سازی کامل حافظه محلی
          </button>
        ) : (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onClearAllData();
                setConfirmClear(false);
              }}
              className="h-9 px-3 rounded-lg bg-rose-600 text-white font-semibold cursor-pointer"
            >
              تأیید پاک‌سازی
            </button>
            <button
              type="button"
              onClick={() => setConfirmClear(false)}
              className="h-9 px-3 rounded-lg bg-slate-800 text-slate-300 cursor-pointer"
            >
              لغو
            </button>
          </div>
        )}
      </div>
    </section>
  );
};
