import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeRouteDistanceKm,
  computeRouteStops,
  evaluateSightingPass,
  expireStaleOcclusions,
  getAvailableRouteDates,
  mergeOcclusionObservation,
  parsePlateText,
  searchAndFilterSightings,
  toLocalDateKey,
  updateActiveSightingExit,
} from './plateTracker';
import {
  applyNightPlateEnhancement,
  buildParallelRoiGrid,
  classifyVehicleProfile,
  computeEdgeProjectionSignature,
  computeFrameLuminance,
  DIGIT_TEMPLATES_5X7,
  enhanceRgbaFrameClarity,
  estimateFrameShakeOffset,
  localizePlateCandidates,
  matchDigitTemplate5x7,
  otsuThreshold,
  recognizeDigitsFromPatch,
  scanFrameParallelBatch,
  smoothStabilizationVector,
  stabilizeRgbaFrame,
} from './localOcrEngine';
import {
  buildHighResCameraConstraints,
  classifyVideoInputDevice,
  selectPreferredCameraDevice,
} from './cameraDevices';
import {
  evaluateMotionBehaviors,
  type TrackMotionHistory,
} from './behaviorAnalyzer';
import {
  createInitialAgentSnapshot,
  orchestrateMultiAgentCycle,
} from './multiAgentOrchestrator';
import { filterTodaySightings, paginateRowsForPdf } from './pdfReport';
import type { OccludedPlateTrack, PlateSighting, PlateSlots, RoutePoint } from '../types/anpr';

test('parsePlateText parses standard Iranian plate with Persian or ASCII digits', () => {
  const parsed = parsePlateText('۴۲ ب ۶۷۸ ۲۲');
  assert.equal(parsed.canonicalKey, '42-ب-678-22');
  assert.equal(parsed.provinceName, 'تهران');
  assert.equal(parsed.displayText, '۴۲ ب ۶۷۸ — ۲۲');
});

test('evaluateSightingPass tracks entry/exit cooldown, 2X burst, and 3X siren escalation', () => {
  const plate = parsePlateText('12 ج 345 11');
  const first: PlateSighting = {
    id: 's1',
    canonicalKey: plate.canonicalKey,
    plate,
    passNumber: 1,
    alertLevel: 'none',
    timestamp: 1000,
    entryTimestamp: 1000,
    exitTimestamp: 1000,
    dwellMs: 0,
    location: { lat: 35.72, lng: 51.33 },
    confidence: 94,
    vehicleColor: 'سفید',
    vehicleType: 'سواری',
    vehicleModel: 'دنا پلاس',
    thumbnailDataUrl: '',
    burstPhotos: [],
    workerId: 1,
    processingMs: 12,
    laneLabel: 'لاین ۱',
    sourceMode: 'simulator',
  };

  const insideFrame = evaluateSightingPass([first], plate.canonicalKey, 5000, 10_000);
  assert.equal(insideFrame.shouldRecord, false);
  assert.equal(insideFrame.reason, 'cooldown');

  const updated = updateActiveSightingExit([first], 's1', 5000);
  assert.equal(updated[0].exitTimestamp, 5000);
  assert.equal(updated[0].dwellMs, 4000);

  const secondPass = evaluateSightingPass(updated, plate.canonicalKey, 20_000, 10_000);
  assert.equal(secondPass.shouldRecord, true);
  assert.equal(secondPass.passNumber, 2);
  assert.equal(secondPass.alertLevel, '2x');
  assert.equal(secondPass.requiresBurstCapture, true);

  const secondRecord: PlateSighting = {
    ...updated[0],
    id: 's2',
    passNumber: 2,
    alertLevel: '2x',
    timestamp: 20_000,
    entryTimestamp: 20_000,
    exitTimestamp: 21_000,
  };
  const thirdPass = evaluateSightingPass(
    [secondRecord, updated[0]],
    plate.canonicalKey,
    40_000,
    10_000
  );
  assert.equal(thirdPass.shouldRecord, true);
  assert.equal(thirdPass.passNumber, 3);
  assert.equal(thirdPass.alertLevel, '3x-siren');
});

test('mergeOcclusionObservation remembers partial plate behind car and completes when rest enters view', () => {
  const tracks = new Map<string, OccludedPlateTrack>();

  const obs1: PlateSlots = ['4', '5', 'د', null, null, null, null, null];
  const step1 = mergeOcclusionObservation({
    tracks,
    trackId: 'trk-99',
    observedSlots: obs1,
    nowMs: 1000,
    laneLabel: 'لاین ۳',
    workerId: 3,
    vehicleColor: 'مشکی',
    vehicleType: 'سواری',
    vehicleModel: 'پژو ۲۰۷',
    photoDataUrl: 'data:image/jpeg;base64,a',
    location: { lat: 35.72, lng: 51.33 },
  });
  assert.equal(step1.isComplete, false);
  assert.equal(step1.filledCount, 3);

  const obs2: PlateSlots = [null, null, null, '8', '9', '1', '2', '2'];
  const step2 = mergeOcclusionObservation({
    tracks,
    trackId: 'trk-99',
    observedSlots: obs2,
    nowMs: 2200,
    laneLabel: 'لاین ۳',
    workerId: 3,
    vehicleColor: 'مشکی',
    vehicleType: 'سواری',
    vehicleModel: 'پژو ۲۰۷',
    photoDataUrl: 'data:image/jpeg;base64,b',
    location: { lat: 35.72, lng: 51.33 },
  });
  assert.equal(step2.isComplete, true);
  assert.equal(step2.assembledPlateText, '45 د 891 22');
  assert.equal(step2.track.firstSeenAt, 1000);

  const stale = expireStaleOcclusions(tracks, 10_000, 4500);
  assert.equal(stale.length, 1);
  assert.equal(tracks.size, 0);
});

test('buildParallelRoiGrid, localizePlateCandidates, and scanFrameParallelBatch handle 10 simultaneous vehicle regions', async () => {
  const rois = buildParallelRoiGrid(640, 360, 10);
  assert.equal(rois.length, 10);

  const rgba = new Uint8ClampedArray(640 * 360 * 4);
  for (const roi of rois) {
    for (let y = roi.y + 8; y < roi.y + roi.h - 8; y++) {
      for (let x = roi.x + 8; x < roi.x + roi.w - 8; x++) {
        const idx = (y * 640 + x) * 4;
        const stripe = x % 6 < 3 ? 240 : 20;
        rgba[idx] = x < roi.x + 24 ? 20 : stripe;
        rgba[idx + 1] = x < roi.x + 24 ? 60 : stripe;
        rgba[idx + 2] = x < roi.x + 24 ? 210 : stripe;
        rgba[idx + 3] = 255;
      }
    }
  }

  const localized = localizePlateCandidates(rgba, 640, 360, 10);
  assert.ok(localized.length >= 6);

  const batch = await scanFrameParallelBatch(rgba, 640, 360, 10);
  assert.ok(batch.length >= 6);
  // Random stripes without real digit glyphs should honestly classify as unreadable rather than fabricating a plate
  assert.ok(batch.every((b) => b.status === 'unreadable'));
});

test('5x7 digit template matching & recognizeDigitsFromPatch accurately decode crisp rendered plate digits', () => {
  // Check each canonical template maps back to itself with score 1
  for (const [digit, rows] of Object.entries(DIGIT_TEMPLATES_5X7)) {
    const bits = rows.flatMap((r) => r.split('').map((c) => Number(c)));
    const matched = matchDigitTemplate5x7(bits);
    assert.equal(matched.digit, digit);
    assert.equal(matched.score, 1);
  }

  // Render crisp digits "4267811" on white plate strip inside 200x60 RGBA buffer
  const W = 200;
  const H = 60;
  const rgba = new Uint8ClampedArray(W * H * 4);
  rgba.fill(245);
  const seq = ['4', '2', '6', '7', '8', '1', '1'];
  seq.forEach((d, idx) => {
    const tmpl = DIGIT_TEMPLATES_5X7[d];
    const startX = 12 + idx * 24;
    const startY = 14;
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 5; c++) {
        if (tmpl[r][c] === '1') {
          for (let dy = 0; dy < 4; dy++) {
            for (let dx = 0; dx < 3; dx++) {
              const p = ((startY + r * 4 + dy) * W + (startX + c * 3 + dx)) * 4;
              rgba[p] = 15;
              rgba[p + 1] = 15;
              rgba[p + 2] = 15;
            }
          }
        }
      }
    }
  });

  const recognized = recognizeDigitsFromPatch(rgba, W, { x: 0, y: 0, w: W, h: H });
  assert.deepEqual(recognized.digits, seq);
  assert.ok(recognized.avgScore >= 0.9);
});

test('night luminance detection & anti-glare night enhancement improve dark regions while compressing glare', () => {
  const darkPixelBuf = new Uint8ClampedArray(100 * 4);
  for (let i = 0; i < darkPixelBuf.length; i += 4) {
    darkPixelBuf[i] = 28;
    darkPixelBuf[i + 1] = 30;
    darkPixelBuf[i + 2] = 34;
    darkPixelBuf[i + 3] = 255;
  }
  const luma = computeFrameLuminance(darkPixelBuf);
  assert.ok(luma < 40);

  applyNightPlateEnhancement(darkPixelBuf, {
    enabled: true,
    antiGlare: true,
    irMonochrome: false,
    exposureGain: 1.8,
  });
  assert.ok(darkPixelBuf[0] > 70);

  // IR monochrome mode converts channels to equal grayscale high-contrast levels
  const glareBuf = new Uint8ClampedArray([252, 248, 240, 255, 20, 25, 30, 255]);
  applyNightPlateEnhancement(glareBuf, {
    enabled: true,
    antiGlare: true,
    irMonochrome: true,
    exposureGain: 1.6,
  });
  assert.equal(glareBuf[0], glareBuf[1]);
  assert.equal(glareBuf[1], glareBuf[2]);
});

test('EIS anti-shake projection estimation and stabilization compensate frame shift accurately', () => {
  const W = 120;
  const H = 80;
  const makePatternFrame = (shiftX: number, shiftY: number) => {
    const buf = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const idx = (y * W + x) * 4;
        const cx = x - shiftX;
        const cy = y - shiftY;
        const isPlate = cx >= 44 && cx <= 74 && cy >= 32 && cy <= 46;
        const val = isPlate ? 240 : ((cx + cy) % 12 < 6 ? 50 : 25);
        buf[idx] = val;
        buf[idx + 1] = val;
        buf[idx + 2] = val;
        buf[idx + 3] = 255;
      }
    }
    return buf;
  };

  const f1 = makePatternFrame(0, 0);
  const f2 = makePatternFrame(6, -4);
  const sig1 = computeEdgeProjectionSignature(f1, W, H);
  const sig2 = computeEdgeProjectionSignature(f2, W, H);

  const shake = estimateFrameShakeOffset(sig1, sig2, 12);
  assert.ok(shake.dx <= -3 && shake.dx >= -9);
  assert.ok(shake.dy >= 2 && shake.dy <= 6);
  assert.ok(shake.shakeMagnitude > 3);

  const smoothed = smoothStabilizationVector({ x: 0, y: 0 }, shake, 'strong');
  assert.ok(Math.abs(smoothed.x) > 2);

  const stabilized = stabilizeRgbaFrame(f2, W, H, shake.dx, shake.dy, 1.04);
  assert.equal(stabilized.length, f2.length);
});

test('cameraDevices prioritizes external high-res night camera vs phone-lens-only properly', () => {
  assert.equal(classifyVideoInputDevice('ELP USB 4K Starvis Camera'), 'external');
  assert.equal(classifyVideoInputDevice('Back Camera (Main)'), 'phone-rear');
  assert.equal(classifyVideoInputDevice('Front Selfie Camera'), 'phone-front');

  const devices = [
    { deviceId: 'cam-back', label: 'Back Camera (Main)', kind: 'phone-rear' as const },
    { deviceId: 'cam-usb', label: 'USB UVC 4K Starvis Night Cam', kind: 'external' as const },
  ];

  const nightCam = selectPreferredCameraDevice(devices, {
    cameraDeviceMode: 'external-night',
    selectedDeviceId: '',
    facingMode: 'environment',
    nightBoost: true,
  });
  assert.equal(nightCam?.deviceId, 'cam-usb');

  const phoneOnly = selectPreferredCameraDevice(devices, {
    cameraDeviceMode: 'phone-lens-only',
    selectedDeviceId: 'cam-usb',
    facingMode: 'environment',
    nightBoost: true,
  });
  assert.equal(phoneOnly?.deviceId, 'cam-back');

  const constraints = buildHighResCameraConstraints({
    resolution: '1920x1080',
    nightResolution: '3840x2160',
    nightBoost: true,
    facingMode: 'environment',
    cameraDeviceMode: 'external-night',
    stabilizationEnabled: true,
  });
  assert.deepEqual(constraints.width, { ideal: 3840, min: 1280 });
});

test('otsuThreshold, searchAndFilterSightings, computeRouteStops, computeRouteDistanceKm, and getAvailableRouteDates work deterministically', () => {
  assert.equal(otsuThreshold([100, 100, 100, 100]), 100);
  assert.ok(otsuThreshold([15, 20, 25, 210, 220, 235]) >= 25);

  const p1 = parsePlateText('21 س 555 11');
  const p2 = parsePlateText('77 ط 888 68');
  const list: PlateSighting[] = [
    {
      id: '1',
      canonicalKey: p1.canonicalKey,
      plate: p1,
      passNumber: 2,
      alertLevel: '2x',
      timestamp: new Date('2026-11-15T10:15:00').getTime(),
      entryTimestamp: new Date('2026-11-15T10:15:00').getTime(),
      exitTimestamp: new Date('2026-11-15T10:15:05').getTime(),
      dwellMs: 5000,
      location: { lat: 35.72, lng: 51.33, label: 'همت' },
      confidence: 95,
      vehicleColor: 'سفید',
      vehicleType: 'سواری',
      vehicleModel: 'تارا V4',
      thumbnailDataUrl: '',
      burstPhotos: [],
      workerId: 1,
      processingMs: 10,
      laneLabel: 'بخش ۱',
      sourceMode: 'simulator',
    },
    {
      id: '2',
      canonicalKey: p2.canonicalKey,
      plate: p2,
      passNumber: 1,
      alertLevel: 'none',
      timestamp: new Date('2026-11-15T14:20:00').getTime(),
      entryTimestamp: new Date('2026-11-15T14:20:00').getTime(),
      exitTimestamp: new Date('2026-11-15T14:20:02').getTime(),
      dwellMs: 2000,
      location: { lat: 35.73, lng: 51.34, label: 'نیایش' },
      confidence: 91,
      vehicleColor: 'مشکی',
      vehicleType: 'شاسی‌بلند',
      vehicleModel: 'هایما S7',
      thumbnailDataUrl: '',
      burstPhotos: [],
      workerId: 2,
      processingMs: 11,
      laneLabel: 'بخش ۲',
      sourceMode: 'simulator',
    },
  ];

  const byPlate = searchAndFilterSightings(list, { query: '555', passFilter: '2x+' });
  assert.equal(byPlate.length, 1);
  assert.equal(byPlate[0].id, '1');

  const route: RoutePoint[] = [
    { lat: 35.72, lng: 51.33, timestamp: new Date('2026-11-14T09:00:00').getTime(), speedKmh: 45, streetName: 'همت' },
    { lat: 35.721, lng: 51.331, timestamp: new Date('2026-11-14T09:00:01').getTime(), speedKmh: 0, streetName: 'چراغ قرمز همت' },
    { lat: 35.721, lng: 51.331, timestamp: new Date('2026-11-14T09:00:07').getTime(), speedKmh: 1, streetName: 'چراغ قرمز همت' },
    { lat: 35.73, lng: 51.34, timestamp: new Date('2026-11-15T10:00:00').getTime(), speedKmh: 50, streetName: 'ولیعصر' },
  ];
  const stops = computeRouteStops(route, 4);
  assert.equal(stops.length, 1);
  assert.equal(stops[0].durationMs, 6000);

  const distKm = computeRouteDistanceKm(route);
  assert.ok(distKm > 1.2 && distKm < 1.8);

  const dates = getAvailableRouteDates(route);
  assert.deepEqual(dates, [toLocalDateKey(route[3].timestamp), toLocalDateKey(route[0].timestamp)]);
});

test('evaluateMotionBehaviors detects weaving, surge oscillation, shadowing, and enforces cooldown', () => {
  const histories = new Map<string, TrackMotionHistory>();
  const plateDisplay = '۴۲ ب ۶۷۸ — ۲۲';

  // Simulate aggressive weaving across 4 lane transitions inside 8s
  const lanes = [0, 2, 1, 3];
  let events: ReturnType<typeof evaluateMotionBehaviors> = [];
  for (let i = 0; i < lanes.length; i++) {
    events = evaluateMotionBehaviors({
      histories,
      observations: [
        {
          trackId: 'trk-weave',
          plateDisplay,
          canonicalKey: '42-ب-678-22',
          laneIndex: lanes[i],
          depthNorm: 0.65,
          relSpeed: 0.04,
          passNumber: 1,
          nightMode: false,
          timestamp: 1000 + i * 2000,
        },
      ],
      nowMs: 1000 + i * 2000,
    });
  }
  assert.equal(events.length, 1);
  assert.equal(events[0].pattern, 'weaving');

  // Repeat immediately within cooldown -> suppressed
  const cooled = evaluateMotionBehaviors({
    histories,
    observations: [
      {
        trackId: 'trk-weave',
        plateDisplay,
        canonicalKey: '42-ب-678-22',
        laneIndex: 0,
        depthNorm: 0.65,
        relSpeed: 0.04,
        passNumber: 1,
        nightMode: false,
        timestamp: 9000,
      },
    ],
    nowMs: 9000,
  });
  assert.equal(cooled.length, 0);

  // Simulate prolonged shadowing >= 24s
  evaluateMotionBehaviors({
    histories,
    observations: [
      {
        trackId: 'trk-tail',
        plateDisplay: '۱۹ ج ۴۱۲ — ۱۱',
        canonicalKey: '19-ج-412-11',
        laneIndex: 2,
        depthNorm: 0.55,
        relSpeed: 0.02,
        passNumber: 1,
        nightMode: false,
        timestamp: 1000,
      },
    ],
    nowMs: 1000,
  });
  const shadow = evaluateMotionBehaviors({
    histories,
    observations: [
      {
        trackId: 'trk-tail',
        plateDisplay: '۱۹ ج ۴۱۲ — ۱۱',
        canonicalKey: '19-ج-412-11',
        laneIndex: 2,
        depthNorm: 0.56,
        relSpeed: 0.02,
        passNumber: 1,
        nightMode: false,
        timestamp: 27_000,
      },
    ],
    nowMs: 27_000,
  });
  assert.equal(shadow.length, 1);
  assert.equal(shadow[0].pattern, 'shadowing');
});

test('enhanceRgbaFrameClarity stretches low-contrast frames and sharpens edges cleanly', () => {
  const W = 12;
  const H = 12;
  const rgba = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const idx = (y * W + x) * 4;
      const val = x < 6 ? 90 : 140;
      rgba[idx] = val;
      rgba[idx + 1] = val;
      rgba[idx + 2] = val;
      rgba[idx + 3] = 255;
    }
  }
  const out = enhanceRgbaFrameClarity(rgba, W, H, 0.7);
  // Dark side stretched near 0, bright side stretched near 255
  assert.ok(out[(5 * W + 2) * 4] < 30);
  assert.ok(out[(5 * W + 9) * 4] > 220);
});

test('classifyVehicleProfile distinguishes motorcycle, taxi, heavy truck, pickup, SUV, and sedan without confusion', () => {
  const moto = classifyVehicleProfile({ w: 48, h: 90, workerId: 1 }, 640, 360, 40, 40, 45, 28);
  assert.equal(moto.vehicleType, 'موتورسیکلت');

  const taxi = classifyVehicleProfile({ w: 120, h: 95, workerId: 2 }, 640, 360, 210, 175, 45, 25);
  assert.equal(taxi.vehicleType, 'تاکسی');

  const truck = classifyVehicleProfile({ w: 180, h: 150, workerId: 3 }, 640, 360, 220, 220, 225, 30);
  assert.equal(truck.vehicleType, 'باری / سنگین');

  const pickup = classifyVehicleProfile({ w: 130, h: 90, workerId: 4 }, 640, 360, 40, 75, 195, 24);
  assert.equal(pickup.vehicleType, 'وانت');

  const suv = classifyVehicleProfile({ w: 96, h: 90, workerId: 5 }, 640, 360, 50, 55, 65, 27);
  assert.equal(suv.vehicleType, 'شاسی‌بلند');

  const sedan = classifyVehicleProfile({ w: 120, h: 86, workerId: 6 }, 640, 360, 225, 225, 225, 27);
  assert.equal(sedan.vehicleType, 'سواری');
});

test('orchestrateMultiAgentCycle coordinates all 6 agents and generates cross-agent handoffs', () => {
  const init = createInitialAgentSnapshot(1000);
  assert.equal(Object.keys(init.agents).length, 6);

  const next = orchestrateMultiAgentCycle(init, {
    nowMs: 2500,
    scanFps: 10,
    nightBoost: true,
    stabilizationEnabled: true,
    batchLatencyMs: 22,
    readableCount: 5,
    motorcycleCount: 2,
    unreadableCount: 1,
    occludedActiveCount: 1,
    behaviorAlertCount: 1,
    latestBehaviorPhrase: 'هشدار تغییر مسیر مکرر و لایی‌کشی',
    routeKm: 3.45,
    totalSightings: 12,
    repeat2xCount: 2,
    driveConnected: true,
  });

  assert.equal(next.agents['optics-eis'].cyclesCount, 1);
  assert.equal(next.agents['occlusion-memory'].status, 'alert');
  assert.equal(next.agents['psychology-voice'].status, 'alert');
  assert.equal(next.agents['archive-drive'].status, 'active');
  assert.equal(next.handoffs.length, 2);
});

test('filterTodaySightings and paginateRowsForPdf isolate current local day and paginate A4 tables cleanly', () => {
  const refTs = new Date('2026-12-06T15:30:00').getTime();
  const yesterdayTs = new Date('2026-12-05T23:50:00').getTime();
  const earlierTodayTs = new Date('2026-12-06T08:15:00').getTime();
  const p = parsePlateText('21 س 555 11');

  const mkSighting = (id: string, ts: number): PlateSighting => ({
    id,
    canonicalKey: p.canonicalKey,
    plate: p,
    passNumber: 1,
    alertLevel: 'none',
    timestamp: ts,
    entryTimestamp: ts,
    exitTimestamp: ts + 3000,
    dwellMs: 3000,
    location: { lat: 35.72, lng: 51.33, label: 'همت' },
    confidence: 95,
    vehicleColor: 'سفید',
    vehicleType: 'سواری',
    vehicleModel: 'تارا V4',
    thumbnailDataUrl: '',
    burstPhotos: [],
    workerId: 1,
    processingMs: 8,
    laneLabel: 'لاین ۱',
    sourceMode: 'simulator',
  });

  const filtered = filterTodaySightings(
    [
      mkSighting('yday', yesterdayTs),
      mkSighting('early', earlierTodayTs),
      mkSighting('late', refTs),
    ],
    refTs
  );
  assert.deepEqual(
    filtered.map((s) => s.id),
    ['late', 'early']
  );

  assert.equal(paginateRowsForPdf([]).length, 1);
  const pages = paginateRowsForPdf(Array.from({ length: 36 }, (_, i) => i), 15, 19);
  assert.deepEqual(
    pages.map((pg) => pg.length),
    [15, 19, 2]
  );
});
