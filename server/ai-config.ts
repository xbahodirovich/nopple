export interface AiModelConfig {
  fastModel: string;
  heavyModel: string;
  reasoningEffort: string;
  timeoutFastMs: number;
  timeoutHeavyMs: number;
  totalTimeoutCapMs: number;
  allowedLegacyModels: string[];
}

const DEFAULT_FAST_MODEL = 'z-ai/glm-5.3-flash';
const DEFAULT_HEAVY_MODEL = 'moonshotai/kimi-k3.1-pro';
const DEFAULT_REASONING_EFFORT = 'low';
const DEFAULT_TIMEOUT_FAST_MS = 30_000;
const DEFAULT_TIMEOUT_HEAVY_MS = 150_000;
const MAX_TOTAL_TIMEOUT_CAP_MS = 210_000;
const LEGACY_EXTRA_MODELS = [
  'meta/llama-3.3-70b-instruct',
  'deepseek-ai/deepseek-r1',
  'qwen/qwen2.5-72b-instruct',
];

function positiveMs(raw: string | undefined, fallback: number): number {
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

export function getAiModelConfig(): AiModelConfig {
  const fastModel = process.env.AI_MODEL_FAST?.trim() || DEFAULT_FAST_MODEL;
  const heavyModel = process.env.AI_MODEL_HEAVY?.trim() || DEFAULT_HEAVY_MODEL;
  const reasoningEffort = process.env.AI_REASONING_EFFORT?.trim() || DEFAULT_REASONING_EFFORT;
  const timeoutFastMs = positiveMs(process.env.AI_TIMEOUT_FAST_MS, DEFAULT_TIMEOUT_FAST_MS);
  const timeoutHeavyMs = positiveMs(process.env.AI_TIMEOUT_HEAVY_MS, DEFAULT_TIMEOUT_HEAVY_MS);
  const computedCap = Math.max(timeoutHeavyMs, timeoutFastMs) + Math.min(timeoutFastMs, timeoutHeavyMs);
  const totalTimeoutCapMs = positiveMs(
    process.env.AI_TIMEOUT_TOTAL_MS,
    Math.min(MAX_TOTAL_TIMEOUT_CAP_MS, Math.max(computedCap, timeoutFastMs, timeoutHeavyMs)),
  );
  return {
    fastModel,
    heavyModel,
    reasoningEffort,
    timeoutFastMs,
    timeoutHeavyMs,
    totalTimeoutCapMs,
    allowedLegacyModels: [...new Set([fastModel, heavyModel, ...LEGACY_EXTRA_MODELS])],
  };
}
