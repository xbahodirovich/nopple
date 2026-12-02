# AI Patch Mode — Codebase Inspection Notes

_Created before implementing `AI_PATCH_MODE` on branch `pro-redesign`._

## 1. Scene & Data Model

- **Schema (`src/project/schema.ts`)**: Strict Zod schemas (`z.strictObject`) defining `.mopple` format `'mopple'` version `'1.0'`:
  - `project`: `{ id, name, createdAt, updatedAt, units: 'meters' }`
  - `building`: `{ floors, rooms, walls, doors, windows }`
    - `rooms` reference `floorId` and an ordered `boundary: { wallId, reversed }[]` (single source of polygon geometry via `roomPolygon` in `src/project/geometry.ts`).
    - `walls` reference `floorId` and have `start: {x, z}`, `end: {x, z}`, `thickness`, `height`, optional `materialId`.
    - `doors` and `windows` reference `wallId`, normalized center `position` (`0..1`), `width`, `height`, optional `materialId` (plus `sillHeight` on windows).
  - `interior`: `{ objects }` (`id`, `assetId`, `roomId`, `kind`, `position`, `rotation`, `scale`, optional `size`, `materialId`, `materialOverrides`).
  - `materials`: reusable PBR definitions (`id`, `name`, `kind`, `color`, `roughness`, `metalness`, `opacity`).
  - `lighting`: discriminated union (`ambient`, `directional`, `point`) with `id`.
  - `metadata`: optional `description`, `author`, `geo`, `sun`, `designBrief`.
- **Engine (`src/project/engine.ts`)**: `MoppleProjectEngine` holds the canonical state, provides detached snapshots (`structuredClone`), a 50-step undo/redo stack, monotonic `revision`, subscriber notifications, and atomic `applyOperations()`.

## 2. Validation & Migration (`src/project/validation.ts`)

- `migrateProject(input)` currently verifies `format === 'mopple'` and `version === '1.0'` and returns `input` without assigning missing IDs.
- `validateProject(input)` validates schema shape, ID syntax (`/^[A-Za-z][A-Za-z0-9_-]{0,127}$/`), global ID uniqueness, chronological timestamps, valid floor/wall/room/material references, positive dimensions, floor-height bounds, closed simple nonzero-area room polygons, minimum room area (`2 m²`, hallway `1 m²`), non-overlapping rooms (`polygonsOverlap`), and fitting/non-overlapping wall openings.
- `parseProject(json)` enforces a 5 MiB limit, parses JSON, and delegates to `validateProject`.

## 3. Existing AI Fallback Code (`447f8f5` & `a0b4906`)

- **Commit `447f8f5`**: Hardened `server/ai-guard.ts` so `hostedAiMode()` defaults to hosted unless `NODE_ENV=development` or `VERCEL_ENV=development`, added expired per-IP bucket pruning in `server/quota.ts`, and capped `max_tokens` at `2048` in `server/ai.ts`.
- **Commit `a0b4906`**: Wired opt-in AI fallback (`AI_FALLBACK_ENABLED=true` on server, `VITE_ENABLE_AI_FALLBACK=true` on client) into both editors:
  - `/editor` (`src/editor/residence.ts`)
  - `/advanced` (`src/editor/main.ts` + `src/editor/studio.ts`)
  - Floating selection prompt (`src/editor/selection-editor.ts`)
- **Current AI Request / Response Flow**:
  - `previewEditWithAi` (`src/project/preview.ts`) tries the offline regex/rule interpreter `interpretPromptLocally` (`src/editor/ai.ts`) first.
  - On `LocalEditUnsupported`, it requires an explicit selection (`AI_SELECTION_REQUIRED`), builds a trimmed schema-valid `MoppleProject` slice via `buildAiContext(project, selection)` (`src/project/ai-context.ts` — selected entity, room, 1-hop neighbors, related walls/openings/materials), and calls `requestAiOperations`.
  - `requestAiOperations` (`src/editor/ai.ts`) enforces single-flight execution, a 95s `AbortController` timeout, and posts `{ prompt, project: context, selectedId, model, mode: 'EDIT' }` to `POST /api/ai/operations` (never sending a browser key).
  - `handleAiRequest` (`server/ai.ts`, exposed on Vercel via `api/ai/operations.ts` and Vite/Node middleware) checks origin, `AI_FALLBACK_ENABLED`, authorization, quota (`server/quota.ts`), validates the `project` payload (max 1 MiB), calls NVIDIA NIM (`https://integrate.api.nvidia.com/v1/chat/completions`, default `z-ai/glm-5.3-flash`, `max_tokens: 2048`, 90s timeout), strips `<think>` / markdown fences, validates `operationsSchema` (`src/project/operations.ts`), simulates via `new MoppleProjectEngine(project).applyOperations(operations)`, and retries once with validation error feedback on failure.
  - `previewSelectionOperations` (`src/project/selection-preview.ts`) enforces selection scope and produces a `DesignPreview` for user review (`#review` in `residence.ts`, `#change-review` in `studio.ts`) before `applyDesignPreview` commits it.

## 4. Telemetry & Feature Flags

- `src/alpha/telemetry.ts` provides `track()` and `trackError()` only when external analytics/error URLs are configured (`VITE_ANALYTICS_PROVIDER`, `VITE_ANALYTICS_URL`, `VITE_ERROR_TRACKING_URL`). There is currently no consent toggle or local AI patch log.
- Existing AI flags: `AI_FALLBACK_ENABLED` (server, default off) and `VITE_ENABLE_AI_FALLBACK` (client, default off).
- New flag `AI_PATCH_MODE` will default to off so existing behavior remains unchanged until explicitly enabled.
