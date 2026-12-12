export type CameraSourceMode = 'simulator' | 'camera';

export type AlertLevel = 'none' | '2x' | '3x-siren';

export type PlateType = 'private' | 'taxi' | 'public' | 'gov';

export interface IranPlateParts {
  twoDigits: string;
  letter: string;
  threeDigits: string;
  regionCode: string;
  provinceName: string;
  plateType: PlateType;
  displayText: string;
  canonicalKey: string;
}

export interface GeoPoint {
  lat: number;
  lng: number;
  accuracy?: number;
  speedKmh?: number;
  label?: string;
}

export interface RoutePoint {
  lat: number;
  lng: number;
  timestamp: number;
  speedKmh: number;
  streetName?: string;
}

export interface RouteStopSegment {
  id: string;
  lat: number;
  lng: number;
  streetName: string;
  startTimestamp: number;
  endTimestamp: number;
  durationMs: number;
}

export interface ActiveDetectionBox {
  id: string;
  trackId: string;
  workerId: number;
  laneLabel: string;
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
  plateText: string;
  passNumber: number;
  alertLevel: AlertLevel;
  confidence: number;
  detectedAt: number;
  unreadable?: boolean;
  partialOccluded?: boolean;
  vehicleModel?: string;
}

export interface PlateSighting {
  id: string;
  canonicalKey: string;
  plate: IranPlateParts;
  passNumber: number;
  alertLevel: AlertLevel;
  timestamp: number;
  entryTimestamp: number;
  exitTimestamp: number;
  dwellMs: number;
  location: GeoPoint;
  confidence: number;
  vehicleColor: string;
  vehicleType: string;
  vehicleModel: string;
  thumbnailDataUrl: string;
  burstPhotos: string[];
  workerId: number;
  processingMs: number;
  laneLabel: string;
  sourceMode: CameraSourceMode;
  recoveredFromOcclusion?: boolean;
}

export interface UnreadableCapture {
  id: string;
  timestamp: number;
  entryTimestamp: number;
  location: GeoPoint;
  photoDataUrl: string;
  plateCropDataUrl?: string;
  reason: string;
  partialHint?: string;
  confidence: number;
  laneLabel: string;
  vehicleColor: string;
  vehicleModel: string;
  workerId: number;
}

export interface MotorcycleCapture {
  id: string;
  timestamp: number;
  location: GeoPoint;
  photoDataUrl: string;
  cropDataUrl?: string;
  laneLabel: string;
  vehicleColor: string;
  vehicleModel: string;
  confidence: number;
  workerId: number;
  sourceMode: CameraSourceMode;
}

export interface ManualOncomingBurst {
  id: string;
  timestamp: number;
  location: GeoPoint;
  frames: string[];
  sourceMode: CameraSourceMode;
  enhanced: boolean;
}

/**
 * 8-slot Iranian plate buffer for vehicles partially occluded behind another car:
 * [d1, d2, letter, d3, d4, d5, r1, r2]
 */
export type PlateSlots = [
  string | null,
  string | null,
  string | null,
  string | null,
  string | null,
  string | null,
  string | null,
  string | null,
];

export interface OccludedPlateTrack {
  trackId: string;
  laneLabel: string;
  workerId: number;
  slots: PlateSlots;
  slotConfidences: number[];
  firstSeenAt: number;
  lastSeenAt: number;
  framesSeen: number;
  vehicleColor: string;
  vehicleType: string;
  vehicleModel: string;
  bestPhotoDataUrl: string;
  bestCropDataUrl?: string;
  location: GeoPoint;
}

export interface AlertBannerItem {
  id: string;
  level: '2x' | '3x-siren';
  plateDisplay: string;
  passNumber: number;
  burstProgress?: number;
}

export interface MonitorSettings {
  resolution: '1280x720' | '1920x1080' | '3840x2160';
  parallelWorkers: number; // up to 10+ simultaneous lanes/ROIs
  scanFps: number;
  trafficDensity: 'normal' | 'heavy10';
  cooldownSeconds: number;
  alarmEnabled: boolean;
  autoBurstOnSecondPass: boolean;
  autoBurstOnThirdPass: boolean;
  zoomLevel: number;
  brightness: number;
  contrast: number;
  sharpness: number;
  hdrEnhance: boolean;
  stabilizationEnabled: boolean;
  stabilizationStrength: 'standard' | 'strong';
  nightBoost: boolean;
  nightAntiGlare: boolean;
  nightIrMonochrome: boolean;
  autoNightDetection: boolean;
  exposureGain: number;
  cameraDeviceMode: 'external-night' | 'phone-lens-only' | 'auto';
  selectedDeviceId: string;
  nightResolution: '3840x2160' | '2560x1440' | '1920x1080';
  facingMode: 'environment' | 'user';
  torchEnabled: boolean;
  gpsMode: 'simulator' | 'live' | 'manual';
  manualLocation: GeoPoint;
  stopMinSeconds: number;
  occlusionMemoryEnabled: boolean;
  voiceBehaviorAlerts: boolean;
}
