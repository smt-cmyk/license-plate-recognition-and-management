import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Aperture,
  Camera,
  Film,
  Moon,
  Pause,
  Play,
  ShieldCheck,
  Smartphone,
  Video,
} from 'lucide-react';
import type {
  CameraSourceMode,
  MonitorSettings,
  PlateSlots,
} from '../types/anpr';
import type { AnprWorkerRequest, AnprWorkerResponse } from '../workers/anprWorker';
import {
  applyNightPlateEnhancement,
  computeEdgeProjectionSignature,
  computeFrameLuminance,
  enhanceRgbaFrameClarity,
  estimateFrameShakeOffset,
  scanFrameParallelBatch,
  smoothStabilizationVector,
  stabilizeRgbaFrame,
  type EdgeProjectionSignature,
} from '../utils/localOcrEngine';
import {
  buildHighResCameraConstraints,
  classifyVideoInputDevice,
  selectPreferredCameraDevice,
} from '../utils/cameraDevices';
import {
  canonicalKeyToSlots,
  parsePlateText,
  toPersianDigits,
} from '../utils/plateTracker';

export interface FrameDetectionItem {
  trackId: string;
  workerId: number;
  laneLabel: string;
  processingMs: number;
  frameBbox?: {
    xPct: number;
    yPct: number;
    wPct: number;
    hPct: number;
  };
  motionMeta?: {
    laneIndex: number;
    depthNorm: number;
    relSpeed: number;
  };
  result:
    | {
        status: 'readable';
        plateText: string;
        confidence: number;
        vehicleColor: string;
        vehicleType: string;
        vehicleModel: string;
      }
    | {
        status: 'partial';
        slots: PlateSlots;
        confidence: number;
        vehicleColor: string;
        vehicleType: string;
        vehicleModel: string;
      }
    | {
        status: 'motorcycle';
        confidence: number;
        vehicleColor: string;
        vehicleType: string;
        vehicleModel: string;
      }
    | {
        status: 'unreadable';
        confidence: number;
        vehicleColor: string;
        vehicleType: string;
        vehicleModel: string;
        unreadableReason: string;
      };
}

export interface FrameScanBatch {
  detections: FrameDetectionItem[];
  fullFrameDataUrl: string;
  capturePhoto: () => string;
  cropPlatePhoto: (bbox: { xPct: number; yPct: number; wPct: number; hPct: number }) => string;
  sourceMode: CameraSourceMode;
  batchLatencyMs: number;
}

interface CameraMonitorPanelProps {
  settings: MonitorSettings;
  onUpdateSettings: (patch: Partial<MonitorSettings>) => void;
  sourceMode: CameraSourceMode;
  onSourceModeChange: (mode: CameraSourceMode) => void;
  isMonitoring: boolean;
  onToggleMonitoring: () => void;
  onScanBatch: (batch: FrameScanBatch) => void;
  onManualOncomingBurst: (frames: string[], sourceMode: CameraSourceMode) => void;
  onBurstTick?: () => void;
  onSimulatorTelemetry: (tel: {
    lat: number;
    lng: number;
    streetName: string;
    speedKmh: number;
    isStopped: boolean;
  }) => void;
}

interface SimVehicle {
  trackId: string;
  laneIndex: number;
  depthZ: number;
  relSpeed: number;
  plateRaw: string;
  plateSlots: PlateSlots;
  bodyHex: string;
  glassHex: string;
  vehicleColor: string;
  vehicleType: string;
  vehicleModel: string;
  isMotorcycle?: boolean;
  behaviorSeed?: 'normal' | 'weaving';
  unreadable: boolean;
  occludedPhase: 'none' | 'left-hidden' | 'right-hidden' | 'cleared';
  occludedTimer: number;
}

const VEHICLE_PROFILES = [
  { model: 'پژو ۲۰۷ اتومات', type: 'سواری', color: 'سفید', body: '#e5e7eb', glass: '#1e293b' },
  { model: 'دنا پلاس توربو', type: 'سواری', color: 'مشکی', body: '#1f2937', glass: '#0f172a' },
  { model: 'سمند سورن تاکسی', type: 'تاکسی', color: 'زرد تاکسی', body: '#eab308', glass: '#1e293b' },
  { model: 'هایما S7', type: 'شاسی‌بلند', color: 'سرمه‌ای', body: '#1e3a5f', glass: '#0f172a' },
  { model: 'وانت نیسان آبی', type: 'وانت', color: 'آبی نیسان', body: '#1d4ed8', glass: '#111827' },
  { model: 'کامیونت الوند ۶ تن', type: 'باری / سنگین', color: 'سفید', body: '#cbd5e1', glass: '#1e293b' },
  { model: 'پراید ۱۵۱ وانت', type: 'وانت', color: 'سفید', body: '#f3f4f6', glass: '#1e293b' },
  { model: 'جک S5', type: 'شاسی‌بلند', color: 'خاکستری', body: '#6b7280', glass: '#0f172a' },
  { model: 'تارا V4', type: 'سواری', color: 'نقره‌ای', body: '#9ca3af', glass: '#1e293b' },
  { model: 'چانگان CS35', type: 'شاسی‌بلند', color: 'مشکی', body: '#18181b', glass: '#090d16' },
];

const PLATE_POOL = [
  '۴۲ ب ۶۷۸ ۲۲',
  '۱۹ ج ۴۱۲ ۱۱',
  '۷۸ د ۹۰۳ ۳۳',
  '۵۴ س ۲۱۱ ۴۴',
  '۳۱ ص ۸۸۴ ۱۳',
  '۶۵ ط ۵۱۷ ۶۸',
  '۸۳ ق ۳۴۹ ۲۱',
  '۲۷ ل ۷۶۲ ۵۵',
  '۴۸ م ۱۱۹ ۳۲',
  '۹۱ ن ۶۰۵ ۶۳',
  '۱۴ و ۲۸۸ ۷۷',
  '۳۶ ه ۹۴۰ ۸۸',
];

const TEHRAN_ROUTE_STREETS = [
  { name: 'بزرگراه همت — شرق', lat: 35.7542, lng: 51.3398 },
  { name: 'تقاطع شیخ بهایی', lat: 35.7556, lng: 51.3912 },
  { name: 'بزرگراه حقانی', lat: 35.7589, lng: 51.4184 },
  { name: 'توقف چراغ قرمز ونک', lat: 35.7571, lng: 51.4102 },
  { name: 'خیابان ولیعصر — شمال', lat: 35.7714, lng: 51.4148 },
];

function createSimFleet(count: number): SimVehicle[] {
  const fleet: SimVehicle[] = [];
  for (let i = 0; i < count; i++) {
    const laneIndex = i % 5;
    const rowBand = Math.floor(i / 5);
    const depthZ = rowBand === 0 ? 0.66 + (i % 3) * 0.08 : 0.34 + (i % 3) * 0.06;
    const prof = VEHICLE_PROFILES[i % VEHICLE_PROFILES.length];
    const plateRaw = PLATE_POOL[i % PLATE_POOL.length];
    const parsed = parsePlateText(plateRaw);
    const slots = canonicalKeyToSlots(parsed.canonicalKey);

    fleet.push({
      trackId: `sim-trk-${i + 1}`,
      laneIndex,
      depthZ,
      relSpeed: 0.015 + ((i * 7) % 5) * 0.008,
      plateRaw,
      plateSlots: slots,
      bodyHex: i === 7 ? '#0f172a' : prof.body,
      glassHex: prof.glass,
      vehicleColor: i === 7 ? 'مشکی متالیک' : prof.color,
      vehicleType: i === 7 ? 'موتورسیکلت' : prof.type,
      vehicleModel: i === 7 ? 'موتورسیکلت ۲۰۰ سی‌سی' : prof.model,
      isMotorcycle: i === 7,
      behaviorSeed: i === 2 ? 'weaving' : 'normal',
      unreadable: i === 9 && count >= 10,
      occludedPhase: i === 4 ? 'left-hidden' : 'none',
      occludedTimer: 0,
    });
  }
  return fleet;
}

export const CameraMonitorPanel: React.FC<CameraMonitorPanelProps> = ({
  settings,
  onUpdateSettings,
  sourceMode,
  onSourceModeChange,
  isMonitoring,
  onToggleMonitoring,
  onScanBatch,
  onManualOncomingBurst,
  onBurstTick,
  onSimulatorTelemetry,
}) => {
  const simCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const offscreenCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const workerRef = useRef<Worker | null>(null);
  const workerReqIdRef = useRef<number>(0);
  const pendingWorkerResolversRef = useRef<Map<number, (res: AnprWorkerResponse) => void>>(
    new Map()
  );

  const [cameraError, setCameraError] = useState<string | null>(null);
  const [videoFileUrl, setVideoFileUrl] = useState<string | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [manualBurstStep, setManualBurstStep] = useState<number>(0);

  const fleetRef = useRef<SimVehicle[]>(
    createSimFleet(settings.trafficDensity === 'heavy10' ? 10 : 4)
  );
  const simProgressRef = useRef(0);
  const streamRef = useRef<MediaStream | null>(null);
  const prevSigRef = useRef<EdgeProjectionSignature | null>(null);
  const eisSmoothOffsetRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  // Initialize off-thread ANPR Web Worker
  useEffect(() => {
    if (typeof Worker === 'undefined') return;
    try {
      const worker = new Worker(new URL('../workers/anprWorker.ts', import.meta.url), {
        type: 'module',
      });
      worker.onmessage = (event: MessageEvent<AnprWorkerResponse>) => {
        const resolver = pendingWorkerResolversRef.current.get(event.data.id);
        if (resolver) {
          pendingWorkerResolversRef.current.delete(event.data.id);
          resolver(event.data);
        }
      };
      workerRef.current = worker;
      return () => {
        pendingWorkerResolversRef.current.clear();
        worker.terminate();
        workerRef.current = null;
      };
    } catch {
      return;
    }
  }, []);

  // Rebuild fleet when density changes between normal (4) and heavy10 (10 simultaneous cars)
  useEffect(() => {
    const targetCount = settings.trafficDensity === 'heavy10' ? 10 : 4;
    if (fleetRef.current.length !== targetCount) {
      fleetRef.current = createSimFleet(targetCount);
    }
  }, [settings.trafficDensity]);

  // Real WebRTC camera lifecycle with External 4K Night Camera vs Phone-Lens-Only selection
  useEffect(() => {
    if (sourceMode !== 'camera' || videoFileUrl) {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      return;
    }

    let cancelled = false;
    setCameraError(null);

    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('مرورگر به دوربین مستقیم دسترسی ندارد؛ از فایل ویدیو یا شبیه‌ساز استفاده کنید.');
      return;
    }

    const startCameraStream = async () => {
      try {
        let preferredDeviceId: string | undefined;
        if (navigator.mediaDevices.enumerateDevices) {
          const allDevices = await navigator.mediaDevices.enumerateDevices();
          const videoInputs = allDevices
            .filter((d) => d.kind === 'videoinput')
            .map((d, idx) => ({
              deviceId: d.deviceId,
              label: d.label || `Camera ${idx + 1}`,
              kind: classifyVideoInputDevice(d.label || ''),
            }));
          const chosen = selectPreferredCameraDevice(videoInputs, settingsRef.current);
          preferredDeviceId = chosen?.deviceId || undefined;
        }

        const videoConstraints = buildHighResCameraConstraints(
          settingsRef.current,
          preferredDeviceId
        );

        const stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraints,
          audio: false,
        });

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
        const track = stream.getVideoTracks()[0];
        if (track && typeof track.getCapabilities === 'function') {
          const caps = track.getCapabilities() as MediaTrackCapabilities & { torch?: boolean };
          setTorchSupported(Boolean(caps.torch));
        }
      } catch {
        if (!cancelled) {
          setCameraError(
            'دسترسی به دوربین رد شد یا دوربین متصل نیست. می‌توانید فایل ویدیو یا شبیه‌ساز را انتخاب کنید.'
          );
        }
      }
    };

    void startCameraStream();

    return () => {
      cancelled = true;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [
    sourceMode,
    settings.resolution,
    settings.nightResolution,
    settings.nightBoost,
    settings.facingMode,
    settings.cameraDeviceMode,
    settings.selectedDeviceId,
    settings.stabilizationEnabled,
    videoFileUrl,
  ]);

  // Apply Torch constraint when toggled
  useEffect(() => {
    if (!streamRef.current) return;
    const track = streamRef.current.getVideoTracks()[0];
    if (!track || !torchSupported) return;
    try {
      track
        .applyConstraints({
          advanced: [{ torch: settings.torchEnabled } as MediaTrackConstraintSet],
        })
        .catch(() => {});
    } catch {
      // Ignore unsupported constraint
    }
  }, [settings.torchEnabled, torchSupported]);

  // Fast thumbnail + stabilized high-res snapshot on demand (uses EIS offset, night filter & optional clarity editor)
  const capturePhotoFrame = useCallback(
    (highRes = false, enhanceClarity = false): string => {
      const s = settingsRef.current;
      const activeRes =
        s.nightBoost && s.cameraDeviceMode !== 'phone-lens-only'
          ? s.nightResolution
          : s.resolution;
      const [targetW, targetH] = activeRes.split('x').map(Number);
      const outW = highRes ? Math.min(1920, targetW || 1280) : 640;
      const outH = highRes ? Math.min(1080, targetH || 720) : 360;

      if (!offscreenCanvasRef.current) {
        offscreenCanvasRef.current = document.createElement('canvas');
      }
      const off = offscreenCanvasRef.current;
      off.width = outW;
      off.height = outH;
      const ctx = off.getContext('2d', { willReadFrequently: true });
      if (!ctx) return '';

      ctx.filter = `brightness(${s.brightness}%) contrast(${s.contrast + (s.hdrEnhance ? 10 : 0)}%)`;

      const eisX = s.stabilizationEnabled ? eisSmoothOffsetRef.current.x : 0;
      const eisY = s.stabilizationEnabled ? eisSmoothOffsetRef.current.y : 0;

      if (sourceMode === 'camera' && videoRef.current && videoRef.current.readyState >= 2) {
        const vw = videoRef.current.videoWidth || outW;
        const vh = videoRef.current.videoHeight || outH;
        const eisCrop = s.stabilizationEnabled
          ? s.stabilizationStrength === 'strong'
            ? 1.09
            : 1.05
          : 1.0;
        const z = (s.zoomLevel || 1) * eisCrop;
        const sw = vw / z;
        const sh = vh / z;
        const sx = Math.max(0, Math.min(vw - sw, (vw - sw) / 2 - eisX * (vw / 640)));
        const sy = Math.max(0, Math.min(vh - sh, (vh - sh) / 2 - eisY * (vh / 360)));
        ctx.drawImage(videoRef.current, sx, sy, sw, sh, 0, 0, outW, outH);
      } else if (simCanvasRef.current) {
        ctx.drawImage(simCanvasRef.current, 0, 0, outW, outH);
      }
      ctx.filter = 'none';

      if (s.nightBoost || enhanceClarity) {
        const snapData = ctx.getImageData(0, 0, outW, outH);
        if (s.nightBoost) {
          applyNightPlateEnhancement(snapData.data, {
            enabled: true,
            antiGlare: s.nightAntiGlare,
            irMonochrome: s.nightIrMonochrome,
            exposureGain: s.exposureGain,
          });
        }
        if (enhanceClarity) {
          const sharpened = enhanceRgbaFrameClarity(snapData.data, outW, outH, 0.72);
          snapData.data.set(sharpened);
        }
        ctx.putImageData(snapData, 0, 0);
      }

      return off.toDataURL('image/jpeg', enhanceClarity ? 0.94 : highRes ? 0.9 : 0.72);
    },
    [sourceMode]
  );

  const captureFastThumb = useCallback(() => capturePhotoFrame(false, false), [capturePhotoFrame]);
  const captureHighResPhoto = useCallback(() => capturePhotoFrame(true, false), [capturePhotoFrame]);
  const captureEnhancedBurstPhoto = useCallback(
    () => capturePhotoFrame(true, true),
    [capturePhotoFrame]
  );

  const handleManualOncomingBurstClick = useCallback(() => {
    if (manualBurstStep > 0) return;
    const collected: string[] = [];
    let count = 0;

    const captureStep = () => {
      const frame = captureEnhancedBurstPhoto();
      if (frame) collected.push(frame);
      onBurstTick?.();
      count += 1;
      setManualBurstStep(count);

      if (count >= 5) {
        if (collected.length > 0) {
          onManualOncomingBurst(collected, sourceMode);
        }
        window.setTimeout(() => setManualBurstStep(0), 700);
        return;
      }

      window.setTimeout(captureStep, 110);
    };

    captureStep();
  }, [manualBurstStep, captureEnhancedBurstPhoto, onBurstTick, onManualOncomingBurst, sourceMode]);

  const cropPlatePhoto = useCallback(
    (bbox: { xPct: number; yPct: number; wPct: number; hPct: number }): string => {
      const src =
        sourceMode === 'camera' && videoRef.current && videoRef.current.readyState >= 2
          ? videoRef.current
          : simCanvasRef.current;
      if (!src) return '';

      const srcW = src instanceof HTMLVideoElement ? src.videoWidth || 1280 : src.width;
      const srcH = src instanceof HTMLVideoElement ? src.videoHeight || 720 : src.height;
      const sx = Math.max(0, (bbox.xPct / 100) * srcW);
      const sy = Math.max(0, (bbox.yPct / 100) * srcH);
      const sw = Math.max(60, (bbox.wPct / 100) * srcW);
      const sh = Math.max(40, (bbox.hPct / 100) * srcH);

      const cropCanvas = document.createElement('canvas');
      cropCanvas.width = 240;
      cropCanvas.height = 140;
      const ctx = cropCanvas.getContext('2d');
      if (!ctx) return '';
      ctx.drawImage(src, sx, sy, sw, sh, 0, 0, 240, 140);
      return cropCanvas.toDataURL('image/jpeg', 0.9);
    },
    [sourceMode]
  );

  // Render clean highway dashcam view (60fps) with realistic road vibration cancelled cleanly when EIS is ON
  useEffect(() => {
    if (sourceMode !== 'simulator') return;
    let rafId = 0;
    let lastTs = performance.now();

    const drawFrame = (now: number) => {
      const dt = Math.min(0.08, (now - lastTs) / 1000);
      lastTs = now;

      const canvas = simCanvasRef.current;
      if (!canvas) {
        rafId = requestAnimationFrame(drawFrame);
        return;
      }

      const W = 1280;
      const H = 720;
      if (canvas.width !== W || canvas.height !== H) {
        canvas.width = W;
        canvas.height = H;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        rafId = requestAnimationFrame(drawFrame);
        return;
      }

      const s = settingsRef.current;

      // Dashcam vibration simulation on moving vehicle; EIS cancels tremor smoothly
      ctx.save();
      if (isMonitoring) {
        const rawJitterX = Math.sin(now * 0.017) * 5.5 + Math.cos(now * 0.031) * 3.2;
        const rawJitterY = Math.cos(now * 0.023) * 6.5 + Math.sin(now * 0.043) * 3.8;
        const residualFactor = s.stabilizationEnabled
          ? s.stabilizationStrength === 'strong'
            ? 0.06
            : 0.14
          : 1.0;
        const scaleMargin = s.stabilizationEnabled ? 1.03 : 1.0;
        ctx.translate(W / 2 + rawJitterX * residualFactor, H / 2 + rawJitterY * residualFactor);
        ctx.scale(scaleMargin, scaleMargin);
        ctx.translate(-W / 2, -H / 2);
      }

      const horizonY = Math.round(H * 0.24);
      const vanishX = W / 2;

      const skyGrad = ctx.createLinearGradient(0, 0, 0, horizonY);
      skyGrad.addColorStop(0, s.nightBoost ? '#0a1220' : '#0b1019');
      skyGrad.addColorStop(1, '#1a2332');
      ctx.fillStyle = skyGrad;
      ctx.fillRect(-20, -20, W + 40, horizonY + 20);

      ctx.fillStyle = '#111722';
      for (let bx = 0; bx < W; bx += 58) {
        const bh = 22 + ((bx * 17) % 42);
        ctx.fillRect(bx, horizonY - bh, 50, bh);
      }

      const roadGrad = ctx.createLinearGradient(0, horizonY, 0, H);
      roadGrad.addColorStop(0, '#171c24');
      roadGrad.addColorStop(0.5, '#1e242e');
      roadGrad.addColorStop(1, '#12161d');
      ctx.fillStyle = roadGrad;
      ctx.fillRect(-20, horizonY, W + 40, H - horizonY + 20);

      simProgressRef.current = (simProgressRef.current + (isMonitoring ? dt * 1.55 : 0)) % 1;
      const laneBoundsTop = [-190, -114, -38, 38, 114, 190];
      const laneBoundsBot = [-620, -372, -124, 124, 372, 620];

      for (let p = 0; p < 5; p++) {
        const pt = (p * 0.2 + simProgressRef.current * 0.2) % 1;
        const py = horizonY + Math.pow(pt, 1.55) * (H - horizonY);
        const halfRoad = 200 + Math.pow(pt, 1.55) * 435;
        const postH = 12 + pt * 52;
        ctx.fillStyle = `rgba(148, 163, 184, ${0.15 + pt * 0.35})`;
        ctx.fillRect(vanishX - halfRoad - 6, py - postH, 3, postH);
        ctx.fillRect(vanishX + halfRoad + 3, py - postH, 3, postH);
        ctx.fillStyle = `rgba(251, 191, 36, ${0.2 + pt * 0.45})`;
        ctx.fillRect(vanishX - halfRoad - 7, py - postH, 5, 3);
        ctx.fillRect(vanishX + halfRoad + 2, py - postH, 5, 3);
      }

      for (let i = 0; i < laneBoundsTop.length; i++) {
        ctx.strokeStyle = i === 0 || i === 5 ? '#d9770688' : '#cbd5e138';
        ctx.lineWidth = i === 0 || i === 5 ? 2.5 : 1.5;
        ctx.setLineDash(i === 0 || i === 5 ? [] : [22, 26]);
        ctx.lineDashOffset = -simProgressRef.current * 48;
        ctx.beginPath();
        ctx.moveTo(vanishX + laneBoundsTop[i], horizonY);
        ctx.lineTo(vanishX + laneBoundsBot[i], H);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      if (isMonitoring) {
        for (const car of fleetRef.current) {
          car.depthZ += car.relSpeed * dt;
          if (car.depthZ > 0.96) {
            car.depthZ = 0.22;
            const nextPlate = PLATE_POOL[Math.floor(Math.random() * PLATE_POOL.length)];
            const parsed = parsePlateText(nextPlate);
            car.plateRaw = nextPlate;
            car.plateSlots = canonicalKeyToSlots(parsed.canonicalKey);
          }
          if (car.behaviorSeed === 'weaving') {
            car.occludedTimer += dt;
            if (Math.floor(car.occludedTimer / 2.2) !== Math.floor((car.occludedTimer - dt) / 2.2)) {
              car.laneIndex = (car.laneIndex + 1) % 4;
            }
          }
          if (car.trackId === 'sim-trk-5') {
            car.occludedTimer += dt;
            const cycle = car.occludedTimer % 6;
            if (cycle < 1.8) car.occludedPhase = 'left-hidden';
            else if (cycle < 3.4) car.occludedPhase = 'right-hidden';
            else car.occludedPhase = 'cleared';
          }
        }
      }

      const sortedCars = [...fleetRef.current].sort((a, b) => a.depthZ - b.depthZ);

      for (const car of sortedCars) {
        const t = car.depthZ;
        const y = horizonY + t * (H - horizonY - 40);
        const laneCenterNorm = (car.laneIndex - 2) / 2.2;
        const roadHalfW = 190 + t * 430;
        const cx = vanishX + laneCenterNorm * roadHalfW * 0.88;

        if (car.isMotorcycle) {
          const motoW = Math.round(28 + t * 52);
          const motoH = Math.round(motoW * 1.45);
          const mx = Math.round(cx - motoW / 2);
          const mTopY = Math.round(y - motoH);

          ctx.fillStyle = 'rgba(0,0,0,0.5)';
          ctx.beginPath();
          ctx.ellipse(cx, y + 2, motoW * 0.48, 6, 0, 0, Math.PI * 2);
          ctx.fill();

          // Rear tire & fairing
          ctx.fillStyle = '#090d16';
          ctx.fillRect(cx - motoW * 0.16, y - motoH * 0.45, motoW * 0.32, motoH * 0.45);
          ctx.fillStyle = '#1e293b';
          ctx.beginPath();
          ctx.roundRect(mx + motoW * 0.12, mTopY + motoH * 0.34, motoW * 0.76, motoH * 0.36, 5);
          ctx.fill();
          // Rider & helmet
          ctx.fillStyle = '#334155';
          ctx.beginPath();
          ctx.arc(cx, mTopY + motoH * 0.16, motoW * 0.25, 0, Math.PI * 2);
          ctx.fill();
          // Taillight
          ctx.fillStyle = '#ef4444';
          ctx.fillRect(cx - motoW * 0.14, mTopY + motoH * 0.56, motoW * 0.28, 5);
          continue;
        }

        const isSuv = car.vehicleType === 'شاسی‌بلند';
        const isTruck = car.vehicleType === 'باری / سنگین';
        const isPickup = car.vehicleType === 'وانت';
        const isTaxi = car.vehicleType === 'تاکسی';

        const carW = Math.round((74 + t * 145) * (isTruck ? 1.15 : 1));
        const carH = Math.round(carW * (isTruck ? 0.92 : isSuv ? 0.78 : isPickup ? 0.68 : 0.64));
        const x = Math.round(cx - carW / 2);
        const topY = Math.round(y - carH);

        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.beginPath();
        ctx.ellipse(cx, y + 3, carW * 0.52, carH * 0.14, 0, 0, Math.PI * 2);
        ctx.fill();

        const cabW = isTruck ? carW * 0.94 : carW * (isSuv ? 0.78 : 0.72);
        const cabH = isTruck ? carH * 0.62 : carH * 0.42;
        ctx.fillStyle = isTruck ? '#e2e8f0' : car.bodyHex;
        ctx.beginPath();
        ctx.moveTo(cx - cabW * (isTruck ? 0.49 : 0.42), topY);
        ctx.lineTo(cx + cabW * (isTruck ? 0.49 : 0.42), topY);
        ctx.lineTo(cx + carW * 0.46, topY + cabH);
        ctx.lineTo(cx - carW * 0.46, topY + cabH);
        ctx.closePath();
        ctx.fill();

        if (isTaxi) {
          ctx.fillStyle = '#fde047';
          ctx.fillRect(cx - carW * 0.13, topY - 6, carW * 0.26, 6);
        }

        ctx.fillStyle = isPickup ? '#090d16' : car.glassHex;
        ctx.beginPath();
        ctx.moveTo(cx - cabW * 0.36, topY + 4);
        ctx.lineTo(cx + cabW * 0.36, topY + 4);
        ctx.lineTo(cx + cabW * 0.44, topY + cabH - 2);
        ctx.lineTo(cx - cabW * 0.44, topY + cabH - 2);
        ctx.closePath();
        ctx.fill();

        const bodyGrad = ctx.createLinearGradient(0, topY + cabH, 0, y);
        bodyGrad.addColorStop(0, car.bodyHex);
        bodyGrad.addColorStop(1, '#111827');
        ctx.fillStyle = bodyGrad;
        ctx.beginPath();
        ctx.roundRect(x, topY + cabH - 2, carW, carH - cabH + 2, isTruck ? 4 : 7);
        ctx.fill();

        const lightW = Math.max(10, carW * 0.17);
        const lightH = Math.max(5, carH * 0.11);
        const lightY = topY + cabH + 4;
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(x + 5, lightY, lightW, lightH);
        ctx.fillRect(x + carW - lightW - 5, lightY, lightW, lightH);

        const plateW = Math.max(54, carW * 0.48);
        const plateH = Math.max(14, plateW * 0.25);
        const px = Math.round(cx - plateW / 2);
        const py = Math.round(y - plateH - 7);

        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(px, py, plateW, plateH);
        ctx.fillStyle = '#003399';
        ctx.fillRect(px, py, Math.max(4, plateW * 0.13), plateH);

        if (plateW >= 64) {
          ctx.fillStyle = '#0f172a';
          ctx.font = `bold ${Math.max(8, Math.round(plateH * 0.62))}px monospace`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          const shortLbl = `${car.plateSlots[0] ?? ''}${car.plateSlots[1] ?? ''} ${car.plateSlots[2] ?? ''} ${car.plateSlots[3] ?? ''}${car.plateSlots[4] ?? ''}${car.plateSlots[5] ?? ''}`;
          ctx.fillText(shortLbl, px + plateW * 0.56, py + plateH * 0.54);
        }

        if (car.occludedPhase === 'left-hidden') {
          ctx.fillStyle = '#0b1019';
          ctx.fillRect(px - 2, py - 2, plateW * 0.56, plateH + 4);
        } else if (car.occludedPhase === 'right-hidden') {
          ctx.fillStyle = '#0b1019';
          ctx.fillRect(px + plateW * 0.46, py - 2, plateW * 0.58, plateH + 4);
        }
      }

      ctx.restore();
      rafId = requestAnimationFrame(drawFrame);
    };

    rafId = requestAnimationFrame(drawFrame);
    return () => cancelAnimationFrame(rafId);
  }, [sourceMode, isMonitoring]);

  // High-speed parallel multi-car scanning loop (55ms floor, offloaded to Web Worker)
  useEffect(() => {
    if (!isMonitoring) return;
    const intervalMs = Math.max(55, Math.round(1000 / Math.max(1, settings.scanFps)));
    let stepCount = 0;

    const runWorkerScan = (
      rgba: Uint8ClampedArray,
      width: number,
      height: number,
      workerCount: number,
      nightOptions: AnprWorkerRequest['nightOptions'],
      stabilizationEnabled: boolean,
      stabilizationStrength: 'standard' | 'strong'
    ): Promise<AnprWorkerResponse> => {
      const worker = workerRef.current;
      if (!worker) {
        return (async () => {
          const avgLuma = computeFrameLuminance(rgba);
          let buf = rgba;
          const currSig = computeEdgeProjectionSignature(buf, width, height);
          let shakeDx = 0;
          let shakeDy = 0;
          let shakeMagnitude = 0;
          if (stabilizationEnabled) {
            const shake = estimateFrameShakeOffset(
              prevSigRef.current,
              currSig,
              stabilizationStrength === 'strong' ? 18 : 12
            );
            shakeDx = shake.dx;
            shakeDy = shake.dy;
            shakeMagnitude = shake.shakeMagnitude;
            if (shakeMagnitude >= 1.2) {
              buf = stabilizeRgbaFrame(
                buf,
                width,
                height,
                shakeDx,
                shakeDy,
                stabilizationStrength === 'strong' ? 1.09 : 1.05
              );
            }
          }
          prevSigRef.current = currSig;
          const candidates = await scanFrameParallelBatch(
            buf,
            width,
            height,
            workerCount,
            nightOptions
          );
          return {
            id: 0,
            avgLuma,
            shakeDx,
            shakeDy,
            shakeMagnitude,
            candidates,
          };
        })();
      }

      const id = ++workerReqIdRef.current;
      const copy = new Uint8ClampedArray(rgba);
      return new Promise<AnprWorkerResponse>((resolve) => {
        pendingWorkerResolversRef.current.set(id, resolve);
        const payload: AnprWorkerRequest = {
          id,
          rgbaBuffer: copy.buffer,
          width,
          height,
          workerCount,
          nightOptions,
          stabilizationEnabled,
          stabilizationStrength,
        };
        worker.postMessage(payload, [copy.buffer]);
      });
    };

    const tick = async () => {
      const tStart = performance.now();

      if (sourceMode === 'simulator') {
        stepCount += 1;
        const stIdx = Math.floor(stepCount / 6) % TEHRAN_ROUTE_STREETS.length;
        const st = TEHRAN_ROUTE_STREETS[stIdx];
        const isStopped = st.name.includes('توقف');
        onSimulatorTelemetry({
          lat: st.lat + (Math.random() - 0.5) * 0.0005,
          lng: st.lng + (Math.random() - 0.5) * 0.0005,
          streetName: st.name,
          speedKmh: isStopped ? 0 : 42 + (stepCount % 18),
          isStopped,
        });

        const fleet = fleetRef.current;
        const workerCap = Math.max(1, Math.min(settingsRef.current.parallelWorkers, fleet.length));
        const activeFleet = fleet.slice(0, workerCap);

        const detections: FrameDetectionItem[] = await Promise.all(
          activeFleet.map(async (car, idx) => {
            const t = car.depthZ;
            const laneCenterNorm = (car.laneIndex - 2) / 2.2;
            const roadHalfW = 190 + t * 430;
            const cx = 640 + laneCenterNorm * roadHalfW * 0.88;
            const y = 172 + t * 508;
            const carW = car.isMotorcycle ? 36 + t * 62 : 74 + t * 145;
            const carH = car.isMotorcycle ? carW * 1.45 : carW * 0.66;

            const frameBbox = {
              xPct: Number((((cx - carW / 2) / 1280) * 100).toFixed(1)),
              yPct: Number((((y - carH) / 720) * 100).toFixed(1)),
              wPct: Number(((carW / 1280) * 100).toFixed(1)),
              hPct: Number(((carH / 720) * 100).toFixed(1)),
            };

            const motionMeta = {
              laneIndex: car.laneIndex,
              depthNorm: t,
              relSpeed: car.relSpeed,
            };

            const procMs = Math.max(4, Math.round(performance.now() - tStart + (idx % 3)));

            // Motorcycles: ONLY capture photo, skip plate recognition!
            if (car.isMotorcycle) {
              return {
                trackId: car.trackId,
                workerId: idx + 1,
                laneLabel: `لاین ${toPersianDigits(car.laneIndex + 1)}`,
                processingMs: procMs,
                frameBbox,
                motionMeta,
                result: {
                  status: 'motorcycle',
                  confidence: 95,
                  vehicleColor: car.vehicleColor,
                  vehicleType: car.vehicleType,
                  vehicleModel: car.vehicleModel,
                },
              };
            }

            if (car.unreadable) {
              return {
                trackId: car.trackId,
                workerId: idx + 1,
                laneLabel: `لاین ${toPersianDigits(car.laneIndex + 1)}`,
                processingMs: procMs,
                frameBbox,
                motionMeta,
                result: {
                  status: 'unreadable',
                  confidence: 34,
                  vehicleColor: car.vehicleColor,
                  vehicleType: car.vehicleType,
                  vehicleModel: car.vehicleModel,
                  unreadableReason: 'مخدوشی و بازتاب نور شدید روی پلاک',
                },
              };
            }

            if (
              settingsRef.current.occlusionMemoryEnabled &&
              (car.occludedPhase === 'left-hidden' || car.occludedPhase === 'right-hidden')
            ) {
              const s = car.plateSlots;
              const partialSlots: PlateSlots =
                car.occludedPhase === 'left-hidden'
                  ? [null, null, null, s[3], s[4], s[5], s[6], s[7]]
                  : [s[0], s[1], s[2], s[3], null, null, null, null];

              return {
                trackId: car.trackId,
                workerId: idx + 1,
                laneLabel: `لاین ${toPersianDigits(car.laneIndex + 1)}`,
                processingMs: procMs,
                frameBbox,
                motionMeta,
                result: {
                  status: 'partial',
                  slots: partialSlots,
                  confidence: 86,
                  vehicleColor: car.vehicleColor,
                  vehicleType: car.vehicleType,
                  vehicleModel: car.vehicleModel,
                },
              };
            }

            return {
              trackId: car.trackId,
              workerId: idx + 1,
              laneLabel: `لاین ${toPersianDigits(car.laneIndex + 1)}`,
              processingMs: procMs,
              frameBbox,
              motionMeta,
              result: {
                status: 'readable',
                plateText: car.plateRaw,
                confidence: 94 + (idx % 4),
                vehicleColor: car.vehicleColor,
                vehicleType: car.vehicleType,
                vehicleModel: car.vehicleModel,
              },
            };
          })
        );

        const fullFrameDataUrl = captureFastThumb();
        const batchLatencyMs = Math.max(5, Math.round(performance.now() - tStart));

        onScanBatch({
          detections,
          fullFrameDataUrl,
          capturePhoto: captureHighResPhoto,
          cropPlatePhoto,
          sourceMode: 'simulator',
          batchLatencyMs,
        });
      } else if (videoRef.current && videoRef.current.readyState >= 2) {
        const w = 640;
        const h = 360;
        if (!offscreenCanvasRef.current) {
          offscreenCanvasRef.current = document.createElement('canvas');
        }
        const off = offscreenCanvasRef.current;
        off.width = w;
        off.height = h;
        const ctx = off.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;

        ctx.drawImage(videoRef.current, 0, 0, w, h);
        const imgData = ctx.getImageData(0, 0, w, h);

        const s = settingsRef.current;
        const workerRes = await runWorkerScan(
          imgData.data,
          w,
          h,
          s.parallelWorkers,
          {
            enabled: s.nightBoost,
            antiGlare: s.nightAntiGlare,
            irMonochrome: s.nightIrMonochrome,
            exposureGain: s.exposureGain,
          },
          s.stabilizationEnabled,
          s.stabilizationStrength
        );

        if (s.stabilizationEnabled) {
          eisSmoothOffsetRef.current = smoothStabilizationVector(
            eisSmoothOffsetRef.current,
            { dx: workerRes.shakeDx, dy: workerRes.shakeDy },
            s.stabilizationStrength
          );
        } else {
          eisSmoothOffsetRef.current = { x: 0, y: 0 };
        }

        if (s.autoNightDetection && !s.nightBoost && workerRes.avgLuma < 65) {
          onUpdateSettings({ nightBoost: true });
        }

        if (workerRes.candidates.length > 0) {
          const fullFrameDataUrl = captureFastThumb();
          const detections: FrameDetectionItem[] = workerRes.candidates.map((c) => ({
            trackId: `cam-roi-${c.roi.workerId}`,
            workerId: c.roi.workerId,
            laneLabel: c.roi.laneLabel,
            processingMs: c.processingMs,
            frameBbox: {
              xPct: c.roi.xPct,
              yPct: c.roi.yPct,
              wPct: c.roi.wPct,
              hPct: c.roi.hPct,
            },
            result:
              c.status === 'motorcycle'
                ? {
                    status: 'motorcycle',
                    confidence: c.confidence,
                    vehicleColor: c.vehicleColor,
                    vehicleType: 'موتورسیکلت',
                    vehicleModel: c.vehicleModel,
                  }
                : c.status === 'readable' && c.plateText
                  ? {
                      status: 'readable',
                      plateText: c.plateText,
                      confidence: c.confidence,
                      vehicleColor: c.vehicleColor,
                      vehicleType: c.vehicleType,
                      vehicleModel: c.vehicleModel,
                    }
                  : {
                      status: 'unreadable',
                      confidence: c.confidence,
                      vehicleColor: c.vehicleColor,
                      vehicleType: c.vehicleType,
                      vehicleModel: c.vehicleModel,
                      unreadableReason:
                        c.unreadableReason || 'نیاز به وضوح یا زاویه بهتر پلاک',
                    },
          }));

          onScanBatch({
            detections,
            fullFrameDataUrl,
            capturePhoto: captureHighResPhoto,
            cropPlatePhoto,
            sourceMode: 'camera',
            batchLatencyMs: Math.max(8, Math.round(performance.now() - tStart)),
          });
        }
      }
    };

    const timer = window.setInterval(() => {
      void tick();
    }, intervalMs);

    return () => window.clearInterval(timer);
  }, [
    isMonitoring,
    sourceMode,
    settings.scanFps,
    captureFastThumb,
    captureHighResPhoto,
    cropPlatePhoto,
    onScanBatch,
    onSimulatorTelemetry,
    onUpdateSettings,
  ]);

  const handleVideoFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (videoFileUrl) URL.revokeObjectURL(videoFileUrl);
    const url = URL.createObjectURL(file);
    setVideoFileUrl(url);
    onSourceModeChange('camera');
    setCameraError(null);
  };

  const togglePhoneLensMode = () => {
    const nextMode =
      settings.cameraDeviceMode === 'phone-lens-only' ? 'external-night' : 'phone-lens-only';
    onUpdateSettings({ cameraDeviceMode: nextMode });
  };

  return (
    <section
      aria-label="مانیتورینگ دوربین پلاک‌خوان"
      className="rounded-[6px] border border-white/15 border-t-white/25 bg-[#0d1117] overflow-hidden flex flex-col shadow-md"
    >
      {/* Minimal Windows-Fluent Camera Menu Bar */}
      <div className="px-2 py-1.5 bg-gradient-to-b from-[#171d28] to-[#11161f] border-b border-white/10 flex items-center justify-between gap-1 text-[10px]">
        <div className="flex items-center gap-1 overflow-x-auto min-w-0">
          <button
            type="button"
            onClick={() => {
              setVideoFileUrl(null);
              onSourceModeChange(sourceMode === 'simulator' ? 'camera' : 'simulator');
            }}
            className="h-7 px-2.5 rounded-[4px] bg-gradient-to-b from-[#232c3b] to-[#171d28] hover:from-[#2b3648] hover:to-[#1d2432] border border-white/10 border-t-white/25 text-slate-100 inline-flex items-center gap-1 shrink-0 cursor-pointer shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]"
          >
            {sourceMode === 'simulator' ? (
              <>
                <Camera className="w-3 h-3 text-sky-400" />
                <span>دوربین</span>
              </>
            ) : (
              <>
                <Video className="w-3 h-3 text-emerald-400" />
                <span>شبیه‌ساز</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title="تحلیل فایل ویدیو"
            className="h-7 px-2.5 rounded-[4px] bg-gradient-to-b from-[#232c3b] to-[#171d28] hover:from-[#2b3648] hover:to-[#1d2432] border border-white/10 border-t-white/25 text-slate-200 inline-flex items-center gap-1 shrink-0 cursor-pointer shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]"
          >
            <Film className="w-3 h-3 text-slate-300" />
            <span>ویدیو</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="video/*"
            onChange={handleVideoFileChange}
            className="hidden"
          />

          <button
            type="button"
            onClick={() => onUpdateSettings({ nightBoost: !settings.nightBoost })}
            title="حالت دید در شب با دوربین خارجی باکیفیت"
            className={`h-7 px-2.5 rounded-[4px] border inline-flex items-center gap-1 shrink-0 cursor-pointer shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] ${
              settings.nightBoost
                ? 'bg-gradient-to-b from-sky-500/35 to-sky-700/30 border-sky-400/60 border-t-sky-300/70 text-sky-100'
                : 'bg-gradient-to-b from-[#232c3b] to-[#171d28] border-white/10 border-t-white/20 text-slate-300'
            }`}
          >
            <Moon className="w-3 h-3" />
            <span>شب</span>
          </button>

          <button
            type="button"
            onClick={() =>
              onUpdateSettings({ stabilizationEnabled: !settings.stabilizationEnabled })
            }
            title="لرزش‌گیر الکترونیکی تصویر در حرکت"
            className={`h-7 px-2.5 rounded-[4px] border inline-flex items-center gap-1 shrink-0 cursor-pointer shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] ${
              settings.stabilizationEnabled
                ? 'bg-gradient-to-b from-emerald-500/30 to-emerald-700/25 border-emerald-400/55 border-t-emerald-300/65 text-emerald-200'
                : 'bg-gradient-to-b from-[#232c3b] to-[#171d28] border-white/10 border-t-white/20 text-slate-300'
            }`}
          >
            <ShieldCheck className="w-3 h-3" />
            <span>لرزش‌گیر</span>
          </button>

          <button
            type="button"
            onClick={togglePhoneLensMode}
            title="تغییر بین فقط لنز گوشی و دوربین خارجی باکیفیت در شب"
            className={`h-7 px-2.5 rounded-[4px] border inline-flex items-center gap-1 shrink-0 cursor-pointer shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] ${
              settings.cameraDeviceMode === 'phone-lens-only'
                ? 'bg-gradient-to-b from-violet-500/30 to-violet-700/25 border-violet-400/55 border-t-violet-300/65 text-violet-100'
                : 'bg-gradient-to-b from-[#232c3b] to-[#171d28] border-white/10 border-t-white/20 text-slate-200'
            }`}
          >
            <Smartphone className="w-3 h-3" />
            <span>
              {settings.cameraDeviceMode === 'phone-lens-only'
                ? 'فقط لنز گوشی'
                : 'خارجی شب ۴K'}
            </span>
          </button>

          <button
            type="button"
            onClick={handleManualOncomingBurstClick}
            title="ثبت دستی ۵ فریم واضح از خودروی عبوری از روبرو"
            className={`h-7 px-2.5 rounded-[4px] border font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer shadow-[inset_0_1px_0_rgba(255,255,255,0.2)] ${
              manualBurstStep > 0
                ? 'bg-gradient-to-b from-cyan-400 to-cyan-500 text-slate-950 border-cyan-300'
                : 'bg-gradient-to-b from-cyan-500/30 to-cyan-700/25 hover:from-cyan-500/40 hover:to-cyan-700/35 border-cyan-400/55 border-t-cyan-300/70 text-cyan-100'
            }`}
          >
            <Aperture className="w-3 h-3" />
            <span>
              {manualBurstStep > 0
                ? `ثبت ${toPersianDigits(manualBurstStep)}/۵`
                : 'روبرو ۵×'}
            </span>
          </button>
        </div>

        <button
          type="button"
          onClick={onToggleMonitoring}
          className={`h-7 px-3 rounded-[4px] border font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer shadow-[inset_0_1px_0_rgba(255,255,255,0.22)] ${
            isMonitoring
              ? 'bg-gradient-to-b from-emerald-500 to-emerald-700 hover:from-emerald-400 hover:to-emerald-600 border-emerald-400/60 text-white'
              : 'bg-gradient-to-b from-amber-500 to-amber-700 hover:from-amber-400 hover:to-amber-600 border-amber-400/60 text-white'
          }`}
        >
          {isMonitoring ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
          <span>{isMonitoring ? 'فعال' : 'مکث'}</span>
        </button>
      </div>

      {/* Pure Clean 16:9 Viewfinder — zero clutter or tracking boxes inside the frame */}
      <div className="relative w-full aspect-video bg-black overflow-hidden">
        {sourceMode === 'simulator' ? (
          <canvas
            ref={simCanvasRef}
            style={{
              transform: `scale(${settings.zoomLevel})`,
              filter: `brightness(${settings.brightness + (settings.nightBoost ? Math.round((settings.exposureGain - 1) * 28) : 0)}%) contrast(${settings.contrast + (settings.hdrEnhance ? 12 : 0) + (settings.nightBoost ? 14 : 0)}%) ${settings.nightBoost && settings.nightIrMonochrome ? 'grayscale(100%)' : ''}`,
            }}
            className="w-full h-full object-fill transition-transform duration-150"
          />
        ) : (
          <video
            ref={videoRef}
            src={videoFileUrl ?? undefined}
            autoPlay
            loop={Boolean(videoFileUrl)}
            muted
            playsInline
            style={{
              transform: `scale(${settings.zoomLevel * (settings.stabilizationEnabled ? 1.04 : 1)})`,
              filter: `brightness(${settings.brightness + (settings.nightBoost ? Math.round((settings.exposureGain - 1) * 28) : 0)}%) contrast(${settings.contrast + (settings.hdrEnhance ? 12 : 0) + (settings.nightBoost ? 14 : 0)}%) ${settings.nightBoost && settings.nightIrMonochrome ? 'grayscale(100%)' : ''}`,
            }}
            className="w-full h-full object-cover transition-transform duration-150"
          />
        )}

        {cameraError && (
          <div className="absolute inset-0 bg-slate-950/90 flex flex-col items-center justify-center p-4 text-center gap-2">
            <p className="text-xs text-rose-300 max-w-xs leading-relaxed">{cameraError}</p>
            <button
              type="button"
              onClick={() => onSourceModeChange('simulator')}
              className="h-8 px-3 rounded bg-sky-600 text-white text-xs font-semibold cursor-pointer"
            >
              بازگشت به جریان ۱۰ خودرو همزمان
            </button>
          </div>
        )}
      </div>
    </section>
  );
};
