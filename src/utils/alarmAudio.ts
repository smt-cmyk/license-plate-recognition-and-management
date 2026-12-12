let sharedCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedCtx) {
    sharedCtx = new AudioCtx();
  }
  if (sharedCtx.state === 'suspended') {
    sharedCtx.resume().catch(() => {});
  }
  return sharedCtx;
}

export function unlockAudio(): void {
  getAudioContext();
}

function playTone(
  ctx: AudioContext,
  freq: number,
  startOffsetSec: number,
  durationSec: number,
  type: OscillatorType = 'sine',
  gainPeak = 0.22
): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, ctx.currentTime + startOffsetSec);

  gain.gain.setValueAtTime(0.001, ctx.currentTime + startOffsetSec);
  gain.gain.exponentialRampToValueAtTime(gainPeak, ctx.currentTime + startOffsetSec + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + startOffsetSec + durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(ctx.currentTime + startOffsetSec);
  osc.stop(ctx.currentTime + startOffsetSec + durationSec + 0.02);
}

export function play2xAlarm(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  playTone(ctx, 880, 0, 0.14, 'triangle', 0.22);
  playTone(ctx, 1175, 0.16, 0.22, 'triangle', 0.24);
}

export function play3xSirenAlarm(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  for (let i = 0; i < 3; i++) {
    const base = i * 0.28;
    playTone(ctx, 660, base, 0.13, 'sawtooth', 0.2);
    playTone(ctx, 990, base + 0.13, 0.14, 'sawtooth', 0.22);
  }
}

export function playShutterBurstTick(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  playTone(ctx, 1500, 0, 0.035, 'square', 0.08);
}

let lastSpokenAt = 0;

/**
 * Voice-only offline warning for suspicious / psychologically abnormal driving patterns.
 * Uses subtle low-latency acoustic pre-cue + browser SpeechSynthesis (fa-IR).
 */
export function speakBehaviorWarningFa(
  phraseFa: string,
  severity: 'medium' | 'high' = 'high'
): void {
  const now = Date.now();
  if (now - lastSpokenAt < 3500) return;
  lastSpokenAt = now;

  const ctx = getAudioContext();
  if (ctx) {
    if (severity === 'high') {
      playTone(ctx, 520, 0, 0.09, 'triangle', 0.14);
      playTone(ctx, 780, 0.1, 0.12, 'triangle', 0.16);
    } else {
      playTone(ctx, 587, 0, 0.1, 'sine', 0.12);
    }
  }

  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    const synth = window.speechSynthesis;
    if (synth.speaking) {
      synth.cancel();
    }
    const utter = new SpeechSynthesisUtterance(phraseFa);
    utter.lang = 'fa-IR';
    utter.rate = 1.02;
    utter.pitch = severity === 'high' ? 1.05 : 1.0;

    const voices = synth.getVoices();
    const faVoice = voices.find((v) => v.lang.toLowerCase().startsWith('fa'));
    if (faVoice) {
      utter.voice = faVoice;
    }
    synth.speak(utter);
  } catch {
    // Acoustic cue already sounded cleanly
  }
}

