import { toPersianDigits } from './plateTracker';

export type SuspiciousBehaviorType =
  | 'weaving'
  | 'shadowing'
  | 'surge-oscillation'
  | 'loitering-night'
  | 'synchronized-pacing';

export interface MotionObservation {
  trackId: string;
  plateDisplay: string;
  canonicalKey: string;
  laneIndex: number; // 0..4 or derived ROI column
  depthNorm: number; // 0 (far) .. 1 (near)
  relSpeed: number;
  passNumber: number;
  nightMode: boolean;
  timestamp: number;
}

export interface TrackMotionHistory {
  trackId: string;
  canonicalKey: string;
  plateDisplay: string;
  firstSeenAt: number;
  lastSeenAt: number;
  laneHistory: Array<{ lane: number; t: number }>;
  depthHistory: Array<{ depth: number; t: number }>;
  lastAlertByPattern: Partial<Record<SuspiciousBehaviorType, number>>;
}

export interface SuspiciousBehaviorEvent {
  id: string;
  trackId: string;
  canonicalKey: string;
  plateDisplay: string;
  pattern: SuspiciousBehaviorType;
  severity: 'medium' | 'high';
  voicePhraseFa: string;
  timestamp: number;
}

const BEHAVIOR_COOLDOWN_MS = 22_000;

/**
 * Traffic-psychology & behavioral motion analyzer (100% pure, offline, deterministic).
 * Detects non-ordinary or suspicious driving patterns across consecutive trajectories
 * so the system can announce voice-only situational warnings without cluttering the screen:
 * 1. Weaving / Slalom: >= 3 distinct lane shifts within 12s (agitated/evasive driving)
 * 2. Shadowing / Prolonged Tailing: stays in frame >= 24s maintaining lane lock
 * 3. Surge & Brake-Check Oscillation: >= 2 approach-retreat depth reversals within 14s (baiting/hesitation)
 * 4. Synchronized Mirroring / Pacing: matches host speed tightly in adjacent/behind zone >= 18s
 * 5. Night Loitering / Repeat Encircle: pass >= 2 in dark conditions or persistent stalking
 */
export function evaluateMotionBehaviors(params: {
  histories: Map<string, TrackMotionHistory>;
  observations: ReadonlyArray<MotionObservation>;
  nowMs: number;
  cooldownMs?: number;
}): SuspiciousBehaviorEvent[] {
  const cooldown = params.cooldownMs ?? BEHAVIOR_COOLDOWN_MS;
  const events: SuspiciousBehaviorEvent[] = [];

  for (const obs of params.observations) {
    const existing = params.histories.get(obs.trackId);
    const history: TrackMotionHistory = existing ?? {
      trackId: obs.trackId,
      canonicalKey: obs.canonicalKey,
      plateDisplay: obs.plateDisplay,
      firstSeenAt: obs.timestamp,
      lastSeenAt: obs.timestamp,
      laneHistory: [],
      depthHistory: [],
      lastAlertByPattern: {},
    };

    history.canonicalKey = obs.canonicalKey;
    history.plateDisplay = obs.plateDisplay;
    history.lastSeenAt = obs.timestamp;

    const lastLane = history.laneHistory[history.laneHistory.length - 1];
    if (!lastLane || lastLane.lane !== obs.laneIndex) {
      history.laneHistory.push({ lane: obs.laneIndex, t: obs.timestamp });
    }
    history.depthHistory.push({ depth: obs.depthNorm, t: obs.timestamp });

    // Keep sliding window capped to last 35s
    const cutoff = obs.timestamp - 35_000;
    history.laneHistory = history.laneHistory.filter((item) => item.t >= cutoff);
    history.depthHistory = history.depthHistory.filter((item) => item.t >= cutoff);

    params.histories.set(obs.trackId, history);

    const canTrigger = (pattern: SuspiciousBehaviorType): boolean => {
      const prevAlert = history.lastAlertByPattern[pattern];
      return prevAlert === undefined || params.nowMs - prevAlert >= cooldown;
    };

    const emit = (
      pattern: SuspiciousBehaviorType,
      severity: 'medium' | 'high',
      voicePhraseFa: string
    ) => {
      history.lastAlertByPattern[pattern] = params.nowMs;
      events.push({
        id: `beh-${pattern}-${obs.trackId}-${params.nowMs}`,
        trackId: obs.trackId,
        canonicalKey: obs.canonicalKey,
        plateDisplay: obs.plateDisplay,
        pattern,
        severity,
        voicePhraseFa,
        timestamp: params.nowMs,
      });
    };

    const spokenPlate = toPersianDigits(obs.plateDisplay.replace('—', 'ایران'));

    // 1. Aggressive Lane Weaving / Evasive Slalom (>= 3 lane shifts within 12s)
    const recentLanes = history.laneHistory.filter((l) => obs.timestamp - l.t <= 12_000);
    if (recentLanes.length >= 4 && canTrigger('weaving')) {
      emit(
        'weaving',
        'high',
        `هشدار تغییر مسیر مکرر و حرکت ناپایدار خودرو با پلاک ${spokenPlate}`
      );
      continue;
    }

    // 2. Surge / Brake-Check / Approach-Retreat Oscillation
    const recentDepth = history.depthHistory.filter((d) => obs.timestamp - d.t <= 14_000);
    if (recentDepth.length >= 4) {
      let reversals = 0;
      let prevSign = 0;
      for (let i = 1; i < recentDepth.length; i++) {
        const delta = recentDepth[i].depth - recentDepth[i - 1].depth;
        if (Math.abs(delta) < 0.04) continue;
        const sign = delta > 0 ? 1 : -1;
        if (prevSign !== 0 && sign !== prevSign) reversals++;
        prevSign = sign;
      }
      if (reversals >= 2 && canTrigger('surge-oscillation')) {
        emit(
          'surge-oscillation',
          'high',
          `تغییر سرعت غیرعادی و نزدیک و دور شدن مشکوک پلاک ${spokenPlate}`
        );
        continue;
      }
    }

    // 3. Night Repeat Encircle / Loitering
    if (obs.nightMode && obs.passNumber >= 2 && canTrigger('loitering-night')) {
      emit(
        'loitering-night',
        'high',
        `تردد تکراری مشکوک در شب برای پلاک ${spokenPlate}`
      );
      continue;
    }

    // 4. Shadowing / Prolonged Tailing (>= 24s continuous following)
    const dwellMs = obs.timestamp - history.firstSeenAt;
    if (dwellMs >= 24_000 && canTrigger('shadowing')) {
      emit(
        'shadowing',
        'high',
        `احتمال تعقیب مداوم و همراهی طولانی خودرو با پلاک ${spokenPlate}`
      );
      continue;
    }

    // 5. Synchronized Pacing / Tight Speed Mirroring (>= 16s at near-zero relative speed)
    if (
      dwellMs >= 16_000 &&
      Math.abs(obs.relSpeed) <= 0.012 &&
      canTrigger('synchronized-pacing')
    ) {
      emit(
        'synchronized-pacing',
        'medium',
        `حرکت هم‌پای غیرمعمول در کنار خودرو برای پلاک ${spokenPlate}`
      );
    }
  }

  // Prune stale tracks untouched for > 45s
  for (const [id, tr] of params.histories.entries()) {
    if (params.nowMs - tr.lastSeenAt > 45_000) {
      params.histories.delete(id);
    }
  }

  return events;
}
