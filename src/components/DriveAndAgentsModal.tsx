import React, { useCallback, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Bot,
  CheckCircle2,
  CloudUpload,
  Download,
  ExternalLink,
  FolderSync,
  LogOut,
  RefreshCw,
  Smartphone,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import type {
  ManualOncomingBurst,
  MonitorSettings,
  MotorcycleCapture,
  PlateSighting,
  RoutePoint,
} from '../types/anpr';
import {
  deleteAppDriveFile,
  fetchAndZipProjectSource,
  getDriveAccessToken,
  googleDriveLogout,
  googleDriveSignIn,
  initDriveAuthListener,
  listAppDriveFiles,
  uploadBlobToGoogleDrive,
  type DriveFileSummary,
} from '../utils/googleDriveSync';
import type { AgentNodeState, MultiAgentSnapshot } from '../utils/multiAgentOrchestrator';
import { speakBehaviorWarningFa } from '../utils/alarmAudio';
import { toPersianDigits } from '../utils/plateTracker';

interface DriveAndAgentsModalProps {
  isOpen: boolean;
  onClose: () => void;
  agentSnapshot: MultiAgentSnapshot;
  settings: MonitorSettings;
  onUpdateSettings: (patch: Partial<MonitorSettings>) => void;
  sightings: PlateSighting[];
  motorcycles: MotorcycleCapture[];
  manualBursts: ManualOncomingBurst[];
  routePoints: RoutePoint[];
  canInstallPwa: boolean;
  onTriggerPwaInstall: () => void;
  onDriveAuthChange: (connected: boolean) => void;
}

const AGENT_BADGE_COLORS: Record<AgentNodeState['accentColor'], string> = {
  sky: 'bg-[#0078D4] border-sky-300/50 text-white',
  emerald: 'bg-[#107C10] border-emerald-300/50 text-white',
  amber: 'bg-[#D97706] border-amber-300/50 text-white',
  rose: 'bg-[#C50F1F] border-rose-300/50 text-white',
  teal: 'bg-[#038387] border-teal-300/50 text-white',
  violet: 'bg-[#744DA9] border-violet-300/50 text-white',
};

export const DriveAndAgentsModal: React.FC<DriveAndAgentsModalProps> = ({
  isOpen,
  onClose,
  agentSnapshot,
  settings,
  onUpdateSettings,
  sightings,
  motorcycles,
  manualBursts,
  routePoints,
  canInstallPwa,
  onTriggerPwaInstall,
  onDriveAuthChange,
}) => {
  const [driveUser, setDriveUser] = useState<User | null>(null);
  const [needsAuth, setNeedsAuth] = useState<boolean>(true);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [driveFiles, setDriveFiles] = useState<DriveFileSummary[]>([]);
  const [confirmDeleteFile, setConfirmDeleteFile] = useState<DriveFileSummary | null>(null);

  const refreshDriveFiles = useCallback(async () => {
    const token = getDriveAccessToken();
    if (!token) {
      setNeedsAuth(true);
      return;
    }
    try {
      const files = await listAppDriveFiles(token);
      setDriveFiles(files);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'خواندن فایل‌های Google Drive ناموفق بود.'
      );
    }
  }, []);

  useEffect(() => {
    const unsub = initDriveAuthListener(
      (user) => {
        setDriveUser(user);
        setNeedsAuth(false);
        onDriveAuthChange(true);
        void refreshDriveFiles();
      },
      () => {
        setDriveUser(null);
        setNeedsAuth(true);
        onDriveAuthChange(false);
      }
    );
    return () => unsub();
  }, [onDriveAuthChange, refreshDriveFiles]);

  const handleGoogleLogin = async () => {
    setIsLoggingIn(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const { user } = await googleDriveSignIn();
      setDriveUser(user);
      setNeedsAuth(false);
      onDriveAuthChange(true);
      setStatusMessage(`حساب ${user.email || user.displayName || 'گوگل'} به Google Drive متصل شد.`);
      await refreshDriveFiles();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'ورود به حساب گوگل انجام نشد.'
      );
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    await googleDriveLogout();
    setDriveUser(null);
    setNeedsAuth(true);
    setDriveFiles([]);
    onDriveAuthChange(false);
    setStatusMessage('از حساب Google Drive خارج شدید.');
  };

  const handleUploadSourceCodeZip = async () => {
    const token = getDriveAccessToken();
    if (!token) {
      setNeedsAuth(true);
      setErrorMessage('ابتدا با دکمه Sign in with Google وارد شوید.');
      return;
    }
    setBusyAction('upload-code');
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const { blob, fileName, totalFiles } = await fetchAndZipProjectSource();
      const uploaded = await uploadBlobToGoogleDrive(
        token,
        blob,
        fileName,
        'application/zip',
        `PelakBin source code archive (${totalFiles} files)`
      );
      setStatusMessage(
        `کل کدنویسی پروژه (${toPersianDigits(totalFiles)} فایل) در فایل «${uploaded.name}» روی Google Drive ذخیره شد.`
      );
      await refreshDriveFiles();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'ارسال کد پروژه به Google Drive ناموفق بود.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadSourceLocalZip = async () => {
    setBusyAction('download-zip');
    setErrorMessage(null);
    try {
      const { blob, fileName, totalFiles } = await fetchAndZipProjectSource();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.click();
      URL.revokeObjectURL(url);
      setStatusMessage(
        `فایل فشرده کد پروژه (${toPersianDigits(totalFiles)} فایل) دانلود شد.`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'ساخت فایل زیپ کد پروژه ناموفق بود.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleUploadMissionReport = async () => {
    const token = getDriveAccessToken();
    if (!token) {
      setNeedsAuth(true);
      setErrorMessage('ابتدا با حساب گوگل وارد شوید.');
      return;
    }
    setBusyAction('upload-report');
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const report = {
        app: 'پلاک‌بین',
        exportedAt: new Date().toISOString(),
        counts: {
          sightings: sightings.length,
          motorcycles: motorcycles.length,
          manualOncomingBursts: manualBursts.length,
          routePoints: routePoints.length,
        },
        sightings: sightings.slice(0, 120).map((s) => ({
          plate: s.plate.displayText,
          passNumber: s.passNumber,
          vehicleType: s.vehicleType,
          vehicleModel: s.vehicleModel,
          vehicleColor: s.vehicleColor,
          timestamp: s.timestamp,
          location: s.location,
        })),
        routePoints: routePoints.slice(-400),
      };
      const blob = new Blob([JSON.stringify(report, null, 2)], {
        type: 'application/json',
      });
      const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
      const uploaded = await uploadBlobToGoogleDrive(
        token,
        blob,
        `PelakBin-Report-${stamp}.json`,
        'application/json',
        'PelakBin ANPR & route patrol mission report'
      );
      setStatusMessage(`گزارش تردد و مسیر در «${uploaded.name}» روی Google Drive ذخیره شد.`);
      await refreshDriveFiles();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'آپلود گزارش به Google Drive ناموفق بود.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmDeleteDriveFile = async () => {
    if (!confirmDeleteFile) return;
    const token = getDriveAccessToken();
    if (!token) return;
    setBusyAction(`del-${confirmDeleteFile.id}`);
    try {
      await deleteAppDriveFile(token, confirmDeleteFile.id);
      setDriveFiles((prev) => prev.filter((f) => f.id !== confirmDeleteFile.id));
      setStatusMessage(`فایل «${confirmDeleteFile.name}» از Google Drive حذف شد.`);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'حذف فایل از Google Drive ناموفق بود.'
      );
    } finally {
      setConfirmDeleteFile(null);
      setBusyAction(null);
    }
  };

  if (!isOpen) return null;

  const agents = Object.values(agentSnapshot.agents);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="مرکز فرماندهی ویندوز، مولتی‌ایجنت‌ها و گوگل درایو"
    >
      <div className="w-full max-w-4xl max-h-[88dvh] flex flex-col rounded-[8px] border border-white/20 border-t-white/30 bg-gradient-to-b from-[#171e2b] to-[#0e131b] shadow-2xl overflow-hidden text-xs">
        {/* Windows 11 Start / Command Window Header */}
        <div className="px-3.5 py-2.5 bg-gradient-to-b from-[#1e2738] to-[#141a25] border-b border-white/15 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2">
            <span className="w-6 h-6 rounded-[4px] bg-[#0078D4] border border-sky-300/50 flex items-center justify-center text-white shadow-sm">
              <Bot className="w-3.5 h-3.5" />
            </span>
            <div>
              <h2 className="font-bold text-white text-sm leading-tight">
                مرکز فرماندهی ویندوز و موبایل — مولتی‌ایجنت و Google Drive
              </h2>
              <p className="text-[10px] text-slate-300">
                هماهنگی ۶ ایجنت هوشمند محلی و ذخیره مستقیم کدنویسی پروژه روی Google Drive
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="بستن پنجره"
            className="w-7 h-7 rounded-[4px] bg-white/10 hover:bg-rose-600 text-slate-200 hover:text-white flex items-center justify-center cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
          {/* Google Drive Backup & Source Exporter Card */}
          <section className="rounded-[6px] border border-white/15 bg-[#121822] p-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="w-6 h-6 rounded-[4px] bg-[#0F9D58] border border-emerald-300/40 flex items-center justify-center text-white">
                  <FolderSync className="w-3.5 h-3.5" />
                </span>
                <div>
                  <h3 className="font-bold text-white text-xs">
                    ذخیره کدنویسی پروژه و پشتیبان در Google Drive
                  </h3>
                  <p className="text-[10px] text-slate-400">
                    {driveUser
                      ? `متصل با حساب: ${driveUser.email || driveUser.displayName}`
                      : 'برای ارسال مستقیم کد پروژه به درایو شخصی، با حساب گوگل وارد شوید.'}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {needsAuth ? (
                  <button
                    type="button"
                    onClick={handleGoogleLogin}
                    disabled={isLoggingIn}
                    className="h-9 px-3 rounded-[4px] bg-white hover:bg-slate-100 text-[#1f1f1f] border border-slate-300 font-semibold inline-flex items-center gap-2 cursor-pointer shadow-sm disabled:opacity-60"
                  >
                    <svg
                      version="1.1"
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 48 48"
                      className="w-4 h-4 shrink-0"
                    >
                      <path
                        fill="#EA4335"
                        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                      />
                      <path
                        fill="#4285F4"
                        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                      />
                      <path
                        fill="#34A853"
                        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                      />
                    </svg>
                    <span>{isLoggingIn ? 'در حال اتصال...' : 'Sign in with Google'}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="h-8 px-2.5 rounded-[4px] bg-[#1e2636] hover:bg-[#2a3449] border border-white/15 text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5 text-rose-400" />
                    <span>خروج از گوگل</span>
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                type="button"
                onClick={handleUploadSourceCodeZip}
                disabled={busyAction !== null}
                className="h-9 px-3 rounded-[4px] bg-gradient-to-b from-[#0078D4] to-[#005A9E] hover:from-[#1084d8] hover:to-[#0068b5] border border-sky-300/40 text-white font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <CloudUpload className="w-4 h-4" />
                <span>
                  {busyAction === 'upload-code'
                    ? 'در حال ارسال سورس به درایو...'
                    : 'ارسال کل کد برنامه (.zip) به Google Drive'}
                </span>
              </button>

              <button
                type="button"
                onClick={handleUploadMissionReport}
                disabled={busyAction !== null}
                className="h-9 px-3 rounded-[4px] bg-gradient-to-b from-[#107C10] to-[#0b5c0b] hover:from-[#159315] hover:to-[#0f6e0f] border border-emerald-300/40 text-white font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  {busyAction === 'upload-report'
                    ? 'در حال ذخیره گزارش...'
                    : 'ذخیره گزارش پلاک‌ها در درایو'}
                </span>
              </button>

              <button
                type="button"
                onClick={handleDownloadSourceLocalZip}
                disabled={busyAction !== null}
                className="h-9 px-3 rounded-[4px] bg-gradient-to-b from-[#252f40] to-[#181f2c] hover:from-[#2e3a4e] hover:to-[#202939] border border-white/15 text-slate-100 font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <Download className="w-4 h-4 text-amber-300" />
                <span>دانلود سورس کد (.zip)</span>
              </button>
            </div>

            {statusMessage && (
              <div className="px-2.5 py-1.5 rounded-[4px] bg-emerald-950/70 border border-emerald-500/40 text-emerald-200 text-[11px]">
                {statusMessage}
              </div>
            )}
            {errorMessage && (
              <div className="px-2.5 py-1.5 rounded-[4px] bg-rose-950/70 border border-rose-500/40 text-rose-200 text-[11px]">
                {errorMessage}
              </div>
            )}

            {!needsAuth && (
              <div className="space-y-1.5 pt-1 border-t border-white/10">
                <div className="flex items-center justify-between text-[11px] text-slate-300">
                  <span>فایل‌های ذخیره‌شده برنامه در Google Drive ({toPersianDigits(driveFiles.length)})</span>
                  <button
                    type="button"
                    onClick={() => void refreshDriveFiles()}
                    className="h-6 px-2 rounded bg-white/10 hover:bg-white/15 inline-flex items-center gap-1 cursor-pointer text-[10px]"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>بروزرسانی</span>
                  </button>
                </div>

                {driveFiles.length === 0 ? (
                  <p className="text-[10px] text-slate-500">
                    هنوز فایل بکاپی در پوشه PelakBin-Backups ثبت نشده است.
                  </p>
                ) : (
                  <div className="max-h-32 overflow-y-auto divide-y divide-white/5 rounded border border-white/10 bg-[#0d1118]">
                    {driveFiles.map((f) => (
                      <div
                        key={f.id}
                        className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px]"
                      >
                        <span className="truncate text-slate-200 font-mono-tabular">
                          {f.name}
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {f.webViewLink && (
                            <a
                              href={f.webViewLink}
                              target="_blank"
                              rel="noreferrer"
                              className="h-6 px-2 rounded bg-sky-500/20 text-sky-300 border border-sky-400/30 inline-flex items-center gap-1 text-[10px]"
                            >
                              <ExternalLink className="w-3 h-3" />
                              <span>نمایش</span>
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteFile(f)}
                            className="h-6 px-2 rounded bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-400/30 inline-flex items-center gap-1 text-[10px] cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>حذف</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* 6-Agent Coordinated Architecture Panel */}
          <section className="rounded-[6px] border border-white/15 bg-[#121822] p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="w-6 h-6 rounded-[4px] bg-[#744DA9] border border-violet-300/40 flex items-center justify-center text-white">
                  <Bot className="w-3.5 h-3.5" />
                </span>
                <div>
                  <h3 className="font-bold text-white text-xs">
                    شبکه ۶ ایجنت هماهنگ‌کننده (Multi-Agent Pipeline)
                  </h3>
                  <p className="text-[10px] text-slate-400">
                    هر ایجنت به صورت مستقل روی وب‌ورکر و هسته محلی کار کرده و خروجی خود را با سایر ایجنت‌ها تبادل می‌کند.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    onUpdateSettings({ scanFps: settings.scanFps >= 15 ? 10 : 15 })
                  }
                  className={`h-7 px-2.5 rounded-[4px] border text-[10px] font-semibold cursor-pointer ${
                    settings.scanFps >= 15
                      ? 'bg-emerald-600 border-emerald-400 text-white'
                      : 'bg-[#1c2433] border-white/15 text-slate-200'
                  }`}
                >
                  {settings.scanFps >= 15 ? 'سرعت توربو ۱۵ FPS فعال' : 'فعال‌سازی ۱۵ FPS توربو'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    speakBehaviorWarningFa(
                      'ایجنت روانشناسی رفتار حرکت فعال است؛ لایی‌کشی و تعقیب رصد می‌شود.',
                      'high'
                    )
                  }
                  className="h-7 px-2.5 rounded-[4px] bg-[#1c2433] hover:bg-[#263145] border border-white/15 text-amber-300 text-[10px] inline-flex items-center gap-1 cursor-pointer"
                >
                  <Volume2 className="w-3 h-3" />
                  <span>تست هشدار صوتی ایجنت</span>
                </button>
                {canInstallPwa && (
                  <button
                    type="button"
                    onClick={onTriggerPwaInstall}
                    className="h-7 px-2.5 rounded-[4px] bg-[#0078D4] hover:bg-[#1084d8] border border-sky-300/50 text-white text-[10px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Smartphone className="w-3 h-3" />
                    <span>نصب اپ موبایل / ویندوز</span>
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {agents.map((ag) => (
                <div
                  key={ag.id}
                  className="rounded-[5px] border border-white/10 border-t-white/20 bg-gradient-to-b from-[#1a2230] to-[#121823] p-2.5 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`w-5 h-5 rounded-[3px] border flex items-center justify-center text-[9px] font-bold shrink-0 ${AGENT_BADGE_COLORS[ag.accentColor]}`}
                      >
                        AI
                      </span>
                      <span className="font-bold text-white text-[11px] truncate">
                        {ag.titleFa}
                      </span>
                    </div>
                    <span
                      className={`px-1.5 py-0.5 rounded-[3px] text-[9px] font-semibold shrink-0 ${
                        ag.status === 'alert'
                          ? 'bg-rose-500/25 text-rose-300 border border-rose-400/40'
                          : ag.status === 'active'
                            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30'
                            : 'bg-slate-600/30 text-slate-300 border border-white/10'
                      }`}
                    >
                      {ag.status === 'alert' ? 'هشدار' : ag.status === 'active' ? 'فعال' : 'آماده'}
                    </span>
                  </div>
                  <p className="text-[10px] text-slate-400 leading-relaxed">{ag.roleFa}</p>
                  <div className="pt-1 border-t border-white/5 flex items-center justify-between text-[10px] text-slate-200">
                    <span className="truncate">{ag.lastSummaryFa}</span>
                    <span className="font-mono-tabular text-slate-400 shrink-0 mr-1">
                      ×{toPersianDigits(ag.cyclesCount)}
                    </span>
                  </div>
                </div>
              ))}
            </div>

            {agentSnapshot.handoffs.length > 0 && (
              <div className="rounded-[4px] border border-white/10 bg-[#0d1118] p-2 space-y-1">
                <div className="text-[10px] font-semibold text-slate-300">
                  تبادل پیام زنده بین ایجنت‌ها:
                </div>
                <div className="max-h-24 overflow-y-auto space-y-1">
                  {agentSnapshot.handoffs.slice(0, 5).map((h) => (
                    <div key={h.id} className="text-[10px] text-slate-400 flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-sky-400 shrink-0" />
                      <span className="truncate text-slate-200">{h.messageFa}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Explicit Custom Confirmation Dialog before deleting a file on Google Drive (never window.confirm) */}
      {confirmDeleteFile && (
        <div
          className="fixed inset-0 z-[60] bg-black/80 flex items-center justify-center p-4"
          role="alertdialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm rounded-[6px] border border-rose-400/50 bg-[#141a24] p-4 space-y-3 shadow-2xl">
            <h4 className="font-bold text-white text-sm">
              تأیید حذف فایل از Google Drive
            </h4>
            <p className="text-xs text-slate-300 leading-relaxed">
              آیا از حذف فایل «<strong className="text-white">{confirmDeleteFile.name}</strong>» از Google Drive اطمینان دارید؟ این عملیات قابل بازگشت نیست.
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteFile(null)}
                className="h-8 px-3 rounded-[4px] bg-[#1e2636] hover:bg-[#2a3449] border border-white/15 text-slate-200 text-xs cursor-pointer"
              >
                انصراف
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteDriveFile}
                disabled={busyAction !== null}
                className="h-8 px-3 rounded-[4px] bg-rose-600 hover:bg-rose-500 text-white font-semibold text-xs cursor-pointer"
              >
                تأیید و حذف
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
