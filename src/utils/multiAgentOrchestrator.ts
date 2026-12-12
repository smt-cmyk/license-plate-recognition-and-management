export type AgentId =
  | 'optics-eis'
  | 'plate-classifier'
  | 'occlusion-memory'
  | 'psychology-voice'
  | 'geo-patrol'
  | 'archive-drive';

export interface AgentNodeState {
  id: AgentId;
  titleFa: string;
  roleFa: string;
  status: 'active' | 'alert' | 'standby';
  cyclesCount: number;
  lastSummaryFa: string;
  lastUpdatedAt: number;
  accentColor: 'sky' | 'emerald' | 'amber' | 'rose' | 'teal' | 'violet';
}

export interface AgentHandoffEvent {
  id: string;
  fromAgent: AgentId;
  toAgent: AgentId;
  messageFa: string;
  timestamp: number;
}

export interface MultiAgentSnapshot {
  agents: Record<AgentId, AgentNodeState>;
  handoffs: AgentHandoffEvent[];
  recommendedFps?: number;
  recommendedNightBoost?: boolean;
}

export interface OrchestratorCycleInput {
  nowMs: number;
  scanFps: number;
  nightBoost: boolean;
  stabilizationEnabled: boolean;
  batchLatencyMs: number;
  readableCount: number;
  motorcycleCount: number;
  unreadableCount: number;
  occludedActiveCount: number;
  behaviorAlertCount: number;
  latestBehaviorPhrase?: string;
  routeKm: number;
  totalSightings: number;
  repeat2xCount: number;
  driveConnected: boolean;
}

export function createInitialAgentSnapshot(nowMs = Date.now()): MultiAgentSnapshot {
  return {
    agents: {
      'optics-eis': {
        id: 'optics-eis',
        titleFa: 'ایجنت اپتیک و لرزش‌گیر',
        roleFa: 'تنظیم نور شب، لنز خارجی ۴K و خنثی‌سازی لرزش جاده',
        status: 'active',
        cyclesCount: 0,
        lastSummaryFa: 'آماده پایش نور و تثبیت کادر',
        lastUpdatedAt: nowMs,
        accentColor: 'sky',
      },
      'plate-classifier': {
        id: 'plate-classifier',
        titleFa: 'ایجنت تشخیص پلاک و کلاس خودرو',
        roleFa: 'تفکیک سواری، شاسی‌بلند، وانت، تاکسی، سنگین و موتور',
        status: 'active',
        cyclesCount: 0,
        lastSummaryFa: 'در حال پردازش موازی ۱۰ خودرو همزمان',
        lastUpdatedAt: nowMs,
        accentColor: 'emerald',
      },
      'occlusion-memory': {
        id: 'occlusion-memory',
        titleFa: 'ایجنت حافظه پلاک نیمه‌پوشیده',
        roleFa: 'تکمیل پلاک‌های مسدودشده بین فریم‌ها بدون خطا',
        status: 'active',
        cyclesCount: 0,
        lastSummaryFa: 'رصد بخش‌های چپ و راست پلاک',
        lastUpdatedAt: nowMs,
        accentColor: 'amber',
      },
      'psychology-voice': {
        id: 'psychology-voice',
        titleFa: 'ایجنت تحلیل روان‌شناختی حرکت',
        roleFa: 'تشخیص لایی‌کشی، تعقیب و توقف مشکوک (فقط صوتی)',
        status: 'active',
        cyclesCount: 0,
        lastSummaryFa: 'پایش پیوسته رفتار حرکتی خودروها',
        lastUpdatedAt: nowMs,
        accentColor: 'rose',
      },
      'geo-patrol': {
        id: 'geo-patrol',
        titleFa: 'ایجنت نقشه و مسیر گشت',
        roleFa: 'ثبت کیلومتر طی‌شده، ایستگاه‌های توقف و نقاط ۲X',
        status: 'active',
        cyclesCount: 0,
        lastSummaryFa: 'ردیابی آفلاین مسیر روزانه',
        lastUpdatedAt: nowMs,
        accentColor: 'teal',
      },
      'archive-drive': {
        id: 'archive-drive',
        titleFa: 'ایجنت بایگانی و Google Drive',
        roleFa: 'مدیریت عکس ۵تایی ۲X، موتور، روبرو ۵× و بکاپ درایو',
        status: 'standby',
        cyclesCount: 0,
        lastSummaryFa: 'آماده همگام‌سازی کد و گزارش‌ها',
        lastUpdatedAt: nowMs,
        accentColor: 'violet',
      },
    },
    handoffs: [],
  };
}

/**
 * Coordinates all 6 specialized local agents in one deterministic cycle, exchanging cross-agent
 * handoffs (e.g. Classifier -> Archive on motorcycle photo-only capture, Occlusion -> Classifier
 * on plate reconstruction, Psychology -> Voice Audio).
 */
export function orchestrateMultiAgentCycle(
  prev: MultiAgentSnapshot,
  input: OrchestratorCycleInput
): MultiAgentSnapshot {
  const nextAgents: Record<AgentId, AgentNodeState> = { ...prev.agents };
  const newHandoffs: AgentHandoffEvent[] = [];

  const pushHandoff = (fromAgent: AgentId, toAgent: AgentId, messageFa: string) => {
    newHandoffs.push({
      id: `hf-${input.nowMs}-${fromAgent}-${toAgent}-${newHandoffs.length}`,
      fromAgent,
      toAgent,
      messageFa,
      timestamp: input.nowMs,
    });
  };

  // 1. Optics & EIS Agent
  nextAgents['optics-eis'] = {
    ...prev.agents['optics-eis'],
    status: input.nightBoost || input.stabilizationEnabled ? 'active' : 'standby',
    cyclesCount: prev.agents['optics-eis'].cyclesCount + 1,
    lastSummaryFa: `لرزش‌گیر ${input.stabilizationEnabled ? 'فعال' : 'خاموش'} · ${
      input.nightBoost ? 'دید شب ۴K' : 'نور روز'
    } · ${input.batchLatencyMs}ms`,
    lastUpdatedAt: input.nowMs,
  };

  // 2. Detector & Vehicle Class Agent
  nextAgents['plate-classifier'] = {
    ...prev.agents['plate-classifier'],
    status: 'active',
    cyclesCount: prev.agents['plate-classifier'].cyclesCount + 1,
    lastSummaryFa: `پلاک: ${input.readableCount} · موتور(فقط عکس): ${input.motorcycleCount} · ناخوانا: ${input.unreadableCount}`,
    lastUpdatedAt: input.nowMs,
  };

  if (input.motorcycleCount > 0) {
    pushHandoff(
      'plate-classifier',
      'archive-drive',
      `ارسال ${input.motorcycleCount} عکس موتورسیکلت بدون پلاک‌خوانی به بایگانی`
    );
  }

  // 3. Occlusion Memory Agent
  nextAgents['occlusion-memory'] = {
    ...prev.agents['occlusion-memory'],
    status: input.occludedActiveCount > 0 ? 'alert' : 'active',
    cyclesCount: prev.agents['occlusion-memory'].cyclesCount + 1,
    lastSummaryFa:
      input.occludedActiveCount > 0
        ? `${input.occludedActiveCount} خودرو در حافظه تکمیل پلاک`
        : 'همه پلاک‌ها واضح و کامل',
    lastUpdatedAt: input.nowMs,
  };

  // 4. Psychology & Voice Behavior Agent
  nextAgents['psychology-voice'] = {
    ...prev.agents['psychology-voice'],
    status: input.behaviorAlertCount > 0 ? 'alert' : 'active',
    cyclesCount: prev.agents['psychology-voice'].cyclesCount + 1,
    lastSummaryFa:
      input.behaviorAlertCount > 0 && input.latestBehaviorPhrase
        ? `هشدار صوتی: ${input.latestBehaviorPhrase}`
        : 'رفتار ترافیکی عادی و پایدار',
    lastUpdatedAt: input.nowMs,
  };

  if (input.behaviorAlertCount > 0) {
    pushHandoff(
      'plate-classifier',
      'psychology-voice',
      `ارجاع الگوی حرکت مشکوک (${input.latestBehaviorPhrase ?? 'تغییر مسیر غیرعادی'}) برای اعلام صوتی`
    );
  }

  // 5. Geo-Patrol Agent
  nextAgents['geo-patrol'] = {
    ...prev.agents['geo-patrol'],
    status: 'active',
    cyclesCount: prev.agents['geo-patrol'].cyclesCount + 1,
    lastSummaryFa: `مسافت امروز: ${input.routeKm.toFixed(2)} کیلومتر · کل ثبت: ${input.totalSightings}`,
    lastUpdatedAt: input.nowMs,
  };

  // 6. Archive & Google Drive Agent
  nextAgents['archive-drive'] = {
    ...prev.agents['archive-drive'],
    status: input.driveConnected ? 'active' : 'standby',
    cyclesCount: prev.agents['archive-drive'].cyclesCount + 1,
    lastSummaryFa: `${input.repeat2xCount} مورد ۲X/۳X · درایو: ${
      input.driveConnected ? 'متصل و آماده بکاپ' : 'نیاز به ورود گوگل'
    }`,
    lastUpdatedAt: input.nowMs,
  };

  const mergedHandoffs = [...newHandoffs, ...prev.handoffs].slice(0, 12);
  return {
    agents: nextAgents,
    handoffs: mergedHandoffs,
    recommendedFps: input.batchLatencyMs > 95 ? 6 : Math.max(10, input.scanFps),
    recommendedNightBoost: input.nightBoost,
  };
}
