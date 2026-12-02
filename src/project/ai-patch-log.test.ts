import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  clearAiPatchLogs,
  getAiPatchLogs,
  recordAiPatchDecision,
  recordAiPatchProposal,
  setAiLoggingConsent,
  trackUserEditsAfterAiPatch,
} from './ai-patch-log.ts';
import { MoppleProjectEngine } from './engine.ts';
import { parseProject } from './validation.ts';

const example = readFileSync(new URL('../../examples/modern-house.mopple', import.meta.url), 'utf8');

function setupStorage() {
  const storage = new Map<string, string>();
  globalThis.localStorage = {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, val: string) => { storage.set(key, val); },
    removeItem: (key: string) => { storage.delete(key); },
    clear: () => storage.clear(),
    key: (idx: number) => Array.from(storage.keys())[idx] ?? null,
    get length() { return storage.size; },
  } as Storage;
}

test('ai patch logging is disabled by default and never sends network requests', () => {
  setupStorage();
  const saved = process.env.AI_PATCH_LOGGING;
  delete process.env.AI_PATCH_LOGGING;
  clearAiPatchLogs();
  const origFetch = globalThis.fetch;
  let fetched = false;
  globalThis.fetch = (async () => { fetched = true; return new Response('{}'); }) as typeof fetch;
  try {
    const id = recordAiPatchProposal({
      request: 'move sofa',
      contextSizeBytes: 512,
      contextMode: 'slice',
      patch: [{ op: 'delete', id: 'object_sofa' }],
    });
    assert.equal(id, null);
    assert.equal(getAiPatchLogs().length, 0);
    assert.equal(fetched, false);
  } finally {
    globalThis.fetch = origFetch;
    if (saved === undefined) delete process.env.AI_PATCH_LOGGING; else process.env.AI_PATCH_LOGGING = saved;
  }
});

test('ai patch logging records proposal, decision, and subsequent user edits when flag and consent are enabled', () => {
  setupStorage();
  const saved = process.env.AI_PATCH_LOGGING;
  process.env.AI_PATCH_LOGGING = 'true';
  clearAiPatchLogs();
  const origFetch = globalThis.fetch;
  let fetched = false;
  globalThis.fetch = (async () => { fetched = true; return new Response('{}'); }) as typeof fetch;
  try {
    // Flag on without consent -> still does not log
    setAiLoggingConsent(false);
    assert.equal(recordAiPatchProposal({
      request: 'move sofa',
      contextSizeBytes: 512,
      contextMode: 'slice',
      patch: [{ op: 'delete', id: 'object_sofa' }],
    }), null);

    // Consent enabled -> logs locally
    setAiLoggingConsent(true);
    const engine = new MoppleProjectEngine(parseProject(example));
    const logId = recordAiPatchProposal({
      request: 'rename living room',
      contextSizeBytes: 800,
      contextMode: 'slice',
      patch: [{ op: 'update', id: 'room_living', set: { name: 'Lounge' } }],
    });
    assert.ok(logId);
    recordAiPatchDecision(logId, 'accepted');
    trackUserEditsAfterAiPatch(engine, logId);
    engine.updateRoom('room_living', { name: 'Family Lounge' });

    const rejectedId = recordAiPatchProposal({
      request: 'delete bed',
      contextSizeBytes: 400,
      contextMode: 'slice',
      patch: [{ op: 'delete', id: 'object_bed' }],
    });
    recordAiPatchDecision(rejectedId, 'rejected');

    const logs = getAiPatchLogs();
    assert.equal(logs.length, 2);
    assert.equal(logs[0].decision, 'accepted');
    assert.equal(logs[0].contextSizeBytes, 800);
    assert.equal(logs[0].userEditsAfterApply, 1);
    assert.equal(logs[1].decision, 'rejected');
    assert.equal(fetched, false);
  } finally {
    clearAiPatchLogs();
    globalThis.fetch = origFetch;
    if (saved === undefined) delete process.env.AI_PATCH_LOGGING; else process.env.AI_PATCH_LOGGING = saved;
  }
});
