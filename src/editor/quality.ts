export type QualityPreference = 'auto' | 'high' | 'low';
export type QualityTier = 'high' | 'low';

export interface QualityProfile {
  tier: QualityTier;
  ssaoEnabled: boolean;
  shadowMapSize: number;
  msaaSamples: number;
  maxPixelRatio: number;
}

export interface HardwareSignals {
  hardwareConcurrency?: number;
  deviceMemory?: number;
}

export const QUALITY_STORAGE_KEY = 'nopple_quality_mode';
export const FRAME_TIME_THRESHOLD_MS = 55;
export const PROBE_SLOW_FRAMES_REQUIRED = 2;
export const PROBE_MAX_SAMPLES = 6;

export function parseQualityPreference(value: string | null | undefined): QualityPreference {
  return value === 'high' || value === 'low' || value === 'auto' ? value : 'auto';
}

export function readQualityPreference(storage?: Pick<Storage, 'getItem'>): QualityPreference {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    return parseQualityPreference(store?.getItem(QUALITY_STORAGE_KEY));
  } catch {
    return 'auto';
  }
}

export function writeQualityPreference(preference: QualityPreference, storage?: Pick<Storage, 'setItem'>): void {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    store?.setItem(QUALITY_STORAGE_KEY, preference);
  } catch {
    // Private browsing or disabled storage must not block rendering.
  }
}

export function readHardwareSignals(): HardwareSignals {
  if (typeof navigator === 'undefined') return {};
  const nav = navigator as Navigator & { deviceMemory?: number };
  return {
    hardwareConcurrency: typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : undefined,
    deviceMemory: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : undefined,
  };
}

export function isWeakHardware(signals: HardwareSignals = readHardwareSignals()): boolean {
  if (typeof signals.hardwareConcurrency === 'number' && signals.hardwareConcurrency > 0 && signals.hardwareConcurrency <= 4) {
    return true;
  }
  if (typeof signals.deviceMemory === 'number' && signals.deviceMemory > 0 && signals.deviceMemory <= 4) {
    return true;
  }
  return false;
}

export class FrameTimeProbe {
  private readonly thresholdMs: number;
  private readonly requiredSlowFrames: number;
  private readonly maxSamples: number;
  private sampleCount = 0;
  private consecutiveSlow = 0;
  private done = false;
  private downgraded = false;

  constructor(options?: { thresholdMs?: number; requiredSlowFrames?: number; maxSamples?: number }) {
    this.thresholdMs = options?.thresholdMs ?? FRAME_TIME_THRESHOLD_MS;
    this.requiredSlowFrames = options?.requiredSlowFrames ?? PROBE_SLOW_FRAMES_REQUIRED;
    this.maxSamples = options?.maxSamples ?? PROBE_MAX_SAMPLES;
  }

  public get isFinished(): boolean {
    return this.done;
  }

  public get isSlow(): boolean {
    return this.downgraded;
  }

  public get needsConfirmationRender(): boolean {
    return !this.done && this.consecutiveSlow > 0;
  }

  public reset(): void {
    this.sampleCount = 0;
    this.consecutiveSlow = 0;
    this.done = false;
    this.downgraded = false;
  }

  public record(frameMs: number): 'high' | 'low' | 'pending' {
    if (this.done) return this.downgraded ? 'low' : 'high';
    if (!Number.isFinite(frameMs) || frameMs < 0) return 'pending';
    this.sampleCount += 1;
    if (frameMs > this.thresholdMs) {
      this.consecutiveSlow += 1;
    } else {
      this.consecutiveSlow = 0;
    }
    if (this.consecutiveSlow >= this.requiredSlowFrames) {
      this.done = true;
      this.downgraded = true;
      return 'low';
    }
    if (this.sampleCount >= this.maxSamples) {
      this.done = true;
      this.downgraded = false;
      return 'high';
    }
    return 'pending';
  }
}

export function getQualityProfile(tier: QualityTier, isCourtyard: boolean): QualityProfile {
  if (tier === 'low') {
    return {
      tier: 'low',
      ssaoEnabled: false,
      shadowMapSize: 512,
      msaaSamples: 0,
      maxPixelRatio: 1,
    };
  }
  return {
    tier: 'high',
    ssaoEnabled: true,
    shadowMapSize: isCourtyard ? 2048 : 1024,
    msaaSamples: 4,
    maxPixelRatio: 2,
  };
}

let autoSlowDetected = false;
const listeners = new Set<(preference: QualityPreference) => void>();

export function resolveQualityTier(
  preference: QualityPreference = readQualityPreference(),
  signals: HardwareSignals = readHardwareSignals(),
  probeSlow = autoSlowDetected,
): QualityTier {
  if (preference === 'high') return 'high';
  if (preference === 'low') return 'low';
  return isWeakHardware(signals) || probeSlow ? 'low' : 'high';
}

export function setQualityPreference(preference: QualityPreference): void {
  const next = parseQualityPreference(preference);
  if (next === 'auto') autoSlowDetected = false;
  writeQualityPreference(next);
  for (const listener of listeners) listener(next);
}

export function markAutoSlowDevice(): void {
  if (autoSlowDetected) return;
  autoSlowDetected = true;
  if (readQualityPreference() === 'auto') {
    for (const listener of listeners) listener('auto');
  }
}

export function resetAutoSlowDetectionForTest(): void {
  autoSlowDetected = false;
}

export function subscribeQuality(listener: (preference: QualityPreference) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function bindQualitySelect(select: HTMLSelectElement | null): () => void {
  if (!select) return () => {};
  select.value = readQualityPreference();
  const onChange = () => setQualityPreference(parseQualityPreference(select.value));
  select.addEventListener('change', onChange);
  const unsubscribe = subscribeQuality(preference => {
    select.value = preference;
  });
  return () => {
    select.removeEventListener('change', onChange);
    unsubscribe();
  };
}
