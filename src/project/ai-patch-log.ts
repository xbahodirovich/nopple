import type { MoppleProjectEngine } from './engine.ts';
import type { PatchOp } from './patch.ts';

export const AI_PATCH_LOG_STORAGE_KEY = 'nopple_ai_patch_log_v1';
export const AI_LOGGING_CONSENT_KEY = 'nopple_ai_logging_consent';
const MAX_LOG_ENTRIES = 50;

export interface AiPatchLogEntry {
  id: string;
  timestamp: string;
  request: string;
  contextSizeBytes: number;
  contextMode: 'full' | 'slice';
  patch: PatchOp[];
  decision: 'pending' | 'accepted' | 'rejected';
  userEditsAfterApply: number;
}

const memoryLog: AiPatchLogEntry[] = [];
let activeEditTrackerUnsubscribe: (() => void) | null = null;

export function aiPatchLoggingFlagEnabled(): boolean {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env;
  if (env?.AI_PATCH_LOGGING === 'true' || env?.VITE_AI_PATCH_LOGGING === 'true') return true;
  if (typeof process !== 'undefined' && process.env?.AI_PATCH_LOGGING === 'true') return true;
  return false;
}

export function hasAiLoggingConsent(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(AI_LOGGING_CONSENT_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setAiLoggingConsent(enabled: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (enabled) localStorage.setItem(AI_LOGGING_CONSENT_KEY, 'true');
    else localStorage.removeItem(AI_LOGGING_CONSENT_KEY);
  } catch {
    /* Optional preference. */
  }
}

export function isAiPatchLoggingActive(): boolean {
  return aiPatchLoggingFlagEnabled() && hasAiLoggingConsent();
}

function readLogs(): AiPatchLogEntry[] {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(AI_PATCH_LOG_STORAGE_KEY);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed as AiPatchLogEntry[];
      }
    }
  } catch {
    /* Ignore malformed storage. */
  }
  return structuredClone(memoryLog);
}

function writeLogs(entries: AiPatchLogEntry[]): void {
  const bounded = entries.slice(-MAX_LOG_ENTRIES);
  memoryLog.length = 0;
  memoryLog.push(...structuredClone(bounded));
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(AI_PATCH_LOG_STORAGE_KEY, JSON.stringify(bounded));
    }
  } catch {
    /* Local-only stub: ignore quota errors. */
  }
}

export function getAiPatchLogs(): AiPatchLogEntry[] {
  return structuredClone(readLogs());
}

export function clearAiPatchLogs(): void {
  memoryLog.length = 0;
  if (activeEditTrackerUnsubscribe) {
    activeEditTrackerUnsubscribe();
    activeEditTrackerUnsubscribe = null;
  }
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(AI_PATCH_LOG_STORAGE_KEY);
  } catch {
    /* Ignore. */
  }
}

/**
 * Records a proposed AI patch locally only when AI_PATCH_LOGGING is enabled and
 * the user has opted into local logging consent. Never sends data externally.
 */
export function recordAiPatchProposal(input: {
  request: string;
  contextSizeBytes: number;
  contextMode: 'full' | 'slice';
  patch: PatchOp[];
}): string | null {
  if (!isAiPatchLoggingActive()) return null;
  const id = `patchlog_${globalThis.crypto.randomUUID()}`;
  const entry: AiPatchLogEntry = {
    id,
    timestamp: new Date().toISOString(),
    request: input.request,
    contextSizeBytes: input.contextSizeBytes,
    contextMode: input.contextMode,
    patch: structuredClone(input.patch),
    decision: 'pending',
    userEditsAfterApply: 0,
  };
  const logs = readLogs();
  logs.push(entry);
  writeLogs(logs);
  return id;
}

export function recordAiPatchDecision(logId: string | undefined | null, decision: 'accepted' | 'rejected'): void {
  if (!logId || !isAiPatchLoggingActive()) return;
  const logs = readLogs();
  const target = logs.find(entry => entry.id === logId);
  if (!target) return;
  target.decision = decision;
  writeLogs(logs);
}

export function trackUserEditsAfterAiPatch(engine: MoppleProjectEngine, logId: string | undefined | null): void {
  if (activeEditTrackerUnsubscribe) {
    activeEditTrackerUnsubscribe();
    activeEditTrackerUnsubscribe = null;
  }
  if (!logId || !isAiPatchLoggingActive()) return;
  activeEditTrackerUnsubscribe = engine.subscribe(() => {
    if (!isAiPatchLoggingActive()) return;
    const logs = readLogs();
    const target = logs.find(entry => entry.id === logId);
    if (!target) return;
    target.userEditsAfterApply += 1;
    writeLogs(logs);
  });
}
