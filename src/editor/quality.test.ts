import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FrameTimeProbe,
  getQualityProfile,
  isWeakHardware,
  parseQualityPreference,
  QUALITY_STORAGE_KEY,
  readQualityPreference,
  resolveQualityTier,
  writeQualityPreference,
} from './quality.ts';

test('weak-hardware detection uses hardwareConcurrency and deviceMemory where available', () => {
  assert.equal(isWeakHardware({ hardwareConcurrency: 4, deviceMemory: 8 }), true);
  assert.equal(isWeakHardware({ hardwareConcurrency: 2 }), true);
  assert.equal(isWeakHardware({ hardwareConcurrency: 8, deviceMemory: 4 }), true);
  assert.equal(isWeakHardware({ hardwareConcurrency: 8, deviceMemory: 2 }), true);
  assert.equal(isWeakHardware({ hardwareConcurrency: 8, deviceMemory: 8 }), false);
  // Safari / browsers without deviceMemory rely only on hardwareConcurrency + frame probe
  assert.equal(isWeakHardware({ hardwareConcurrency: 8 }), false);
  assert.equal(isWeakHardware({}), false);
});

test('short frame-time probe requires consecutive slow frames and settles quickly', () => {
  const probe = new FrameTimeProbe({ thresholdMs: 55, requiredSlowFrames: 2, maxSamples: 4 });
  assert.equal(probe.record(90), 'pending');
  assert.equal(probe.needsConfirmationRender, true);
  assert.equal(probe.record(18), 'pending');
  assert.equal(probe.needsConfirmationRender, false);
  assert.equal(probe.record(16), 'pending');
  assert.equal(probe.record(20), 'high');
  assert.equal(probe.isFinished, true);
  assert.equal(probe.isSlow, false);

  probe.reset();
  assert.equal(probe.record(120), 'pending');
  assert.equal(probe.record(140), 'low');
  assert.equal(probe.isFinished, true);
  assert.equal(probe.isSlow, true);
  assert.equal(probe.record(10), 'low');
});

test('manual quality preference overrides adaptive detection and persists locally', () => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
  };
  assert.equal(readQualityPreference(mockStorage), 'auto');
  writeQualityPreference('low', mockStorage);
  assert.equal(store.get(QUALITY_STORAGE_KEY), 'low');
  assert.equal(readQualityPreference(mockStorage), 'low');
  assert.equal(parseQualityPreference('invalid'), 'auto');

  assert.equal(resolveQualityTier('high', { hardwareConcurrency: 2, deviceMemory: 2 }, true), 'high');
  assert.equal(resolveQualityTier('low', { hardwareConcurrency: 16, deviceMemory: 16 }, false), 'low');
  assert.equal(resolveQualityTier('auto', { hardwareConcurrency: 16, deviceMemory: 16 }, false), 'high');
  assert.equal(resolveQualityTier('auto', { hardwareConcurrency: 16, deviceMemory: 16 }, true), 'low');
  assert.equal(resolveQualityTier('auto', { hardwareConcurrency: 4, deviceMemory: 8 }, false), 'low');
});

test('quality profiles lower SSAO, shadow resolution, MSAA and DPR in low mode', () => {
  const highCourtyard = getQualityProfile('high', true);
  const lowCourtyard = getQualityProfile('low', true);
  assert.equal(highCourtyard.ssaoEnabled, true);
  assert.equal(highCourtyard.shadowMapSize, 2048);
  assert.equal(highCourtyard.msaaSamples, 4);
  assert.equal(highCourtyard.maxPixelRatio, 2);

  assert.equal(lowCourtyard.ssaoEnabled, false);
  assert.equal(lowCourtyard.shadowMapSize, 512);
  assert.equal(lowCourtyard.msaaSamples, 0);
  assert.equal(lowCourtyard.maxPixelRatio, 1);

  const highStd = getQualityProfile('high', false);
  assert.equal(highStd.shadowMapSize, 1024);
});
