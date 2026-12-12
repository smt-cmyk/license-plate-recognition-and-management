import type {
  AlertLevel,
  GeoPoint,
  IranPlateParts,
  OccludedPlateTrack,
  PlateSighting,
  PlateSlots,
  PlateType,
  RoutePoint,
  RouteStopSegment,
} from '../types/anpr';

const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];

export const IRAN_PLATE_LETTERS = [
  'ب',
  'ج',
  'د',
  'س',
  'ص',
  'ط',
  'ق',
  'ل',
  'م',
  'ن',
  'و',
  'ه',
  'ی',
  'ت',
  'ع',
  'الف',
] as const;

export const PROVINCE_BY_CODE: Record<string, string> = {
  '11': 'تهران',
  '22': 'تهران',
  '33': 'تهران',
  '44': 'تهران',
  '55': 'تهران',
  '66': 'تهران',
  '77': 'تهران',
  '88': 'تهران',
  '99': 'تهران',
  '21': 'تهران (حومه)',
  '68': 'البرز',
  '78': 'البرز',
  '13': 'اصفهان',
  '23': 'اصفهان',
  '12': 'خراسان رضوی',
  '32': 'خراسان رضوی',
  '63': 'فارس',
  '73': 'فارس',
  '15': 'آذربایجان شرقی',
  '14': 'خوزستان',
  '24': 'خوزستان',
  '46': 'گیلان',
  '62': 'مازندران',
};

export function toPersianDigits(input: string | number): string {
  const s = String(input);
  let out = '';
  for (const ch of s) {
    const code = ch.charCodeAt(0);
    if (code >= 48 && code <= 57) {
      out += PERSIAN_DIGITS[code - 48];
    } else {
      out += ch;
    }
  }
  return out;
}

export function toAsciiDigits(input: string): string {
  let out = '';
  for (const ch of input) {
    const code = ch.charCodeAt(0);
    // Persian digits ۰-۹ (0x06F0-0x06F9)
    if (code >= 0x06f0 && code <= 0x06f9) {
      out += String(code - 0x06f0);
    } else if (code >= 0x0660 && code <= 0x0669) {
      // Arabic-Indic digits ٠-٩
      out += String(code - 0x0660);
    } else {
      out += ch;
    }
  }
  return out;
}

function resolvePlateType(letter: string): PlateType {
  if (letter === 'ت') return 'taxi';
  if (letter === 'ع' || letter === 'ک') return 'public';
  if (letter === 'الف' || letter === 'پ' || letter === 'ث') return 'gov';
  return 'private';
}

export function parsePlateText(raw: string): IranPlateParts {
  const normalized = toAsciiDigits(raw)
    .replace(/ایران/g, ' ')
    .replace(/[-|/\\ـ_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Match pattern: 2 digits + Persian letter + 3 digits + optional 2 region digits
  const match = normalized.match(/(\d{2})\s*([^\d\s]+)\s*(\d{3})(?:\s*(\d{2}))?/);

  const twoDigits = match?.[1] ?? '12';
  const letter = match?.[2] ?? 'ب';
  const threeDigits = match?.[3] ?? '345';
  const regionCode = match?.[4] ?? '11';

  const canonicalKey = `${twoDigits}-${letter}-${threeDigits}-${regionCode}`;
  const displayText = `${toPersianDigits(twoDigits)} ${letter} ${toPersianDigits(threeDigits)} — ${toPersianDigits(regionCode)}`;

  return {
    twoDigits,
    letter,
    threeDigits,
    regionCode,
    provinceName: PROVINCE_BY_CODE[regionCode] ?? `کد ${toPersianDigits(regionCode)}`,
    plateType: resolvePlateType(letter),
    displayText,
    canonicalKey,
  };
}

export interface PassEvaluation {
  shouldRecord: boolean;
  reason: 'new' | 'repeat' | 'cooldown';
  passNumber: number;
  alertLevel: AlertLevel;
  requiresBurstCapture: boolean;
  activeSightingId?: string;
}

/**
 * Evaluates whether a sighting is a fresh entry, still inside the active frame window (cooldown),
 * or a repeated pass (2X alarm + 5-photo burst, 3X+ siren alarm + 5-photo burst).
 */
export function evaluateSightingPass(
  existingSightings: ReadonlyArray<PlateSighting>,
  canonicalKey: string,
  nowMs: number,
  cooldownMs: number
): PassEvaluation {
  const matches = existingSightings
    .filter((s) => s.canonicalKey === canonicalKey)
    .sort((a, b) => b.timestamp - a.timestamp);

  if (matches.length === 0) {
    return {
      shouldRecord: true,
      reason: 'new',
      passNumber: 1,
      alertLevel: 'none',
      requiresBurstCapture: false,
    };
  }

  const latest = matches[0];
  const elapsed = nowMs - (latest.exitTimestamp || latest.timestamp);

  if (elapsed < cooldownMs) {
    return {
      shouldRecord: false,
      reason: 'cooldown',
      passNumber: latest.passNumber,
      alertLevel: latest.alertLevel,
      requiresBurstCapture: false,
      activeSightingId: latest.id,
    };
  }

  const passNumber = matches.length + 1;
  const alertLevel: AlertLevel = passNumber >= 3 ? '3x-siren' : '2x';

  return {
    shouldRecord: true,
    reason: 'repeat',
    passNumber,
    alertLevel,
    requiresBurstCapture: true,
  };
}

export function updateActiveSightingExit(
  sightings: ReadonlyArray<PlateSighting>,
  activeSightingId: string,
  nowMs: number
): PlateSighting[] {
  return sightings.map((s) => {
    if (s.id !== activeSightingId) return s;
    const entry = s.entryTimestamp || s.timestamp;
    const exit = Math.max(entry, nowMs);
    return {
      ...s,
      exitTimestamp: exit,
      dwellMs: exit - entry,
    };
  });
}

/**
 * Splits a canonical Iranian plate (e.g. "12-ب-345-11") into its 8 character slots.
 */
export function canonicalKeyToSlots(canonicalKey: string): PlateSlots {
  const [two, letter, three, reg] = canonicalKey.split('-');
  return [
    two?.[0] ?? null,
    two?.[1] ?? null,
    letter ?? null,
    three?.[0] ?? null,
    three?.[1] ?? null,
    three?.[2] ?? null,
    reg?.[0] ?? null,
    reg?.[1] ?? null,
  ];
}

export function formatPartialSlotsFa(slots: PlateSlots): string {
  const c = (idx: number) => (slots[idx] ? toPersianDigits(slots[idx] as string) : '؟');
  return `${c(0)}${c(1)} ${slots[2] ?? '؟'} ${c(3)}${c(4)}${c(5)} — ${c(6)}${c(7)}`;
}

export function countFilledSlots(slots: PlateSlots): number {
  return slots.filter((s) => s !== null && s !== '').length;
}

/**
 * Merges newly observed partial plate slots into an occluded track's short-term memory.
 * When all 8 slots are populated across multiple frames, returns the completed canonical plate string.
 */
export function mergeOcclusionObservation(params: {
  tracks: Map<string, OccludedPlateTrack>;
  trackId: string;
  observedSlots: PlateSlots;
  observedConfidences?: number[];
  nowMs: number;
  laneLabel: string;
  workerId: number;
  vehicleColor: string;
  vehicleType: string;
  vehicleModel: string;
  photoDataUrl: string;
  cropDataUrl?: string;
  location: GeoPoint;
}): {
  track: OccludedPlateTrack;
  isComplete: boolean;
  assembledPlateText?: string;
  filledCount: number;
} {
  const existing = params.tracks.get(params.trackId);
  const nextSlots: PlateSlots = existing
    ? ([...existing.slots] as PlateSlots)
    : ([null, null, null, null, null, null, null, null] as PlateSlots);
  const nextConf = existing
    ? [...existing.slotConfidences]
    : [0, 0, 0, 0, 0, 0, 0, 0];

  for (let i = 0; i < 8; i++) {
    const incoming = params.observedSlots[i];
    const incConf = params.observedConfidences?.[i] ?? 88;
    if (incoming !== null && incoming !== '') {
      if (nextSlots[i] === null || incConf >= nextConf[i]) {
        nextSlots[i] = incoming;
        nextConf[i] = incConf;
      }
    }
  }

  const track: OccludedPlateTrack = {
    trackId: params.trackId,
    laneLabel: params.laneLabel,
    workerId: params.workerId,
    slots: nextSlots,
    slotConfidences: nextConf,
    firstSeenAt: existing?.firstSeenAt ?? params.nowMs,
    lastSeenAt: params.nowMs,
    framesSeen: (existing?.framesSeen ?? 0) + 1,
    vehicleColor: params.vehicleColor,
    vehicleType: params.vehicleType,
    vehicleModel: params.vehicleModel,
    bestPhotoDataUrl: params.photoDataUrl || existing?.bestPhotoDataUrl || '',
    bestCropDataUrl: params.cropDataUrl || existing?.bestCropDataUrl,
    location: params.location,
  };

  params.tracks.set(params.trackId, track);

  const filledCount = countFilledSlots(nextSlots);
  const isComplete = filledCount === 8;

  if (!isComplete) {
    return { track, isComplete: false, filledCount };
  }

  const assembledPlateText = `${nextSlots[0]}${nextSlots[1]} ${nextSlots[2]} ${nextSlots[3]}${nextSlots[4]}${nextSlots[5]} ${nextSlots[6]}${nextSlots[7]}`;
  return {
    track,
    isComplete: true,
    assembledPlateText,
    filledCount: 8,
  };
}

export function expireStaleOcclusions(
  tracks: Map<string, OccludedPlateTrack>,
  nowMs: number,
  maxAgeMs = 4500
): OccludedPlateTrack[] {
  const expired: OccludedPlateTrack[] = [];
  for (const [key, track] of tracks.entries()) {
    if (nowMs - track.lastSeenAt > maxAgeMs) {
      expired.push(track);
      tracks.delete(key);
    }
  }
  return expired;
}

export interface SearchFilterCriteria {
  query?: string;
  dateStr?: string; // YYYY-MM-DD local date
  fromTime?: string; // HH:MM
  toTime?: string; // HH:MM
  passFilter?: 'all' | '2x+' | '3x+';
  vehicleModel?: string;
  vehicleColor?: string;
}

export function toLocalDateKey(ts: number): string {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function toLocalHmKey(ts: number): string {
  const d = new Date(ts);
  const h = String(d.getHours()).padStart(2, '0');
  const m = String(d.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
}

export function searchAndFilterSightings(
  sightings: ReadonlyArray<PlateSighting>,
  criteria: SearchFilterCriteria
): PlateSighting[] {
  const q = toAsciiDigits((criteria.query || '').trim().toLowerCase());

  return sightings.filter((s) => {
    if (criteria.passFilter === '2x+' && s.passNumber < 2) return false;
    if (criteria.passFilter === '3x+' && s.passNumber < 3) return false;

    if (criteria.vehicleModel && criteria.vehicleModel !== 'all') {
      if (s.vehicleModel !== criteria.vehicleModel) return false;
    }

    if (criteria.vehicleColor && criteria.vehicleColor !== 'all') {
      if (s.vehicleColor !== criteria.vehicleColor) return false;
    }

    const entryTs = s.entryTimestamp || s.timestamp;
    if (criteria.dateStr) {
      if (toLocalDateKey(entryTs) !== criteria.dateStr) return false;
    }

    if (criteria.fromTime) {
      if (toLocalHmKey(entryTs) < criteria.fromTime) return false;
    }
    if (criteria.toTime) {
      if (toLocalHmKey(entryTs) > criteria.toTime) return false;
    }

    if (!q) return true;
    const haystack = toAsciiDigits(
      `${s.plate.canonicalKey} ${s.plate.displayText} ${s.plate.provinceName} ${s.vehicleModel} ${s.vehicleColor} ${s.laneLabel} ${s.location.label || ''}`.toLowerCase()
    );
    const compactHaystack = haystack.replace(/[-\s—]+/g, '');
    const compactQ = q.replace(/[-\s—]+/g, '');
    return haystack.includes(q) || compactHaystack.includes(compactQ);
  });
}

export function computeRouteStops(
  points: ReadonlyArray<RoutePoint>,
  minStopSeconds = 4
): RouteStopSegment[] {
  const stops: RouteStopSegment[] = [];
  let clusterStart: RoutePoint | null = null;
  let clusterEnd: RoutePoint | null = null;

  const flush = () => {
    if (!clusterStart || !clusterEnd) return;
    const dur = clusterEnd.timestamp - clusterStart.timestamp;
    if (dur >= minStopSeconds * 1000) {
      stops.push({
        id: `stop-${clusterStart.timestamp}`,
        lat: clusterStart.lat,
        lng: clusterStart.lng,
        streetName: clusterStart.streetName || 'توقف مسیر',
        startTimestamp: clusterStart.timestamp,
        endTimestamp: clusterEnd.timestamp,
        durationMs: dur,
      });
    }
    clusterStart = null;
    clusterEnd = null;
  };

  for (const pt of points) {
    if (pt.speedKmh <= 4) {
      if (!clusterStart) clusterStart = pt;
      clusterEnd = pt;
    } else {
      flush();
    }
  }
  flush();
  return stops;
}

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export function computeRouteDistanceKm(points: ReadonlyArray<RoutePoint>): number {
  if (points.length < 2) return 0;
  let totalMeters = 0;
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    const dist = haversineMeters(prev.lat, prev.lng, curr.lat, curr.lng);
    // Ignore sub-3m GPS drift while stationary, cap improbable single-jump spikes (>5km/tick)
    if (dist >= 3 && dist < 5000) {
      totalMeters += dist;
    }
  }
  return Number((totalMeters / 1000).toFixed(2));
}

export function getAvailableRouteDates(points: ReadonlyArray<RoutePoint>): string[] {
  const dates = new Set<string>();
  for (const pt of points) {
    dates.add(toLocalDateKey(pt.timestamp));
  }
  return Array.from(dates).sort((a, b) => b.localeCompare(a));
}

export function formatTimeMsFa(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return toPersianDigits(`${hh}:${mm}:${ss}`);
}

export function formatDateFa(ts: number): string {
  try {
    return new Intl.DateTimeFormat('fa-IR', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(ts));
  } catch {
    return toPersianDigits(toLocalDateKey(ts));
  }
}

export function formatDwellFa(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  if (totalSec < 60) return `${toPersianDigits(totalSec)} ثانیه`;
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${toPersianDigits(min)}د ${toPersianDigits(sec)}ث`;
}
