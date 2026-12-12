import {
  computeEdgeProjectionSignature,
  computeFrameLuminance,
  estimateFrameShakeOffset,
  scanFrameParallelBatch,
  stabilizeRgbaFrame,
  type EdgeProjectionSignature,
  type NightEnhancementOptions,
} from '../utils/localOcrEngine';

export interface AnprWorkerRequest {
  id: number;
  rgbaBuffer: ArrayBuffer;
  width: number;
  height: number;
  workerCount: number;
  nightOptions: NightEnhancementOptions;
  stabilizationEnabled: boolean;
  stabilizationStrength: 'standard' | 'strong';
}

export interface AnprWorkerResponse {
  id: number;
  avgLuma: number;
  shakeDx: number;
  shakeDy: number;
  shakeMagnitude: number;
  candidates: Awaited<ReturnType<typeof scanFrameParallelBatch>>;
}

let prevSignature: EdgeProjectionSignature | null = null;

self.onmessage = async (event: MessageEvent<AnprWorkerRequest>) => {
  const {
    id,
    rgbaBuffer,
    width,
    height,
    workerCount,
    nightOptions,
    stabilizationEnabled,
    stabilizationStrength,
  } = event.data;

  let rgba: Uint8ClampedArray = new Uint8ClampedArray(rgbaBuffer);
  const avgLuma = computeFrameLuminance(rgba);

  let shakeDx = 0;
  let shakeDy = 0;
  let shakeMagnitude = 0;

  const currSignature = computeEdgeProjectionSignature(rgba, width, height);
  if (stabilizationEnabled) {
    const maxShift = stabilizationStrength === 'strong' ? 18 : 12;
    const shake = estimateFrameShakeOffset(prevSignature, currSignature, maxShift);
    shakeDx = shake.dx;
    shakeDy = shake.dy;
    shakeMagnitude = shake.shakeMagnitude;
    if (shakeMagnitude >= 1.2) {
      rgba = stabilizeRgbaFrame(
        rgba,
        width,
        height,
        shakeDx,
        shakeDy,
        stabilizationStrength === 'strong' ? 1.09 : 1.05
      );
    }
  }
  prevSignature = currSignature;

  const candidates = await scanFrameParallelBatch(
    rgba,
    width,
    height,
    workerCount,
    nightOptions
  );

  const response: AnprWorkerResponse = {
    id,
    avgLuma,
    shakeDx,
    shakeDy,
    shakeMagnitude,
    candidates,
  };
  self.postMessage(response);
};
