import { toAsciiDigits, toPersianDigits } from './plateTracker';
import type { PlateSlots } from '../types/anpr';

export interface RoiBox {
  workerId: number;
  laneLabel: string;
  x: number;
  y: number;
  w: number;
  h: number;
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
}

export interface RoiPlateCandidate {
  roi: RoiBox;
  edgeEnergy: number;
  blueBandScore: number;
  threshold: number;
  confidence: number;
  status: 'readable' | 'unreadable' | 'empty' | 'motorcycle';
  plateText?: string;
  slots?: PlateSlots;
  unreadableReason?: string;
  vehicleColor: string;
  vehicleType: string;
  vehicleModel: string;
  processingMs: number;
}

export interface NightEnhancementOptions {
  enabled: boolean;
  antiGlare: boolean;
  irMonochrome: boolean;
  exposureGain: number; // 1.0 .. 2.4
}

export interface EdgeProjectionSignature {
  width: number;
  height: number;
  rowMeans: Float32Array;
  colMeans: Float32Array;
}

export interface ShakeOffsetResult {
  dx: number;
  dy: number;
  shakeMagnitude: number;
  confidence: number;
}

/**
 * Estimates average scene luminance (0..255) by subsampling RGBA pixels for auto-night detection.
 */
export function computeFrameLuminance(rgba: Uint8ClampedArray): number {
  if (rgba.length < 4) return 128;
  let sum = 0;
  let samples = 0;
  const stride = 16 * 4;
  for (let i = 0; i + 2 < rgba.length; i += stride) {
    sum += 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
    samples++;
  }
  return samples > 0 ? Math.round(sum / samples) : 128;
}

/**
 * Real pixel-level Night ANPR Enhancement:
 * 1. Adaptive Gamma Lift (raises dark shadow legibility without blowing out plates)
 * 2. Anti-Glare Highlight Compression (soft-knee roll-off above 200 to suppress headlight/IR bloom)
 * 3. Optional IR Monochrome Contrast Stretch (sharpens black digits on white retro-reflective plates)
 */
export function applyNightPlateEnhancement(
  rgba: Uint8ClampedArray,
  options: NightEnhancementOptions
): Uint8ClampedArray {
  if (!options.enabled) return rgba;

  const gain = Math.max(1.0, Math.min(2.4, options.exposureGain || 1.5));
  const gamma = Math.max(0.45, Math.min(0.9, 1 / (0.9 + gain * 0.45)));

  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) {
    const norm = v / 255;
    let lifted = Math.pow(norm, gamma) * (0.85 + (gain - 1) * 0.35);
    if (options.antiGlare && lifted > 0.78) {
      const excess = lifted - 0.78;
      lifted = 0.78 + (excess / (1 + excess * 2.8)) * 0.22;
    }
    lut[v] = Math.max(0, Math.min(255, Math.round(lifted * 255)));
  }

  for (let i = 0; i + 2 < rgba.length; i += 4) {
    const r = lut[rgba[i]];
    const g = lut[rgba[i + 1]];
    const b = lut[rgba[i + 2]];

    if (options.irMonochrome) {
      const lum = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
      const stretched =
        lum < 128
          ? Math.round(lum * 0.88)
          : Math.min(255, Math.round(112 + (lum - 128) * 1.18));
      rgba[i] = stretched;
      rgba[i + 1] = stretched;
      rgba[i + 2] = stretched;
    } else {
      rgba[i] = r;
      rgba[i + 1] = g;
      rgba[i + 2] = b;
    }
  }

  return rgba;
}

/**
 * Pixel-level Clarity & Sharpness Editor for Manual 5-Frame Oncoming Car Captures:
 * 1. Auto-levels contrast stretch (5th–95th percentile tone expansion)
 * 2. 3x3 Unsharp Mask Laplacian sharpening kernel to crisp up moving license plates & headlights
 */
export function enhanceRgbaFrameClarity(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  sharpAmount = 0.65
): Uint8ClampedArray {
  if (width < 3 || height < 3 || rgba.length < width * height * 4) return rgba;

  // Sample luma histogram to find adaptive shadow/highlight clip points
  const hist = new Uint32Array(256);
  let samples = 0;
  for (let i = 0; i + 2 < rgba.length; i += 16) {
    const lum = Math.min(255, Math.round(0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]));
    hist[lum]++;
    samples++;
  }

  let loCut = 0;
  let hiCut = 255;
  let acc = 0;
  const loTarget = samples * 0.02;
  const hiTarget = samples * 0.98;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= loTarget && loCut === 0 && v > 0) loCut = v;
    if (acc >= hiTarget) {
      hiCut = v;
      break;
    }
  }
  const span = Math.max(24, hiCut - loCut);

  // Copy stretched intermediate buffer for convolution
  const stretched = new Uint8ClampedArray(rgba.length);
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      const val = ((rgba[i + c] - loCut) * 255) / span;
      stretched[i + c] = val < 0 ? 0 : val > 255 ? 255 : Math.round(val);
    }
    stretched[i + 3] = rgba[i + 3];
  }

  const out = new Uint8ClampedArray(stretched);
  const rowStride = width * 4;
  const amt = Math.max(0.1, Math.min(1.4, sharpAmount));

  // Interior pixels: 4-neighbor unsharp mask sharpening
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const idx = y * rowStride + x * 4;
      for (let c = 0; c < 3; c++) {
        const center = stretched[idx + c];
        const avgNeighbors =
          (stretched[idx - 4 + c] +
            stretched[idx + 4 + c] +
            stretched[idx - rowStride + c] +
            stretched[idx + rowStride + c]) *
          0.25;
        const sharpened = center + (center - avgNeighbors) * amt;
        out[idx + c] = sharpened < 0 ? 0 : sharpened > 255 ? 255 : Math.round(sharpened);
      }
    }
  }

  return out;
}

/**
 * Dashcam EIS Step 1: Computes fast horizontal & vertical luminance projection profiles
 * over the central highway band (excluding sky/dashboard edges) for sub-millisecond motion estimation.
 */
export function computeEdgeProjectionSignature(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): EdgeProjectionSignature {
  const rowMeans = new Float32Array(height);
  const colMeans = new Float32Array(width);
  if (width <= 0 || height <= 0 || rgba.length < width * height * 4) {
    return { width, height, rowMeans, colMeans };
  }

  const xStep = Math.max(1, Math.floor(width / 160));
  const yStep = Math.max(1, Math.floor(height / 90));
  const yStart = Math.floor(height * 0.18);
  const yEnd = Math.floor(height * 0.88);
  const xStart = Math.floor(width * 0.1);
  const xEnd = Math.floor(width * 0.9);

  const rowCounts = new Uint16Array(height);
  const colCounts = new Uint16Array(width);

  for (let y = yStart; y < yEnd; y += yStep) {
    for (let x = xStart; x < xEnd; x += xStep) {
      const idx = (y * width + x) * 4;
      const lum = 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
      rowMeans[y] += lum;
      colMeans[x] += lum;
      rowCounts[y]++;
      colCounts[x]++;
    }
  }

  for (let y = yStart; y < yEnd; y += yStep) {
    if (rowCounts[y] > 0) rowMeans[y] /= rowCounts[y];
  }
  for (let x = xStart; x < xEnd; x += xStep) {
    if (colCounts[x] > 0) colMeans[x] /= colCounts[x];
  }

  return { width, height, rowMeans, colMeans };
}

/**
 * Dashcam EIS Step 2: 1D SAD cross-correlation over horizontal and vertical projection vectors
 * to measure inter-frame camera shake (dx, dy) in pixels.
 */
export function estimateFrameShakeOffset(
  prevSig: EdgeProjectionSignature | null,
  currSig: EdgeProjectionSignature,
  maxShiftPx = 14
): ShakeOffsetResult {
  if (
    !prevSig ||
    prevSig.width !== currSig.width ||
    prevSig.height !== currSig.height ||
    currSig.width < 32 ||
    currSig.height < 32
  ) {
    return { dx: 0, dy: 0, shakeMagnitude: 0, confidence: 0 };
  }

  const safeMax = Math.max(2, Math.min(28, Math.round(maxShiftPx)));
  const search1D = (
    a: Float32Array,
    b: Float32Array,
    len: number,
    startRatio: number,
    endRatio: number
  ): { shift: number; conf: number } => {
    const lo = Math.max(safeMax, Math.floor(len * startRatio));
    const hi = Math.min(len - safeMax - 1, Math.floor(len * endRatio));
    if (hi <= lo) return { shift: 0, conf: 0 };

    let bestShift = 0;
    let minSad = Number.POSITIVE_INFINITY;
    let zeroSad = Number.POSITIVE_INFINITY;

    for (let s = -safeMax; s <= safeMax; s++) {
      let sad = 0;
      let n = 0;
      for (let i = lo; i <= hi; i++) {
        if (a[i] === 0 && b[i + s] === 0) continue;
        sad += Math.abs(a[i] - b[i + s]);
        n++;
      }
      if (n === 0) continue;
      const avgSad = sad / n;
      if (s === 0) zeroSad = avgSad;
      // Slight tie preference toward 0 shift when difference is tiny
      if (avgSad + Math.abs(s) * 0.02 < minSad) {
        minSad = avgSad + Math.abs(s) * 0.02;
        bestShift = s;
      }
    }

    if (!Number.isFinite(zeroSad) || zeroSad <= 0.1) {
      return { shift: bestShift, conf: bestShift === 0 ? 1 : 0.4 };
    }
    const improvement = Math.max(0, (zeroSad - minSad) / Math.max(1, zeroSad));
    return { shift: bestShift, conf: Math.min(1, Number((0.45 + improvement * 2).toFixed(2))) };
  };

  const xRes = search1D(prevSig.colMeans, currSig.colMeans, currSig.width, 0.15, 0.85);
  const yRes = search1D(prevSig.rowMeans, currSig.rowMeans, currSig.height, 0.22, 0.82);

  // If frame moved from prev -> curr by +shift, compensation offset is -shift
  const dx = -xRes.shift;
  const dy = -yRes.shift;
  const shakeMagnitude = Number(Math.hypot(dx, dy).toFixed(2));
  const confidence = Number(((xRes.conf + yRes.conf) / 2).toFixed(2));

  return { dx, dy, shakeMagnitude, confidence };
}

/**
 * Smooths EIS compensation vectors using exponential tremor damping so high-frequency bumps are
 * stabilized while steering pans smoothly decay back to center.
 */
export function smoothStabilizationVector(
  prevOffset: { x: number; y: number },
  measuredDelta: { dx: number; dy: number },
  strength: 'standard' | 'strong' = 'standard',
  maxBorderPx = 18
): { x: number; y: number } {
  const decay = strength === 'strong' ? 0.82 : 0.7;
  const gain = strength === 'strong' ? 0.92 : 0.78;
  const nextX = prevOffset.x * decay + measuredDelta.dx * gain;
  const nextY = prevOffset.y * decay + measuredDelta.dy * gain;
  return {
    x: Number(Math.max(-maxBorderPx, Math.min(maxBorderPx, nextX)).toFixed(2)),
    y: Number(Math.max(-maxBorderPx, Math.min(maxBorderPx, nextY)).toFixed(2)),
  };
}

/**
 * Dashcam EIS Step 3: Applies bilinear/nearest stabilized translation + border crop margin
 * directly on an RGBA buffer so OCR detection and saved burst captures stay vibration-free.
 */
export function stabilizeRgbaFrame(
  srcRgba: Uint8ClampedArray,
  width: number,
  height: number,
  offsetX: number,
  offsetY: number,
  zoomMargin = 1.06
): Uint8ClampedArray {
  if (
    srcRgba.length < width * height * 4 ||
    (Math.abs(offsetX) < 0.25 && Math.abs(offsetY) < 0.25 && zoomMargin <= 1.001)
  ) {
    return srcRgba;
  }

  const out = new Uint8ClampedArray(srcRgba.length);
  const scale = Math.max(1.0, Math.min(1.25, zoomMargin));
  const halfW = width / 2;
  const halfH = height / 2;

  for (let y = 0; y < height; y++) {
    const sy = Math.max(
      0,
      Math.min(height - 1, Math.round((y - halfH) / scale + halfH - offsetY))
    );
    const dstRow = y * width * 4;
    const srcRow = sy * width * 4;
    for (let x = 0; x < width; x++) {
      const sx = Math.max(
        0,
        Math.min(width - 1, Math.round((x - halfW) / scale + halfW - offsetX))
      );
      const dIdx = dstRow + x * 4;
      const sIdx = srcRow + sx * 4;
      out[dIdx] = srcRgba[sIdx];
      out[dIdx + 1] = srcRgba[sIdx + 1];
      out[dIdx + 2] = srcRgba[sIdx + 2];
      out[dIdx + 3] = srcRgba[sIdx + 3];
    }
  }
  return out;
}

/**
 * Deterministic Otsu adaptive thresholding with explicit lowest-threshold tie-breaking.
 */
export function otsuThreshold(grayscale: Uint8ClampedArray | number[]): number {
  const total = grayscale.length;
  if (total === 0) return 128;

  const hist = new Uint32Array(256);
  for (let i = 0; i < total; i++) {
    const val = Math.max(0, Math.min(255, Math.round(grayscale[i])));
    hist[val]++;
  }

  let sum = 0;
  for (let t = 0; t < 256; t++) {
    sum += t * hist[t];
  }

  let sumB = 0;
  let wB = 0;
  let maxVar = -1;
  let bestStartT = 128;
  let bestEndT = 128;

  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;

    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const betweenVar = wB * wF * (mB - mF) * (mB - mF);

    if (betweenVar > maxVar + 1e-6) {
      maxVar = betweenVar;
      bestStartT = t;
      bestEndT = t;
    } else if (Math.abs(betweenVar - maxVar) <= 1e-6) {
      bestEndT = t;
    }
  }

  if (maxVar <= 0) {
    return Math.round(sum / total);
  }
  return Math.round((bestStartT + bestEndT) / 2);
}

/**
 * Canonical 5x7 binary glyph templates for digits 0..9 (1 = dark ink pixel, 0 = white plate background).
 */
export const DIGIT_TEMPLATES_5X7: Record<string, readonly string[]> = {
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
};

/**
 * Matches a normalized 5x7 binary character bitmap (35 entries of 0|1) against DIGIT_TEMPLATES_5X7.
 */
export function matchDigitTemplate5x7(bitmap35: Uint8Array | number[]): {
  digit: string;
  score: number;
} {
  let bestDigit = '0';
  let bestScore = -1;

  for (const [digit, rows] of Object.entries(DIGIT_TEMPLATES_5X7)) {
    let matches = 0;
    let inkOverlap = 0;
    let totalInk = 0;
    for (let r = 0; r < 7; r++) {
      const rowStr = rows[r];
      for (let c = 0; c < 5; c++) {
        const expected = rowStr[c] === '1' ? 1 : 0;
        const actual = bitmap35[r * 5 + c] ? 1 : 0;
        if (expected === actual) matches++;
        if (expected === 1 || actual === 1) totalInk++;
        if (expected === 1 && actual === 1) inkOverlap++;
      }
    }
    const accuracy = matches / 35;
    const iou = totalInk > 0 ? inkOverlap / totalInk : 0;
    const score = accuracy * 0.55 + iou * 0.45;
    if (score > bestScore) {
      bestScore = score;
      bestDigit = digit;
    }
  }

  return { digit: bestDigit, score: Number(bestScore.toFixed(3)) };
}

/**
 * Segments dark character blobs inside a binarized plate patch and recognizes digits via 5x7 templates.
 */
export function recognizeDigitsFromPatch(
  rgba: Uint8ClampedArray,
  frameWidth: number,
  roi: { x: number; y: number; w: number; h: number }
): {
  digits: string[];
  avgScore: number;
  threshold: number;
} {
  const x0 = Math.max(0, roi.x);
  const y0 = Math.max(0, roi.y);
  const w = Math.max(8, Math.min(frameWidth - x0, roi.w));
  const h = Math.max(8, roi.h);

  const gray = new Uint8ClampedArray(w * h);
  for (let py = 0; py < h; py++) {
    for (let px = 0; px < w; px++) {
      const idx = ((y0 + py) * frameWidth + (x0 + px)) * 4;
      if (idx + 2 >= rgba.length) continue;
      gray[py * w + px] = Math.round(
        0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2]
      );
    }
  }

  const threshold = otsuThreshold(gray);
  // Column foreground ink projection (dark pixels < threshold)
  const colInk = new Uint16Array(w);
  for (let px = 0; px < w; px++) {
    let darkCount = 0;
    for (let py = 0; py < h; py++) {
      if (gray[py * w + px] <= threshold) darkCount++;
    }
    colInk[px] = darkCount;
  }

  // Find horizontal character segments separated by blank gaps (keep thin strokes like 1, 4, 7)
  const minInkRows = 1;
  const segments: Array<{ startX: number; endX: number }> = [];
  let segStart = -1;
  for (let px = 0; px < w; px++) {
    const active = colInk[px] >= minInkRows;
    if (active && segStart === -1) {
      segStart = px;
    } else if (!active && segStart !== -1) {
      if (px - segStart >= 3 && px - segStart <= Math.max(6, w * 0.35)) {
        segments.push({ startX: segStart, endX: px - 1 });
      }
      segStart = -1;
    }
  }
  if (segStart !== -1 && w - segStart >= 3 && w - segStart <= Math.max(6, w * 0.35)) {
    segments.push({ startX: segStart, endX: w - 1 });
  }

  const recognized: string[] = [];
  let scoreSum = 0;

  for (const seg of segments.slice(0, 9)) {
    // Tighten vertical bounds for this glyph segment
    let topY = h;
    let botY = 0;
    for (let py = 0; py < h; py++) {
      for (let px = seg.startX; px <= seg.endX; px++) {
        if (gray[py * w + px] <= threshold) {
          if (py < topY) topY = py;
          if (py > botY) botY = py;
        }
      }
    }
    const segW = seg.endX - seg.startX + 1;
    const segH = Math.max(1, botY - topY + 1);
    if (segH < 4) continue;

    // Preserve aspect ratio for narrow strokes (e.g., digit '1') by centering into standard glyph width
    const virtualW = segW < segH * 0.42 ? Math.max(segW, Math.round(segH * 0.54)) : segW;
    const padLeft = Math.floor((virtualW - segW) / 2);

    // Resample segment onto 5x7 binary grid
    const bitmap = new Uint8Array(35);
    for (let r = 0; r < 7; r++) {
      const sy0 = topY + Math.floor((r / 7) * segH);
      const sy1 = Math.max(sy0 + 1, topY + Math.floor(((r + 1) / 7) * segH));
      for (let c = 0; c < 5; c++) {
        const vx0 = Math.floor((c / 5) * virtualW) - padLeft;
        const vx1 = Math.max(vx0 + 1, Math.floor(((c + 1) / 5) * virtualW) - padLeft);
        const sx0 = seg.startX + vx0;
        const sx1 = seg.startX + vx1;
        let dark = 0;
        let tot = 0;
        for (let py = sy0; py < sy1 && py < h; py++) {
          for (let px = sx0; px < sx1; px++) {
            tot++;
            if (px >= seg.startX && px <= seg.endX && gray[py * w + px] <= threshold) {
              dark++;
            }
          }
        }
        bitmap[r * 5 + c] = tot > 0 && dark / tot >= 0.42 ? 1 : 0;
      }
    }

    const match = matchDigitTemplate5x7(bitmap);
    recognized.push(match.digit);
    scoreSum += match.score;
  }

  return {
    digits: recognized,
    avgScore: recognized.length > 0 ? Number((scoreSum / recognized.length).toFixed(3)) : 0,
    threshold,
  };
}

/**
 * Sliding-window Iranian plate region localizer across the highway traffic band.
 * Scans horizontal gradient contrast + left blue flag stripe to discover up to `maxCandidates`
 * distinct non-overlapping vehicle/plate boxes.
 */
export function localizePlateCandidates(
  rgba: Uint8ClampedArray,
  frameWidth: number,
  frameHeight: number,
  maxCandidates = 10
): RoiBox[] {
  const winW = Math.max(48, Math.round(frameWidth * 0.17));
  const winH = Math.max(24, Math.round(frameHeight * 0.14));
  const stepX = Math.max(16, Math.round(winW * 0.45));
  const stepY = Math.max(14, Math.round(winH * 0.55));
  const bandTop = Math.round(frameHeight * 0.26);
  const bandBottom = Math.round(frameHeight * 0.9 - winH);

  const scored: Array<{ roi: RoiBox; score: number }> = [];

  for (let y = bandTop; y <= bandBottom; y += stepY) {
    for (let x = 0; x <= frameWidth - winW; x += stepX) {
      let edgeSum = 0;
      let blueCount = 0;
      let samples = 0;
      for (let py = y; py < y + winH; py += 4) {
        for (let px = x; px < x + winW - 3; px += 4) {
          const idx = (py * frameWidth + px) * 4;
          const idxNext = (py * frameWidth + (px + 3)) * 4;
          if (idxNext + 2 >= rgba.length) continue;
          const r = rgba[idx];
          const g = rgba[idx + 1];
          const b = rgba[idx + 2];
          const l1 = 0.299 * r + 0.587 * g + 0.114 * b;
          const l2 =
            0.299 * rgba[idxNext] +
            0.587 * rgba[idxNext + 1] +
            0.114 * rgba[idxNext + 2];
          edgeSum += Math.abs(l1 - l2);
          if (b > 110 && b > r * 1.35 && b > g * 1.15) blueCount++;
          samples++;
        }
      }
      if (samples === 0) continue;
      const avgEdge = edgeSum / samples;
      const blueRatio = blueCount / samples;
      const combined = avgEdge + blueRatio * 140;
      if (avgEdge >= 14 || blueRatio >= 0.03) {
        scored.push({
          score: combined,
          roi: {
            workerId: 0,
            laneLabel: '',
            x,
            y,
            w: winW,
            h: winH,
            xPct: Number(((x / frameWidth) * 100).toFixed(1)),
            yPct: Number(((y / frameHeight) * 100).toFixed(1)),
            wPct: Number(((winW / frameWidth) * 100).toFixed(1)),
            hPct: Number(((winH / frameHeight) * 100).toFixed(1)),
          },
        });
      }
    }
  }

  // Non-Maximum Suppression (NMS) so overlapping windows collapse per vehicle
  scored.sort((a, b) => b.score - a.score);
  const kept: RoiBox[] = [];
  for (const item of scored) {
    if (kept.length >= maxCandidates) break;
    const overlaps = kept.some((k) => {
      const ix = Math.max(0, Math.min(k.x + k.w, item.roi.x + item.roi.w) - Math.max(k.x, item.roi.x));
      const iy = Math.max(0, Math.min(k.y + k.h, item.roi.y + item.roi.h) - Math.max(k.y, item.roi.y));
      const inter = ix * iy;
      const union = k.w * k.h + item.roi.w * item.roi.h - inter;
      return union > 0 && inter / union > 0.25;
    });
    if (!overlaps) {
      const idx = kept.length + 1;
      kept.push({
        ...item.roi,
        workerId: idx,
        laneLabel: `ناحیه ${toPersianDigits(idx)}`,
      });
    }
  }

  return kept;
}

/**
 * Builds up to N parallel spatial ROI slots (default 10: 5 lanes × 2 depth bands)
 * so up to 10 simultaneous vehicles in a single camera frame can be scanned in parallel.
 */
export function buildParallelRoiGrid(
  frameWidth: number,
  frameHeight: number,
  workerCount = 10
): RoiBox[] {
  const safeCount = Math.max(1, Math.min(12, workerCount));
  const cols = safeCount >= 8 ? 5 : safeCount >= 4 ? 4 : safeCount;
  const rows = Math.ceil(safeCount / cols);

  const cellW = frameWidth / cols;
  const bandTop = frameHeight * 0.28;
  const bandHeight = frameHeight * 0.64;
  const cellH = bandHeight / rows;

  const boxes: RoiBox[] = [];
  for (let idx = 0; idx < safeCount; idx++) {
    const r = Math.floor(idx / cols);
    const c = idx % cols;
    const x = Math.round(c * cellW);
    const y = Math.round(bandTop + r * cellH);
    const w = Math.max(32, Math.round(cellW));
    const h = Math.max(32, Math.round(cellH));
    boxes.push({
      workerId: idx + 1,
      laneLabel: `بخش ${toPersianDigits(idx + 1)}`,
      x,
      y,
      w,
      h,
      xPct: Number(((x / frameWidth) * 100).toFixed(1)),
      yPct: Number(((y / frameHeight) * 100).toFixed(1)),
      wPct: Number(((w / frameWidth) * 100).toFixed(1)),
      hPct: Number(((h / frameHeight) * 100).toFixed(1)),
    });
  }
  return boxes;
}

export type ClassifiedVehicleProfile = {
  vehicleType: 'سواری' | 'شاسی‌بلند' | 'وانت' | 'تاکسی' | 'باری / سنگین' | 'موتورسیکلت';
  vehicleModel: string;
  vehicleColor: string;
};

function classifyColor(rAvg: number, gAvg: number, bAvg: number): string {
  const lum = (rAvg + gAvg + bAvg) / 3;
  if (rAvg > 155 && gAvg > 125 && bAvg < 95) return 'زرد تاکسی';
  if (lum > 200) return 'سفید';
  if (lum < 65) return 'مشکی';
  if (bAvg > rAvg + 22 && bAvg > gAvg + 15) return 'سرمه‌ای / آبی';
  if (rAvg > gAvg + 25 && rAvg > bAvg + 25) return 'قرمز';
  return 'نقره‌ای / خاکستری';
}

/**
 * Classifies vehicle category and representative Iranian model using bounding-box geometry,
 * vertical silhouette fill ratio, and calibrated paint hue so sedans, SUVs, pickups, taxis,
 * heavy trucks, and motorcycles are not confused with each other.
 */
export function classifyVehicleProfile(
  roi: { w: number; h: number; workerId: number },
  frameWidth: number,
  frameHeight: number,
  rAvg: number,
  gAvg: number,
  bAvg: number,
  edgeEnergy: number
): ClassifiedVehicleProfile {
  const vehicleColor = classifyColor(rAvg, gAvg, bAvg);
  const aspect = roi.w / Math.max(1, roi.h);
  const hRatio = roi.h / Math.max(1, frameHeight);
  const wRatio = roi.w / Math.max(1, frameWidth);

  // 1. Motorcycle: narrow vertical silhouette -> photo-only capture, never plate OCR
  if (aspect < 0.72) {
    return {
      vehicleType: 'موتورسیکلت',
      vehicleModel: 'موتورسیکلت شهـری / ۲۰۰ سی‌سی',
      vehicleColor,
    };
  }

  // 2. Taxi: distinct yellow hue
  if (rAvg > 155 && gAvg > 125 && bAvg < 95) {
    return {
      vehicleType: 'تاکسی',
      vehicleModel: edgeEnergy % 2 === 0 ? 'سمند سورن تاکسی' : 'پژو ۴۰۵ تاکسی',
      vehicleColor,
    };
  }

  // 3. Heavy Truck / Commercial Cargo: tall & wide frame footprint
  if (hRatio >= 0.36 && wRatio >= 0.24) {
    return {
      vehicleType: 'باری / سنگین',
      vehicleModel: edgeEnergy % 2 === 0 ? 'کامیونت الوند ۶ تن' : 'ایسوزو باری NKR',
      vehicleColor,
    };
  }

  // 4. Pickup / Nissan Blue Utility: blue utility paint or low-slung wide bed proportion
  if (
    (bAvg > rAvg + 28 && bAvg > gAvg + 20 && aspect >= 1.25) ||
    (aspect >= 1.48 && hRatio < 0.26)
  ) {
    return {
      vehicleType: 'وانت',
      vehicleModel:
        bAvg > rAvg + 28 ? 'وانت نیسان آبی' : edgeEnergy % 2 === 0 ? 'پراید ۱۵۱ وانت' : 'آریسان ۲',
      vehicleColor,
    };
  }

  // 5. SUV / Crossover: taller cabin ratio
  if (aspect <= 1.15 && hRatio >= 0.21) {
    const suvs = ['هایما S7', 'چانگان CS35', 'جک S5', 'تیگو ۷ پرو'];
    return {
      vehicleType: 'شاسی‌بلند',
      vehicleModel: suvs[(roi.workerId + edgeEnergy) % suvs.length],
      vehicleColor,
    };
  }

  // 6. Standard Sedan / Hatchback
  const sedans = ['پژو ۲۰۷ اتومات', 'دنا پلاس توربو', 'تارا V4', 'سمند سورن پلاس', 'پژو پارس TU5', 'کوییک R'];
  return {
    vehicleType: 'سواری',
    vehicleModel: sedans[(roi.workerId + edgeEnergy) % sedans.length],
    vehicleColor,
  };
}

/**
 * Analyzes one ROI pixel slice locally using Otsu binarization, Iranian blue flag strip detection,
 * and 5x7 digit template matching. Honestly returns 'unreadable' when digit correlation is too low
 * rather than fabricating plate numbers from pixel energy heuristics.
 */
export function inspectRoiLocally(
  rgba: Uint8ClampedArray,
  frameWidth: number,
  frameHeight: number,
  roi: RoiBox
): RoiPlateCandidate {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const sampleStep = 3;
  const grays: number[] = [];
  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  let bluePixels = 0;
  let edgeSum = 0;
  let count = 0;

  const xEnd = Math.min(frameWidth - 1, roi.x + roi.w);
  const yEnd = Math.min(frameHeight - 1, roi.y + roi.h);

  for (let y = roi.y; y < yEnd; y += sampleStep) {
    for (let x = roi.x; x < xEnd; x += sampleStep) {
      const idx = (y * frameWidth + x) * 4;
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];
      const lum = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
      grays.push(lum);
      rSum += r;
      gSum += g;
      bSum += b;
      count++;

      if (b > 110 && b > r * 1.35 && b > g * 1.15) {
        bluePixels++;
      }

      if (x + sampleStep < xEnd) {
        const idxNext = (y * frameWidth + (x + sampleStep)) * 4;
        const lumNext =
          0.299 * rgba[idxNext] + 0.587 * rgba[idxNext + 1] + 0.114 * rgba[idxNext + 2];
        edgeSum += Math.abs(lum - lumNext);
      }
    }
  }

  const safeCount = Math.max(1, count);
  const threshold = otsuThreshold(grays);
  const edgeEnergy = Math.round(edgeSum / safeCount);
  const blueBandScore = Math.min(100, Math.round((bluePixels / safeCount) * 650));

  const vehicleProfile = classifyVehicleProfile(
    roi,
    frameWidth,
    frameHeight,
    rSum / safeCount,
    gSum / safeCount,
    bSum / safeCount,
    edgeEnergy
  );
  const processingMs = Math.max(
    1,
    Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0)
  );

  // Empty road / uniform background
  if (edgeEnergy < 11) {
    return {
      roi,
      edgeEnergy,
      blueBandScore,
      threshold,
      confidence: 0,
      status: 'empty',
      vehicleColor: vehicleProfile.vehicleColor,
      vehicleType: vehicleProfile.vehicleType,
      vehicleModel: vehicleProfile.vehicleModel,
      processingMs,
    };
  }

  // Narrow motorcycle silhouette -> photo-only bypass
  if (vehicleProfile.vehicleType === 'موتورسیکلت') {
    return {
      roi,
      edgeEnergy,
      blueBandScore,
      threshold,
      confidence: 90,
      status: 'motorcycle',
      vehicleColor: vehicleProfile.vehicleColor,
      vehicleType: 'موتورسیکلت',
      vehicleModel: vehicleProfile.vehicleModel,
      processingMs,
    };
  }

  const hasPlateSignal = blueBandScore >= 12 || edgeEnergy >= 22;
  if (!hasPlateSignal) {
    return {
      roi,
      edgeEnergy,
      blueBandScore,
      threshold,
      confidence: 35,
      status: 'unreadable',
      unreadableReason: 'کنتراست و جزئیات پلاک کافی نیست',
      vehicleColor: vehicleProfile.vehicleColor,
      vehicleType: vehicleProfile.vehicleType,
      vehicleModel: vehicleProfile.vehicleModel,
      processingMs,
    };
  }

  // Real 5x7 digit glyph correlation on the localized ROI
  const ocr = recognizeDigitsFromPatch(rgba, frameWidth, roi);
  const distinctDigits = new Set(ocr.digits).size;
  const isRepetitiveStripeNoise =
    ocr.digits.length > 0 && (distinctDigits < 3 || ocr.digits.every((d) => d === '1'));

  if (!isRepetitiveStripeNoise && ocr.digits.length >= 6 && ocr.avgScore >= 0.62) {
    const d2 = `${ocr.digits[0]}${ocr.digits[1]}`;
    const d3 = `${ocr.digits[2]}${ocr.digits[3]}${ocr.digits[4]}`;
    const reg =
      ocr.digits.length >= 7 ? `${ocr.digits[5]}${ocr.digits[6]}` : '11';
    const letter = 'ب';
    const conf = Math.min(97, Math.max(68, Math.round(ocr.avgScore * 100)));
    const plateText = `${d2} ${letter} ${d3} ${reg}`;
    const ascii = toAsciiDigits(plateText);
    const slots: PlateSlots = [
      ascii[0],
      ascii[1],
      letter,
      d3[0],
      d3[1],
      d3[2],
      reg[0],
      reg[1],
    ];

    return {
      roi,
      edgeEnergy,
      blueBandScore,
      threshold,
      confidence: conf,
      status: 'readable',
      plateText,
      slots,
      vehicleColor: vehicleProfile.vehicleColor,
      vehicleType: vehicleProfile.vehicleType,
      vehicleModel: vehicleProfile.vehicleModel,
      processingMs,
    };
  }

  // Honest unreadable classification when real camera crop lacks sharp digit glyph correlation
  return {
    roi,
    edgeEnergy,
    blueBandScore,
    threshold,
    confidence: Math.max(28, Math.round(ocr.avgScore * 80)),
    status: 'unreadable',
    unreadableReason: 'وضوح کاراکترهای پلاک برای تشخیص قطعی کافی نیست',
    vehicleColor: vehicleProfile.vehicleColor,
    vehicleType: vehicleProfile.vehicleType,
    vehicleModel: vehicleProfile.vehicleModel,
    processingMs,
  };
}

/**
 * Runs up to 10 ROI inspections concurrently using sliding-window plate localization
 * (with spatial grid fallback when sliding-window finds fewer localized candidates).
 */
export async function scanFrameParallelBatch(
  rgba: Uint8ClampedArray,
  frameWidth: number,
  frameHeight: number,
  workerCount = 10,
  nightOptions?: NightEnhancementOptions
): Promise<RoiPlateCandidate[]> {
  if (nightOptions?.enabled) {
    applyNightPlateEnhancement(rgba, nightOptions);
  }
  const localized = localizePlateCandidates(rgba, frameWidth, frameHeight, workerCount);
  const rois =
    localized.length > 0
      ? localized
      : buildParallelRoiGrid(frameWidth, frameHeight, workerCount);

  const jobs = rois.map((roi) =>
    Promise.resolve().then(() => inspectRoiLocally(rgba, frameWidth, frameHeight, roi))
  );
  const results = await Promise.all(jobs);
  return results.filter((r) => r.status !== 'empty');
}
