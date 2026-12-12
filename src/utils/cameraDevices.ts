import type { MonitorSettings } from '../types/anpr';

export interface VideoInputSummary {
  deviceId: string;
  label: string;
  kind: 'external' | 'phone-rear' | 'phone-front';
}

const EXTERNAL_CAMERA_KEYWORDS =
  /(usb|uvc|external|webcam|capture|hdmi|starvis|sony|elp|dashcam|logitech|brio|c920|avermedia|obsbot|insta360|خارجی)/i;
const FRONT_CAMERA_KEYWORDS = /(front|user|facetime|selfie|جلو)/i;

/**
 * Classifies a physical video input label into External High-Res Camera vs Phone Rear/Front Lens.
 */
export function classifyVideoInputDevice(label: string): VideoInputSummary['kind'] {
  const clean = label.trim();
  if (EXTERNAL_CAMERA_KEYWORDS.test(clean)) return 'external';
  if (FRONT_CAMERA_KEYWORDS.test(clean)) return 'phone-front';
  return 'phone-rear';
}

/**
 * Selects the optimal video input device based on:
 * - 'phone-lens-only': strictly prefers only the phone's optical lens (ignores external USB cams)
 * - 'external-night' / 'auto': uses external high-res night camera when nightBoost is on (or if connected),
 *   falling back cleanly to the phone's main rear optical lens.
 */
export function selectPreferredCameraDevice(
  devices: ReadonlyArray<VideoInputSummary>,
  settings: Pick<
    MonitorSettings,
    'cameraDeviceMode' | 'selectedDeviceId' | 'facingMode' | 'nightBoost'
  >
): VideoInputSummary | null {
  if (devices.length === 0) return null;

  if (settings.cameraDeviceMode === 'phone-lens-only') {
    const phoneCams = devices.filter((d) => d.kind !== 'external');
    const targetKind = settings.facingMode === 'user' ? 'phone-front' : 'phone-rear';
    return (
      phoneCams.find((d) => d.kind === targetKind) ??
      phoneCams[0] ??
      devices[0]
    );
  }

  if (settings.selectedDeviceId) {
    const manual = devices.find((d) => d.deviceId === settings.selectedDeviceId);
    if (manual) return manual;
  }

  if (settings.cameraDeviceMode === 'external-night' || settings.nightBoost) {
    const ext = devices.find((d) => d.kind === 'external');
    if (ext) return ext;
  }

  const targetKind = settings.facingMode === 'user' ? 'phone-front' : 'phone-rear';
  return devices.find((d) => d.kind === targetKind) ?? devices[0];
}

/**
 * Builds high-resolution getUserMedia video constraints tailored for night external cameras
 * (4K/2K preference) or pure phone optical lens capture with optional stabilization hint.
 */
export function buildHighResCameraConstraints(
  settings: Pick<
    MonitorSettings,
    | 'resolution'
    | 'nightResolution'
    | 'nightBoost'
    | 'facingMode'
    | 'cameraDeviceMode'
    | 'stabilizationEnabled'
  >,
  preferredDeviceId?: string
): MediaTrackConstraints {
  const activeRes =
    settings.nightBoost && settings.cameraDeviceMode !== 'phone-lens-only'
      ? settings.nightResolution
      : settings.resolution;
  const [wStr, hStr] = activeRes.split('x');
  const idealW = Number(wStr) || 3840;
  const idealH = Number(hStr) || 2160;

  const constraints: MediaTrackConstraints = {
    width: { ideal: idealW, min: 1280 },
    height: { ideal: idealH, min: 720 },
    frameRate: { ideal: 30, min: 15 },
  };

  if (preferredDeviceId) {
    constraints.deviceId = { exact: preferredDeviceId };
  } else {
    constraints.facingMode =
      settings.cameraDeviceMode === 'phone-lens-only'
        ? { ideal: settings.facingMode }
        : settings.facingMode;
  }

  if (settings.stabilizationEnabled) {
    (constraints as Record<string, unknown>).advanced = [
      { imageStabilization: true },
      { focusMode: 'continuous' },
      { exposureMode: 'continuous' },
    ];
  }

  return constraints;
}
