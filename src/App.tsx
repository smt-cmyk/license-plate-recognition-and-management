import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Camera,
  Clock,
  CloudUpload,
  FileDown,
  Focus,
  HelpCircle,
  Images,
  Layers,
  ListChecks,
  Map as MapIcon,
  MapPin,
  Printer,
  Search,
  Settings,
  SlidersHorizontal,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { Archive2xView } from './components/Archive2xView';
import { CameraMonitorPanel, type FrameScanBatch } from './components/CameraMonitorPanel';
import { DriveAndAgentsModal } from './components/DriveAndAgentsModal';
import { HistorySearchView } from './components/HistorySearchView';
import { IranPlateBadge } from './components/IranPlateBadge';
import { LiveMapPanel } from './components/LiveMapPanel';
import { SettingsView } from './components/SettingsView';
import { UnreadableMenuView } from './components/UnreadableMenuView';
import type {
  AlertBannerItem,
  CameraSourceMode,
  GeoPoint,
  ManualOncomingBurst,
  MonitorSettings,
  MotorcycleCapture,
  OccludedPlateTrack,
  PlateSighting,
  RoutePoint,
  UnreadableCapture,
} from './types/anpr';
import {
  play2xAlarm,
  play3xSirenAlarm,
  playShutterBurstTick,
  speakBehaviorWarningFa,
  unlockAudio,
} from './utils/alarmAudio';
import {
  evaluateMotionBehaviors,
  type MotionObservation,
  type TrackMotionHistory,
} from './utils/behaviorAnalyzer';
import {
  createInitialAgentSnapshot,
  orchestrateMultiAgentCycle,
  type MultiAgentSnapshot,
} from './utils/multiAgentOrchestrator';
import {
  computeRouteDistanceKm,
  evaluateSightingPass,
  expireStaleOcclusions,
  formatDwellFa,
  formatPartialSlotsFa,
  formatTimeMsFa,
  mergeOcclusionObservation,
  parsePlateText,
  toPersianDigits,
  updateActiveSightingExit,
} from './utils/plateTracker';
import {
  filterTodaySightings,
  generateTodaySightingsPdf,
} from './utils/pdfReport';
import {
  clearAllPersistedData,
  DEFAULT_SETTINGS,
  deleteManualOncomingBurst,
  deleteMotorcycleRecord,
  deleteSightingRecord,
  deleteUnreadableRecord,
  loadAllPersistedData,
  loadSettings,
  saveManualOncomingBurst,
  saveMotorcycleCapture,
  saveRoutePoint,
  saveSettings,
  saveSighting,
  saveUnreadableCapture,
} from './utils/storage';

type AppView =
  | 'camera'
  | 'map'
  | 'sightings'
  | 'archive2x'
  | 'unreadable'
  | 'history'
  | 'optics'
  | 'settings';

export default function App() {
  const [activeView, setActiveView] = useState<AppView>('camera');
  const [settings, setSettings] = useState<MonitorSettings>(() => loadSettings());
  const [sourceMode, setSourceMode] = useState<CameraSourceMode>('simulator');
  const [isMonitoring, setIsMonitoring] = useState<boolean>(true);

  const [sightings, setSightings] = useState<PlateSighting[]>([]);
  const [unreadable, setUnreadable] = useState<UnreadableCapture[]>([]);
  const [motorcycles, setMotorcycles] = useState<MotorcycleCapture[]>([]);
  const [manualBursts, setManualBursts] = useState<ManualOncomingBurst[]>([]);
  const [routePoints, setRoutePoints] = useState<RoutePoint[]>([]);
  const [occludedTracks, setOccludedTracks] = useState<OccludedPlateTrack[]>([]);
  const [isHydrated, setIsHydrated] = useState(false);

  const [currentLocation, setCurrentLocation] = useState<GeoPoint>(
    DEFAULT_SETTINGS.manualLocation
  );
  const [selectedSightingId, setSelectedSightingId] = useState<string | null>(null);
  const [alertQueue, setAlertQueue] = useState<AlertBannerItem[]>([]);
  const [isHubOpen, setIsHubOpen] = useState(false);
  const [driveConnected, setDriveConnected] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [pdfFeedback, setPdfFeedback] = useState<string | null>(null);
  const [agentSnapshot, setAgentSnapshot] = useState<MultiAgentSnapshot>(() =>
    createInitialAgentSnapshot()
  );
  const [deferredInstallPrompt, setDeferredInstallPrompt] = useState<{
    prompt: () => Promise<void>;
  } | null>(null);

  const sightingsRef = useRef<PlateSighting[]>([]);
  sightingsRef.current = sightings;

  const settingsRef = useRef<MonitorSettings>(settings);
  settingsRef.current = settings;

  const currentLocRef = useRef<GeoPoint>(currentLocation);
  currentLocRef.current = currentLocation;

  const routePointsRef = useRef<RoutePoint[]>(routePoints);
  routePointsRef.current = routePoints;

  const driveConnectedRef = useRef<boolean>(driveConnected);
  driveConnectedRef.current = driveConnected;

  const occludedTracksRef = useRef<Map<string, OccludedPlateTrack>>(new Map());
  const motionHistoriesRef = useRef<Map<string, TrackMotionHistory>>(new Map());
  const lastUnreadableByLaneRef = useRef<Map<string, number>>(new Map());
  const lastMotorcycleByTrackRef = useRef<Map<string, number>>(new Map());
  const lastRouteRecordedAtRef = useRef<number>(0);

  // Capture PWA beforeinstallprompt for Mobile / Windows Desktop app installation
  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredInstallPrompt(e as unknown as { prompt: () => Promise<void> });
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  // Hydrate persisted sightings, 5-photo bursts, oncoming captures, motorcycles, unreadable captures, and daily routes from IndexedDB
  useEffect(() => {
    let mounted = true;
    loadAllPersistedData().then((data) => {
      if (!mounted) return;
      setSightings(data.sightings);
      setUnreadable(data.unreadable);
      setMotorcycles(data.motorcycles);
      setManualBursts(data.manualBursts);
      setRoutePoints(data.routePoints);
      setIsHydrated(true);
    });
    return () => {
      mounted = false;
    };
  }, []);

  // Sync manual GPS location immediately when gpsMode === 'manual'
  useEffect(() => {
    if (settings.gpsMode === 'manual') {
      setCurrentLocation(settings.manualLocation);
    }
  }, [settings.gpsMode, settings.manualLocation]);

  // Expire occluded tracks that left camera view completely -> move partial snapshot to Unreadable Menu
  useEffect(() => {
    const timer = window.setInterval(() => {
      const expired = expireStaleOcclusions(occludedTracksRef.current, Date.now(), 4500);
      if (expired.length > 0) {
        for (const tr of expired) {
          const cap: UnreadableCapture = {
            id: `unr-occ-${Date.now()}-${tr.workerId}`,
            timestamp: tr.lastSeenAt,
            entryTimestamp: tr.firstSeenAt,
            location: tr.location,
            photoDataUrl: tr.bestPhotoDataUrl,
            plateCropDataUrl: tr.bestCropDataUrl,
            reason: 'خروج خودرو قبل از تکمیل پلاک نیمه‌پوشیده',
            partialHint: formatPartialSlotsFa(tr.slots),
            confidence: 55,
            laneLabel: tr.laneLabel,
            vehicleColor: tr.vehicleColor,
            vehicleType: tr.vehicleType,
            vehicleModel: tr.vehicleModel,
            workerId: tr.workerId,
          } as UnreadableCapture;
          setUnreadable((prev) => [cap, ...prev]);
          saveUnreadableCapture(cap);
        }
        setOccludedTracks(Array.from(occludedTracksRef.current.values()));
      }
    }, 1500);
    return () => window.clearInterval(timer);
  }, []);

  // Live Geolocation watch when using Real Camera + live GPS mode
  useEffect(() => {
    if (settings.gpsMode !== 'live' || sourceMode === 'simulator') return;
    if (typeof navigator === 'undefined' || !navigator.geolocation) return;

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const speedKmh =
          pos.coords.speed !== null && !Number.isNaN(pos.coords.speed)
            ? Math.max(0, Math.round(pos.coords.speed * 3.6))
            : 0;
        const loc: GeoPoint = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
          speedKmh,
          label: 'موقعیت زنده GPS',
        };
        setCurrentLocation(loc);

        const now = Date.now();
        if (now - lastRouteRecordedAtRef.current >= 3000) {
          lastRouteRecordedAtRef.current = now;
          const pt: RoutePoint = {
            lat: loc.lat,
            lng: loc.lng,
            timestamp: now,
            speedKmh,
            streetName: loc.label,
          };
          setRoutePoints((prev) => [...prev, pt]);
          saveRoutePoint(pt);
        }
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 10000 }
    );

    return () => navigator.geolocation.clearWatch(watchId);
  }, [settings.gpsMode, sourceMode]);

  const handleUpdateSettings = useCallback((patch: Partial<MonitorSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveSettings(next);
      return next;
    });
  }, []);

  const handleSimulatorTelemetry = useCallback(
    (tel: {
      lat: number;
      lng: number;
      streetName: string;
      speedKmh: number;
      isStopped: boolean;
    }) => {
      if (settingsRef.current.gpsMode === 'manual') {
        setCurrentLocation(settingsRef.current.manualLocation);
        return;
      }

      const loc: GeoPoint = {
        lat: tel.lat,
        lng: tel.lng,
        speedKmh: tel.speedKmh,
        label: tel.streetName,
      };
      setCurrentLocation(loc);

      const now = Date.now();
      if (now - lastRouteRecordedAtRef.current >= 2200) {
        lastRouteRecordedAtRef.current = now;
        const pt: RoutePoint = {
          lat: tel.lat,
          lng: tel.lng,
          timestamp: now,
          speedKmh: tel.speedKmh,
          streetName: tel.streetName,
        };
        setRoutePoints((prev) => [...prev, pt]);
        saveRoutePoint(pt);
      }
    },
    []
  );

  const enqueueOrUpdateAlert = useCallback((item: AlertBannerItem) => {
    setAlertQueue((prev) => {
      const idx = prev.findIndex((a) => a.id === item.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = item;
        return next;
      }
      return [item, ...prev].slice(0, 3);
    });
  }, []);

  // Captures 5 high-resolution burst frames sequentially and saves into sighting's 2X archive
  const triggerFivePhotoBurst = useCallback(
    (
      sightingId: string,
      initialPhoto: string,
      capturePhoto: () => string,
      plateDisplay: string,
      passNumber: number,
      level: '2x' | '3x-siren'
    ) => {
      const burst: string[] = initialPhoto ? [initialPhoto] : [];
      let step = burst.length;
      const alertId = `alert-${sightingId}`;

      const captureNext = () => {
        if (step >= 5) {
          setSightings((prev) => {
            const updated = prev.map((s) =>
              s.id === sightingId ? { ...s, burstPhotos: burst } : s
            );
            const target = updated.find((s) => s.id === sightingId);
            if (target) saveSighting(target);
            return updated;
          });
          enqueueOrUpdateAlert({
            id: alertId,
            level,
            plateDisplay,
            passNumber,
            burstProgress: 5,
          });
          return;
        }

        const photo = capturePhoto();
        if (photo) {
          burst.push(photo);
          if (settingsRef.current.alarmEnabled) {
            playShutterBurstTick();
          }
        }
        step += 1;

        enqueueOrUpdateAlert({
          id: alertId,
          level,
          plateDisplay,
          passNumber,
          burstProgress: Math.min(4, step - 1),
        });

        window.setTimeout(captureNext, 140);
      };

      enqueueOrUpdateAlert({
        id: alertId,
        level,
        plateDisplay,
        passNumber,
        burstProgress: 0,
      });

      window.setTimeout(captureNext, 120);
    },
    [enqueueOrUpdateAlert]
  );

  const registerParsedPlate = useCallback(
    (params: {
      rawPlateText: string;
      confidence: number;
      vehicleColor: string;
      vehicleType: string;
      vehicleModel: string;
      laneLabel: string;
      workerId: number;
      processingMs: number;
      thumbnailDataUrl: string;
      sourceMode: CameraSourceMode;
      capturePhoto?: () => string;
      locationOverride?: GeoPoint;
      entryTimestampOverride?: number;
      recoveredFromOcclusion?: boolean;
    }): PlateSighting | null => {
      const now = Date.now();
      const parsed = parsePlateText(params.rawPlateText);
      const cooldownMs = settingsRef.current.cooldownSeconds * 1000;

      const evaluation = evaluateSightingPass(
        sightingsRef.current,
        parsed.canonicalKey,
        now,
        cooldownMs
      );

      if (!evaluation.shouldRecord) {
        if (evaluation.reason === 'cooldown' && evaluation.activeSightingId) {
          const activeId = evaluation.activeSightingId;
          setSightings((prev) => {
            const next = updateActiveSightingExit(prev, activeId, now);
            const target = next.find((s) => s.id === activeId);
            if (target) saveSighting(target);
            return next;
          });
        }
        return null;
      }

      const entryTs = params.entryTimestampOverride ?? now;
      const loc = params.locationOverride ?? currentLocRef.current;
      const newSighting: PlateSighting = {
        id: `sight-${now}-${Math.random().toString(36).slice(2, 7)}`,
        canonicalKey: parsed.canonicalKey,
        plate: parsed,
        passNumber: evaluation.passNumber,
        alertLevel: evaluation.alertLevel,
        timestamp: now,
        entryTimestamp: entryTs,
        exitTimestamp: now,
        dwellMs: Math.max(0, now - entryTs),
        location: { ...loc },
        confidence: params.confidence,
        vehicleColor: params.vehicleColor,
        vehicleType: params.vehicleType,
        vehicleModel: params.vehicleModel,
        thumbnailDataUrl: params.thumbnailDataUrl,
        burstPhotos:
          evaluation.requiresBurstCapture && params.thumbnailDataUrl
            ? [params.thumbnailDataUrl]
            : [],
        workerId: params.workerId,
        processingMs: params.processingMs,
        laneLabel: params.laneLabel,
        sourceMode: params.sourceMode,
        recoveredFromOcclusion: params.recoveredFromOcclusion,
      };

      sightingsRef.current = [newSighting, ...sightingsRef.current];
      setSightings((prev) => [newSighting, ...prev]);
      saveSighting(newSighting);

      if (evaluation.alertLevel === '2x') {
        if (settingsRef.current.alarmEnabled) play2xAlarm();
        if (settingsRef.current.autoBurstOnSecondPass && params.capturePhoto) {
          triggerFivePhotoBurst(
            newSighting.id,
            params.thumbnailDataUrl,
            params.capturePhoto,
            parsed.displayText,
            evaluation.passNumber,
            '2x'
          );
        } else {
          enqueueOrUpdateAlert({
            id: `alert-${newSighting.id}`,
            level: '2x',
            plateDisplay: parsed.displayText,
            passNumber: evaluation.passNumber,
            burstProgress: 5,
          });
        }
      } else if (evaluation.alertLevel === '3x-siren') {
        if (settingsRef.current.alarmEnabled) play3xSirenAlarm();
        if (settingsRef.current.autoBurstOnThirdPass && params.capturePhoto) {
          triggerFivePhotoBurst(
            newSighting.id,
            params.thumbnailDataUrl,
            params.capturePhoto,
            parsed.displayText,
            evaluation.passNumber,
            '3x-siren'
          );
        } else {
          enqueueOrUpdateAlert({
            id: `alert-${newSighting.id}`,
            level: '3x-siren',
            plateDisplay: parsed.displayText,
            passNumber: evaluation.passNumber,
            burstProgress: 5,
          });
        }
      }

      return newSighting;
    },
    [triggerFivePhotoBurst, enqueueOrUpdateAlert]
  );

  // Batch handler processing up to 10+ simultaneous vehicles, photo-only motorcycles & behavior analysis
  const handleScanBatch = useCallback(
    (batch: FrameScanBatch) => {
      const now = Date.now();
      let occlusionChanged = false;
      const motionObs: MotionObservation[] = [];

      for (const det of batch.detections) {
        const res = det.result;

        if (res.status === 'motorcycle') {
          const lastMoto = lastMotorcycleByTrackRef.current.get(det.trackId) ?? 0;
          if (now - lastMoto >= 4500 && batch.fullFrameDataUrl) {
            lastMotorcycleByTrackRef.current.set(det.trackId, now);
            const crop = det.frameBbox ? batch.cropPlatePhoto(det.frameBbox) : undefined;
            const moto: MotorcycleCapture = {
              id: `moto-${now}-${det.workerId}`,
              timestamp: now,
              location: { ...currentLocRef.current },
              photoDataUrl: batch.fullFrameDataUrl,
              cropDataUrl: crop,
              laneLabel: det.laneLabel,
              vehicleColor: res.vehicleColor,
              vehicleModel: res.vehicleModel,
              confidence: res.confidence,
              workerId: det.workerId,
              sourceMode: batch.sourceMode,
            };
            setMotorcycles((prev) => [moto, ...prev].slice(0, 120));
            saveMotorcycleCapture(moto);
          }
          if (det.motionMeta) {
            motionObs.push({
              trackId: det.trackId,
              plateDisplay: 'موتورسیکلت',
              canonicalKey: det.trackId,
              laneIndex: det.motionMeta.laneIndex,
              depthNorm: det.motionMeta.depthNorm,
              relSpeed: det.motionMeta.relSpeed,
              passNumber: 1,
              nightMode: settingsRef.current.nightBoost,
              timestamp: now,
            });
          }
        } else if (res.status === 'readable') {
          const buffered = occludedTracksRef.current.get(det.trackId);
          if (buffered) {
            occludedTracksRef.current.delete(det.trackId);
            occlusionChanged = true;
          }

          const recorded = registerParsedPlate({
            rawPlateText: res.plateText,
            confidence: res.confidence,
            vehicleColor: res.vehicleColor,
            vehicleType: res.vehicleType,
            vehicleModel: res.vehicleModel,
            laneLabel: det.laneLabel,
            workerId: det.workerId,
            processingMs: det.processingMs,
            thumbnailDataUrl: batch.fullFrameDataUrl,
            sourceMode: batch.sourceMode,
            capturePhoto: batch.capturePhoto,
            entryTimestampOverride: buffered?.firstSeenAt,
            recoveredFromOcclusion: Boolean(buffered),
          });

          if (det.motionMeta) {
            const parsed = parsePlateText(res.plateText);
            motionObs.push({
              trackId: det.trackId,
              plateDisplay: parsed.displayText,
              canonicalKey: parsed.canonicalKey,
              laneIndex: det.motionMeta.laneIndex,
              depthNorm: det.motionMeta.depthNorm,
              relSpeed: det.motionMeta.relSpeed,
              passNumber: recorded?.passNumber ?? 1,
              nightMode: settingsRef.current.nightBoost,
              timestamp: now,
            });
          }
        } else if (res.status === 'partial') {
          const crop = det.frameBbox ? batch.cropPlatePhoto(det.frameBbox) : undefined;
          const merged = mergeOcclusionObservation({
            tracks: occludedTracksRef.current,
            trackId: det.trackId,
            observedSlots: res.slots,
            nowMs: now,
            laneLabel: det.laneLabel,
            workerId: det.workerId,
            vehicleColor: res.vehicleColor,
            vehicleType: res.vehicleType,
            vehicleModel: res.vehicleModel,
            photoDataUrl: batch.fullFrameDataUrl,
            cropDataUrl: crop,
            location: { ...currentLocRef.current },
          });
          occlusionChanged = true;

          if (merged.isComplete && merged.assembledPlateText) {
            occludedTracksRef.current.delete(det.trackId);
            registerParsedPlate({
              rawPlateText: merged.assembledPlateText,
              confidence: res.confidence,
              vehicleColor: res.vehicleColor,
              vehicleType: res.vehicleType,
              vehicleModel: res.vehicleModel,
              laneLabel: det.laneLabel,
              workerId: det.workerId,
              processingMs: det.processingMs,
              thumbnailDataUrl: batch.fullFrameDataUrl,
              sourceMode: batch.sourceMode,
              capturePhoto: batch.capturePhoto,
              entryTimestampOverride: merged.track.firstSeenAt,
              recoveredFromOcclusion: true,
            });
          }
        } else if (res.status === 'unreadable') {
          const lastUnr = lastUnreadableByLaneRef.current.get(det.laneLabel) ?? 0;
          if (now - lastUnr >= 5500 && batch.fullFrameDataUrl) {
            lastUnreadableByLaneRef.current.set(det.laneLabel, now);
            const crop = det.frameBbox ? batch.cropPlatePhoto(det.frameBbox) : undefined;
            const cap: UnreadableCapture = {
              id: `unr-${now}-${det.workerId}`,
              timestamp: now,
              entryTimestamp: now,
              location: { ...currentLocRef.current },
              photoDataUrl: batch.fullFrameDataUrl,
              plateCropDataUrl: crop,
              reason: res.unreadableReason || 'پلاک ناخوانا در حرکت',
              confidence: res.confidence,
              laneLabel: det.laneLabel,
              vehicleColor: res.vehicleColor,
              vehicleModel: res.vehicleModel,
              workerId: det.workerId,
            };
            setUnreadable((prev) => [cap, ...prev]);
            saveUnreadableCapture(cap);
          }
        }
      }

      if (occlusionChanged) {
        setOccludedTracks(Array.from(occludedTracksRef.current.values()));
      }

      // Voice-only behavioral & psychological motion warning (ZERO visual UI clutter)
      let behaviorCount = 0;
      let latestBehaviorPhrase: string | undefined;
      if (
        settingsRef.current.voiceBehaviorAlerts &&
        settingsRef.current.alarmEnabled &&
        motionObs.length > 0
      ) {
        const events = evaluateMotionBehaviors({
          histories: motionHistoriesRef.current,
          observations: motionObs,
          nowMs: now,
        });
        behaviorCount = events.length;
        if (events.length > 0) {
          latestBehaviorPhrase = events[0].voicePhraseFa;
          speakBehaviorWarningFa(events[0].voicePhraseFa, events[0].severity);
        }
      }

      // Coordinate all 6 specialized agents in real time
      const readableCount = batch.detections.filter((d) => d.result.status === 'readable').length;
      const motorcycleCount = batch.detections.filter(
        (d) => d.result.status === 'motorcycle'
      ).length;
      const unreadableCount = batch.detections.filter(
        (d) => d.result.status === 'unreadable'
      ).length;
      const routeKm = computeRouteDistanceKm(routePointsRef.current);
      const repeatCount = sightingsRef.current.filter((s) => s.passNumber >= 2).length;

      setAgentSnapshot((prev) =>
        orchestrateMultiAgentCycle(prev, {
          nowMs: now,
          scanFps: settingsRef.current.scanFps,
          nightBoost: settingsRef.current.nightBoost,
          stabilizationEnabled: settingsRef.current.stabilizationEnabled,
          batchLatencyMs: batch.batchLatencyMs,
          readableCount,
          motorcycleCount,
          unreadableCount,
          occludedActiveCount: occludedTracksRef.current.size,
          behaviorAlertCount: behaviorCount,
          latestBehaviorPhrase,
          routeKm,
          totalSightings: sightingsRef.current.length,
          repeat2xCount: repeatCount,
          driveConnected: driveConnectedRef.current,
        })
      );
    },
    [registerParsedPlate]
  );

  const handleResolveUnreadable = useCallback(
    (capture: UnreadableCapture, rawPlateText: string) => {
      registerParsedPlate({
        rawPlateText,
        confidence: 100,
        vehicleColor: capture.vehicleColor,
        vehicleType: 'سواری',
        vehicleModel: capture.vehicleModel,
        laneLabel: capture.laneLabel,
        workerId: capture.workerId,
        processingMs: 0,
        thumbnailDataUrl: capture.photoDataUrl,
        sourceMode,
        locationOverride: capture.location,
        entryTimestampOverride: capture.entryTimestamp,
      });

      setUnreadable((prev) => prev.filter((u) => u.id !== capture.id));
      deleteUnreadableRecord(capture.id);
    },
    [registerParsedPlate, sourceMode]
  );

  const handleDeleteUnreadable = useCallback((id: string) => {
    setUnreadable((prev) => prev.filter((u) => u.id !== id));
    deleteUnreadableRecord(id);
  }, []);

  const handleDeleteSighting = useCallback((id: string) => {
    setSightings((prev) => prev.filter((s) => s.id !== id));
    deleteSightingRecord(id);
  }, []);

  const handleDeleteMotorcycle = useCallback((id: string) => {
    setMotorcycles((prev) => prev.filter((m) => m.id !== id));
    deleteMotorcycleRecord(id);
  }, []);

  const handleManualOncomingBurst = useCallback(
    (frames: string[], burstSource: CameraSourceMode) => {
      const burst: ManualOncomingBurst = {
        id: `oncoming-${Date.now()}`,
        timestamp: Date.now(),
        location: { ...currentLocRef.current },
        frames,
        sourceMode: burstSource,
        enhanced: true,
      };
      setManualBursts((prev) => [burst, ...prev].slice(0, 80));
      saveManualOncomingBurst(burst);
    },
    []
  );

  const handleDeleteManualBurst = useCallback((id: string) => {
    setManualBursts((prev) => prev.filter((b) => b.id !== id));
    deleteManualOncomingBurst(id);
  }, []);

  const handleLocateOnMap = useCallback((sighting: PlateSighting) => {
    setSelectedSightingId(sighting.id);
    setActiveView('map');
  }, []);

  const handleClearAll = useCallback(async () => {
    await clearAllPersistedData();
    occludedTracksRef.current.clear();
    motionHistoriesRef.current.clear();
    setOccludedTracks([]);
    setSightings([]);
    setUnreadable([]);
    setMotorcycles([]);
    setManualBursts([]);
    setRoutePoints([]);
    setSelectedSightingId(null);
    setAlertQueue([]);
  }, []);

  const repeat2xCount = useMemo(
    () => sightings.filter((s) => s.passNumber >= 2).length,
    [sightings]
  );

  const todaySightingsCount = useMemo(
    () => filterTodaySightings(sightings).length,
    [sightings]
  );

  const handleExportTodayPdf = useCallback(async () => {
    if (isExportingPdf) return;
    setIsExportingPdf(true);
    setPdfFeedback(null);
    try {
      const res = await generateTodaySightingsPdf({
        sightings,
        routePoints,
        locationLabel: currentLocation.label,
      });
      setPdfFeedback(
        `فایل ${res.fileName} (${toPersianDigits(res.rowCount)} پلاک · ${toPersianDigits(res.pageCount)} صفحه) آماده چاپ ویندوز دانلود شد.`
      );
    } catch {
      setPdfFeedback('خطا در تولید فایل PDF. لطفاً دوباره تلاش کنید.');
    } finally {
      setIsExportingPdf(false);
    }
  }, [isExportingPdf, sightings, routePoints, currentLocation.label]);

  // 10 Windows-11 Fluent compact button tiles with Windows-colored mini button icons + short label + small function text
  const dockButtons: Array<{
    id: string;
    label: string;
    subtitle: string;
    icon: React.ComponentType<{ className?: string }>;
    active: boolean;
    count?: number;
    winIconBg: string;
    accentBar: string;
    activeSurface: string;
    indicatorTone: string;
    onClick: () => void;
  }> = [
    {
      id: 'camera',
      label: 'دوربین',
      subtitle: 'پایش زنده',
      icon: Camera,
      active: activeView === 'camera',
      winIconBg: 'bg-[#0078D4] border-sky-300/60 text-white',
      accentBar: 'bg-[#0078D4]',
      activeSurface:
        'bg-gradient-to-b from-[#1a3452] to-[#112033] border-[#0078D4]/70 border-t-sky-300/70',
      indicatorTone: 'bg-[#38bdf8]',
      onClick: () => setActiveView('camera'),
    },
    {
      id: 'map',
      label: 'نقشه',
      subtitle: 'مسیر و توقف',
      icon: MapIcon,
      active: activeView === 'map',
      winIconBg: 'bg-[#038387] border-teal-300/60 text-white',
      accentBar: 'bg-[#038387]',
      activeSurface:
        'bg-gradient-to-b from-[#14393b] to-[#0d2224] border-teal-400/60 border-t-teal-300/70',
      indicatorTone: 'bg-teal-400',
      onClick: () => setActiveView('map'),
    },
    {
      id: 'sightings',
      label: 'ثبت',
      subtitle: 'لیست پلاک',
      icon: ListChecks,
      active: activeView === 'sightings',
      count: sightings.length,
      winIconBg: 'bg-[#4F46E5] border-indigo-300/60 text-white',
      accentBar: 'bg-[#4F46E5]',
      activeSurface:
        'bg-gradient-to-b from-[#232752] to-[#151833] border-indigo-400/60 border-t-indigo-300/70',
      indicatorTone: 'bg-indigo-400',
      onClick: () => setActiveView('sightings'),
    },
    {
      id: 'archive2x',
      label: 'بایگانی',
      subtitle: '۲X و موتور',
      icon: Images,
      active: activeView === 'archive2x',
      count: repeat2xCount + motorcycles.length + manualBursts.length,
      winIconBg: 'bg-[#D97706] border-amber-300/60 text-white',
      accentBar: 'bg-[#D97706]',
      activeSurface:
        'bg-gradient-to-b from-[#3d2d12] to-[#231a0b] border-amber-400/60 border-t-amber-300/70',
      indicatorTone: 'bg-amber-400',
      onClick: () => setActiveView('archive2x'),
    },
    {
      id: 'unreadable',
      label: 'ناخوانا',
      subtitle: 'اصلاح دستی',
      icon: HelpCircle,
      active: activeView === 'unreadable',
      count: unreadable.length,
      winIconBg: 'bg-[#C50F1F] border-rose-300/60 text-white',
      accentBar: 'bg-[#C50F1F]',
      activeSurface:
        'bg-gradient-to-b from-[#421a24] to-[#251015] border-rose-400/60 border-t-rose-300/70',
      indicatorTone: 'bg-rose-400',
      onClick: () => setActiveView('unreadable'),
    },
    {
      id: 'history',
      label: 'جستجو',
      subtitle: 'روز و ساعت',
      icon: Search,
      active: activeView === 'history',
      winIconBg: 'bg-[#744DA9] border-violet-300/60 text-white',
      accentBar: 'bg-[#744DA9]',
      activeSurface:
        'bg-gradient-to-b from-[#2f2349] to-[#1b142b] border-violet-400/60 border-t-violet-300/70',
      indicatorTone: 'bg-violet-400',
      onClick: () => setActiveView('history'),
    },
    {
      id: 'density10',
      label: '۱۰خودرو',
      subtitle: settings.trafficDensity === 'heavy10' ? 'پایش همزمان' : 'حالت عادی',
      icon: Layers,
      active: settings.trafficDensity === 'heavy10',
      winIconBg:
        settings.trafficDensity === 'heavy10'
          ? 'bg-[#107C10] border-emerald-300/60 text-white'
          : 'bg-[#3b4454] border-white/25 text-slate-200',
      accentBar: 'bg-[#107C10]',
      activeSurface:
        'bg-gradient-to-b from-[#163827] to-[#0d2218] border-emerald-400/60 border-t-emerald-300/70',
      indicatorTone: 'bg-emerald-400',
      onClick: () =>
        handleUpdateSettings({
          trafficDensity: settings.trafficDensity === 'heavy10' ? 'normal' : 'heavy10',
          parallelWorkers: settings.trafficDensity === 'heavy10' ? 4 : 10,
        }),
    },
    {
      id: 'optics',
      label: 'اپتیک',
      subtitle: 'لنز و شب',
      icon: SlidersHorizontal,
      active: activeView === 'optics',
      winIconBg: 'bg-[#0099BC] border-cyan-300/60 text-white',
      accentBar: 'bg-[#0099BC]',
      activeSurface:
        'bg-gradient-to-b from-[#133845] to-[#0c222a] border-cyan-400/60 border-t-cyan-300/70',
      indicatorTone: 'bg-cyan-400',
      onClick: () => setActiveView((v) => (v === 'optics' ? 'camera' : 'optics')),
    },
    {
      id: 'alarm',
      label: settings.alarmEnabled ? 'آلارم' : 'بی‌صدا',
      subtitle: settings.alarmEnabled ? 'هشدار صوتی' : 'سکوت کامل',
      icon: settings.alarmEnabled ? Volume2 : VolumeX,
      active: settings.alarmEnabled,
      winIconBg: settings.alarmEnabled
        ? 'bg-[#CA5010] border-orange-300/60 text-white'
        : 'bg-[#3b4454] border-white/25 text-slate-300',
      accentBar: 'bg-[#CA5010]',
      activeSurface:
        'bg-gradient-to-b from-[#3d2513] to-[#23160c] border-orange-400/60 border-t-orange-300/70',
      indicatorTone: 'bg-orange-400',
      onClick: () => handleUpdateSettings({ alarmEnabled: !settings.alarmEnabled }),
    },
    {
      id: 'settings',
      label: 'تنظیم',
      subtitle: 'سیستم و GPS',
      icon: Settings,
      active: activeView === 'settings',
      winIconBg: 'bg-[#475569] border-slate-300/50 text-white',
      accentBar: 'bg-[#64748b]',
      activeSurface:
        'bg-gradient-to-b from-[#28303e] to-[#191f28] border-slate-400/60 border-t-slate-200/60',
      indicatorTone: 'bg-slate-200',
      onClick: () => setActiveView('settings'),
    },
  ];

  const renderLiveSightingsFeed = (limit: number, showPdfButton = false) => (
    <section
      aria-label="ثبت زنده خودروها"
      className="rounded-lg border border-white/10 bg-[#0d1117] overflow-hidden"
    >
      <div className="px-2.5 py-2 bg-[#121720] border-b border-white/10 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-1.5 font-semibold text-white">
          <Clock className="w-3.5 h-3.5 text-sky-400" />
          <span>
            {showPdfButton
              ? `ثبت پلاک‌های خودرو (امروز ${toPersianDigits(todaySightingsCount)} / کل ${toPersianDigits(sightings.length)})`
              : `ثبت لحظه‌ای (${toPersianDigits(sightings.length)})`}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono-tabular text-slate-400">
          <span className="text-amber-300">۲X+: {toPersianDigits(repeat2xCount)}</span>
          <span>·</span>
          <span>ناخوانا: {toPersianDigits(unreadable.length)}</span>

          {showPdfButton && (
            <button
              type="button"
              data-testid="export-today-pdf-btn"
              disabled={isExportingPdf}
              onClick={() => void handleExportTodayPdf()}
              title="دانلود گزارش جدول‌بندی‌شده پلاک‌های امروز برای چاپ در ویندوز"
              className="h-7 px-2.5 rounded-[4px] bg-gradient-to-b from-[#0078D4] to-[#005A9E] hover:from-[#1084d8] hover:to-[#0068b5] disabled:opacity-60 border border-sky-300/50 text-white text-[10.5px] font-semibold font-sans inline-flex items-center gap-1.5 cursor-pointer shadow-sm"
            >
              <Printer className="w-3 h-3 shrink-0" />
              <FileDown className="w-3 h-3 shrink-0" />
              <span>
                {isExportingPdf
                  ? 'در حال ساخت PDF...'
                  : `دانلود PDF امروز (${toPersianDigits(todaySightingsCount)})`}
              </span>
            </button>
          )}
        </div>
      </div>

      {showPdfButton && pdfFeedback && (
        <div
          data-testid="pdf-export-feedback"
          className="px-3 py-1.5 bg-emerald-950/60 border-b border-emerald-500/30 text-emerald-200 text-[11px]"
        >
          {pdfFeedback}
        </div>
      )}

      {!isHydrated ? (
        <div className="p-4 text-center text-xs text-slate-400">در حال بارگذاری...</div>
      ) : sightings.length === 0 ? (
        <div className="p-4 text-center text-xs text-slate-400">
          در انتظار ورود خودروها به کادر دوربین...
        </div>
      ) : (
        <div className="divide-y divide-white/5" data-testid="live-sightings-list">
          {sightings.slice(0, limit).map((s) => (
            <div
              key={s.id}
              className="px-2.5 py-2 flex items-center justify-between gap-2 hover:bg-white/[0.02]"
            >
              <div className="flex items-center gap-2 min-w-0">
                <IranPlateBadge
                  plate={s.plate}
                  passNumber={s.passNumber}
                  alertLevel={s.alertLevel}
                  size="xs"
                />
                <div className="min-w-0">
                  <div className="text-[11px] text-slate-200 truncate">
                    <span className="text-sky-300 font-semibold">{s.vehicleType}</span> · {s.vehicleModel} · {s.vehicleColor}
                    {s.recoveredFromOcclusion ? ' · حافظه پلاک' : ''}
                  </div>
                  <div className="text-[10px] text-slate-400 font-mono-tabular">
                    {formatTimeMsFa(s.entryTimestamp)} ← {formatTimeMsFa(s.exitTimestamp)} ({formatDwellFa(s.dwellMs)})
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => handleLocateOnMap(s)}
                title="نمایش روی نقشه"
                className="h-7 px-2 rounded bg-[#18202c] hover:bg-slate-700 border border-white/10 text-sky-300 text-[10px] inline-flex items-center gap-1 shrink-0 cursor-pointer"
              >
                <MapPin className="w-3 h-3" />
                <span>مکان</span>
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  );

  return (
    <div
      className="h-[100dvh] flex flex-col bg-[#080a0e] text-slate-100 overflow-hidden select-none"
      onClick={() => unlockAudio()}
    >
      {/* Windows-11 Fluent Dark Mica Titlebar with Start / Agents / Google Drive button */}
      <header className="h-10 shrink-0 bg-gradient-to-b from-[#1a2130] to-[#111620] border-b border-white/15 px-2.5 sm:px-3 flex items-center justify-between gap-2 text-xs shadow-sm">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setIsHubOpen(true)}
            title="منوی ویندوز، ۶ ایجنت هوشمند و Google Drive"
            className="h-7 px-2 rounded-[4px] bg-gradient-to-b from-[#242e40] to-[#171d29] hover:from-[#2d3950] hover:to-[#1e2636] border border-white/15 border-t-white/25 inline-flex items-center gap-1.5 cursor-pointer shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]"
          >
            <span className="inline-grid grid-cols-2 gap-[1.5px] w-3 h-3 shrink-0" aria-hidden="true">
              <span className="bg-[#0078D4] rounded-[0.5px]" />
              <span className="bg-[#107C10] rounded-[0.5px]" />
              <span className="bg-[#FFB900] rounded-[0.5px]" />
              <span className="bg-[#00BCF2] rounded-[0.5px]" />
            </span>
            <span className="font-extrabold tracking-tight text-white">پلاک‌بین</span>
          </button>

          <button
            type="button"
            onClick={() => setIsHubOpen(true)}
            className="h-7 px-2 rounded-[4px] bg-gradient-to-b from-[#0078D4] to-[#005A9E] hover:from-[#1084d8] hover:to-[#0068b5] border border-sky-300/40 text-white text-[10px] font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0 shadow-sm"
          >
            <CloudUpload className="w-3 h-3" />
            <span>درایو و ایجنت‌ها</span>
          </button>

          <button
            type="button"
            onClick={() => setIsHubOpen(true)}
            className="hidden sm:inline-flex h-7 px-2 rounded-[4px] bg-[#1b2332] hover:bg-[#232e42] border border-white/10 text-emerald-300 text-[10px] items-center gap-1 cursor-pointer shrink-0"
          >
            <Bot className="w-3 h-3" />
            <span>۶ ایجنت فعال</span>
          </button>
        </div>

        <div className="flex items-center gap-2 text-[11px] text-slate-300 shrink-0">
          <span className="truncate max-w-[180px] sm:max-w-[240px]">{currentLocation.label || ''}</span>
        </div>
      </header>

      {/* Main Viewport Workspace */}
      <main className="flex-1 min-h-0 overflow-y-auto px-2.5 sm:px-4 py-2.5">
        <div className="max-w-[1440px] mx-auto space-y-2.5">
          {activeView === 'camera' && (
            <>
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-start">
                <div className="lg:col-span-7 space-y-2">
                  <CameraMonitorPanel
                    settings={settings}
                    onUpdateSettings={handleUpdateSettings}
                    sourceMode={sourceMode}
                    onSourceModeChange={setSourceMode}
                    isMonitoring={isMonitoring}
                    onToggleMonitoring={() => setIsMonitoring((v) => !v)}
                    onScanBatch={handleScanBatch}
                    onManualOncomingBurst={handleManualOncomingBurst}
                    onBurstTick={() => {
                      if (settingsRef.current.alarmEnabled) playShutterBurstTick();
                    }}
                    onSimulatorTelemetry={handleSimulatorTelemetry}
                  />

                  {/* Multi-alert 2X/3X queue positioned OUTSIDE the clean camera frame */}
                  {alertQueue.length > 0 && (
                    <div className="space-y-1.5" aria-live="polite">
                      {alertQueue.map((alertItem) => (
                        <div
                          key={alertItem.id}
                          className={`px-3 py-1.5 rounded-lg border flex items-center justify-between gap-2 text-xs ${
                            alertItem.level === '3x-siren'
                              ? 'bg-rose-950/90 border-rose-400/70 text-white'
                              : 'bg-amber-950/85 border-amber-400/60 text-amber-100'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <Focus className="w-3.5 h-3.5 shrink-0" />
                            <div className="truncate">
                              <strong className="font-mono-tabular">
                                {alertItem.plateDisplay}
                              </strong>
                              <span className="mx-1.5">·</span>
                              <span>
                                {alertItem.level === '3x-siren'
                                  ? 'آژیر سنایی ۳X'
                                  : `هشدار تکرار ${toPersianDigits(alertItem.passNumber)}X`}
                              </span>
                              {alertItem.burstProgress !== undefined && (
                                <span className="mr-1.5 font-mono-tabular text-[11px] opacity-90">
                                  ({toPersianDigits(alertItem.burstProgress)}/۵ عکس ۲X)
                                </span>
                              )}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              setAlertQueue((prev) =>
                                prev.filter((a) => a.id !== alertItem.id)
                              )
                            }
                            className="px-2 py-0.5 rounded bg-black/40 hover:bg-black/70 text-[10px] cursor-pointer shrink-0"
                          >
                            بستن
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Desktop shows Live Map beside Camera HUD automatically */}
                <div className="hidden lg:block lg:col-span-5">
                  <LiveMapPanel
                    currentLocation={currentLocation}
                    sightings={sightings}
                    routePoints={routePoints}
                    selectedSightingId={selectedSightingId}
                    onSelectSighting={(s) => setSelectedSightingId(s.id)}
                    stopMinSeconds={settings.stopMinSeconds}
                  />
                </div>
              </div>

              {occludedTracks.length > 0 && (
                <div className="rounded-lg border border-amber-500/30 bg-amber-950/30 px-2.5 py-1.5 text-[11px] flex items-center justify-between gap-2">
                  <span className="text-amber-200 font-medium">
                    حافظه پلاک‌های نیمه‌پوشیده ({toPersianDigits(occludedTracks.length)} خودرو):
                  </span>
                  <span className="font-mono-tabular text-amber-100">
                    {occludedTracks.map((t) => formatPartialSlotsFa(t.slots)).join('  |  ')}
                  </span>
                </div>
              )}

              {renderLiveSightingsFeed(6)}
            </>
          )}

          {activeView === 'map' && (
            <LiveMapPanel
              currentLocation={currentLocation}
              sightings={sightings}
              routePoints={routePoints}
              selectedSightingId={selectedSightingId}
              onSelectSighting={(s) => setSelectedSightingId(s.id)}
              stopMinSeconds={settings.stopMinSeconds}
              compactHeight
            />
          )}

          {activeView === 'sightings' && renderLiveSightingsFeed(120, true)}

          {activeView === 'archive2x' && (
            <Archive2xView
              sightings={sightings}
              motorcycles={motorcycles}
              manualBursts={manualBursts}
              onLocateOnMap={handleLocateOnMap}
              onDeleteMotorcycle={handleDeleteMotorcycle}
              onDeleteManualBurst={handleDeleteManualBurst}
            />
          )}

          {activeView === 'unreadable' && (
            <UnreadableMenuView
              captures={unreadable}
              onResolveCapture={handleResolveUnreadable}
              onDeleteCapture={handleDeleteUnreadable}
            />
          )}

          {activeView === 'history' && (
            <HistorySearchView
              sightings={sightings}
              onLocateOnMap={handleLocateOnMap}
              onDeleteSighting={handleDeleteSighting}
            />
          )}

          {activeView === 'optics' && (
            <section className="rounded-lg border border-white/10 bg-[#0d1117] p-3 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <h2 className="font-bold text-white flex items-center gap-1.5">
                  <SlidersHorizontal className="w-4 h-4 text-sky-400" />
                  تنظیمات اپتیک، لنز، شب و لرزش‌گیر
                </h2>
                <button
                  type="button"
                  onClick={() => setActiveView('camera')}
                  className="h-7 px-2.5 rounded bg-sky-600 text-white text-[11px] font-semibold cursor-pointer"
                >
                  بازگشت به دوربین
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                <label className="space-y-1">
                  <span className="text-slate-400 block">اولویت دوربین و لنز</span>
                  <select
                    value={settings.cameraDeviceMode}
                    onChange={(e) =>
                      handleUpdateSettings({
                        cameraDeviceMode: e.target.value as MonitorSettings['cameraDeviceMode'],
                      })
                    }
                    className="w-full h-8 px-2 rounded bg-[#141a23] border border-white/10 text-white"
                  >
                    <option value="external-night">دوربین خارجی باکیفیت در شب</option>
                    <option value="phone-lens-only">فقط لنز گوشی</option>
                    <option value="auto">خودکار</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-slate-400 block">رزولوشن شب</span>
                  <select
                    value={settings.nightResolution}
                    onChange={(e) =>
                      handleUpdateSettings({
                        nightResolution: e.target.value as MonitorSettings['nightResolution'],
                      })
                    }
                    className="w-full h-8 px-2 rounded bg-[#141a23] border border-white/10 text-white font-mono-tabular"
                  >
                    <option value="3840x2160">4K UHD (3840×2160)</option>
                    <option value="2560x1440">2K QHD (2560×1440)</option>
                    <option value="1920x1080">Full HD</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-slate-400 block">سرعت پردازش (FPS)</span>
                  <select
                    value={settings.scanFps}
                    onChange={(e) =>
                      handleUpdateSettings({ scanFps: Number(e.target.value) })
                    }
                    className="w-full h-8 px-2 rounded bg-[#141a23] border border-white/10 text-white font-mono-tabular"
                  >
                    <option value={4}>۴ FPS</option>
                    <option value={6}>۶ FPS</option>
                    <option value={10}>۱۰ FPS (سریع)</option>
                    <option value={15}>۱۵ FPS (توربو — حداکثر سرعت)</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-slate-400 block">
                    زوم ({toPersianDigits(settings.zoomLevel.toFixed(1))}×)
                  </span>
                  <input
                    type="range"
                    min="1"
                    max="3"
                    step="0.2"
                    value={settings.zoomLevel}
                    onChange={(e) =>
                      handleUpdateSettings({ zoomLevel: Number(e.target.value) })
                    }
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
                    onChange={(e) =>
                      handleUpdateSettings({ brightness: Number(e.target.value) })
                    }
                    className="w-full accent-sky-500"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-400 block">
                    کنتراست ({toPersianDigits(settings.contrast)}٪)
                  </span>
                  <input
                    type="range"
                    min="90"
                    max="155"
                    value={settings.contrast}
                    onChange={(e) =>
                      handleUpdateSettings({ contrast: Number(e.target.value) })
                    }
                    className="w-full accent-sky-500"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-400 block">
                    گین نوردهی شب ({toPersianDigits(settings.exposureGain.toFixed(1))}×)
                  </span>
                  <input
                    type="range"
                    min="1"
                    max="2.4"
                    step="0.1"
                    value={settings.exposureGain}
                    onChange={(e) =>
                      handleUpdateSettings({ exposureGain: Number(e.target.value) })
                    }
                    className="w-full accent-sky-500"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-400 block">شدت لرزش‌گیر</span>
                  <select
                    value={settings.stabilizationStrength}
                    onChange={(e) =>
                      handleUpdateSettings({
                        stabilizationStrength: e.target.value as 'standard' | 'strong',
                      })
                    }
                    className="w-full h-8 px-2 rounded bg-[#141a23] border border-white/10 text-white"
                  >
                    <option value="standard">استاندارد</option>
                    <option value="strong">قوی (جاده ناهموار)</option>
                  </select>
                </label>
              </div>

              <div className="flex flex-wrap gap-3 pt-1 border-t border-white/10">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.stabilizationEnabled}
                    onChange={(e) =>
                      handleUpdateSettings({ stabilizationEnabled: e.target.checked })
                    }
                    className="w-3.5 h-3.5 accent-emerald-500"
                  />
                  <span>لرزش‌گیر (EIS)</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.nightBoost}
                    onChange={(e) => handleUpdateSettings({ nightBoost: e.target.checked })}
                    className="w-3.5 h-3.5 accent-sky-500"
                  />
                  <span>ثبت در شب</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.nightAntiGlare}
                    onChange={(e) => handleUpdateSettings({ nightAntiGlare: e.target.checked })}
                    className="w-3.5 h-3.5 accent-sky-500"
                  />
                  <span>ضدبازتاب نور چراغ</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.nightIrMonochrome}
                    onChange={(e) =>
                      handleUpdateSettings({ nightIrMonochrome: e.target.checked })
                    }
                    className="w-3.5 h-3.5 accent-sky-500"
                  />
                  <span>مادون‌قرمز (IR)</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.hdrEnhance}
                    onChange={(e) => handleUpdateSettings({ hdrEnhance: e.target.checked })}
                    className="w-3.5 h-3.5 accent-sky-500"
                  />
                  <span>HDR پلاک</span>
                </label>
              </div>
            </section>
          )}

          {activeView === 'settings' && (
            <SettingsView
              settings={settings}
              onUpdateSettings={handleUpdateSettings}
              onClearAllData={handleClearAll}
            />
          )}
        </div>
      </main>

      {/* Windows-11 Fluent Taskbar Dock — compact beveled button tiles with small Windows-colored button icon + title + function caption */}
      <footer className="shrink-0 bg-gradient-to-b from-[#141923]/95 to-[#0b0e14]/98 backdrop-blur-xl border-t border-white/15 px-1.5 py-1.5 z-40 shadow-[0_-4px_20px_rgba(0,0,0,0.5)]">
        <nav
          aria-label="دکمه‌های دسترسی سریع قابلیت‌ها"
          className="max-w-[1440px] mx-auto grid grid-cols-5 md:grid-cols-10 gap-1"
        >
          {dockButtons.map((btn) => {
            const Icon = btn.icon;
            return (
              <button
                key={btn.id}
                type="button"
                onClick={btn.onClick}
                className={`relative h-[48px] rounded-[4px] border flex flex-col items-center justify-center px-1 transition-all cursor-pointer overflow-hidden shadow-sm ${
                  btn.active
                    ? `${btn.activeSurface} text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]`
                    : 'bg-gradient-to-b from-[#1b2230] to-[#121720] hover:from-[#232c3e] hover:to-[#171d29] border-white/10 border-t-white/25 text-slate-200'
                }`}
              >
                {/* Top Windows Fluent accent bar */}
                <span
                  className={`absolute top-0 inset-x-0 h-[2px] ${
                    btn.active ? btn.accentBar : 'bg-white/10'
                  }`}
                />

                <div className="flex items-center justify-center gap-1 max-w-full">
                  <span
                    className={`w-[17px] h-[17px] rounded-[3px] border flex items-center justify-center shrink-0 shadow-xs ${btn.winIconBg}`}
                  >
                    <Icon className="w-2.5 h-2.5 shrink-0" />
                  </span>
                  <span className="text-[10.5px] font-bold leading-tight tracking-tight truncate">
                    {btn.label}
                  </span>
                </div>

                <span
                  className={`text-[8px] leading-tight truncate max-w-full mt-0.5 ${
                    btn.active ? 'text-slate-200' : 'text-slate-400'
                  }`}
                >
                  {btn.subtitle}
                </span>

                {btn.count !== undefined && btn.count > 0 && (
                  <span className="absolute top-1 left-1 px-1 rounded-[2px] bg-black/55 border border-white/10 text-[8px] font-mono-tabular font-bold text-amber-300 leading-tight">
                    {toPersianDigits(btn.count)}
                  </span>
                )}

                {btn.active && (
                  <span
                    className={`absolute bottom-[2px] w-5 h-[2px] rounded-full ${btn.indicatorTone}`}
                  />
                )}
              </button>
            );
          })}
        </nav>
      </footer>

      <DriveAndAgentsModal
        isOpen={isHubOpen}
        onClose={() => setIsHubOpen(false)}
        agentSnapshot={agentSnapshot}
        settings={settings}
        onUpdateSettings={handleUpdateSettings}
        sightings={sightings}
        motorcycles={motorcycles}
        manualBursts={manualBursts}
        routePoints={routePoints}
        canInstallPwa={Boolean(deferredInstallPrompt)}
        onTriggerPwaInstall={() => {
          void deferredInstallPrompt?.prompt();
          setDeferredInstallPrompt(null);
        }}
        onDriveAuthChange={setDriveConnected}
      />
    </div>
  );
}
