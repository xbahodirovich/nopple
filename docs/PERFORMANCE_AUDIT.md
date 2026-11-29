# Performance audit — Editor (profile first, guess second)

Branch `ui-simplify` (from `main` @ 7b9f257). Read-only audit; no code changed.

## Method

- Headless Chromium (Playwright), the app served by its own Vite dev server.
- CPU throttled **4×** via CDP `Emulation.setCPUThrottlingRate` (set before navigation).
- Device pixel ratio **2** for every run (matches Retina/phone; the code caps rendering at 2).
- Viewports: desktop 1440×1000, phone 390×844.
- Instrumentation injected before app code: `drawElements` counter, `canvas.toDataURL`
  counter/timer, and a `MutationObserver` wrapper that accumulates callback time.
- "FPS" numbers from a rAF sampler. Because rendering is on-demand (see §7), the rAF
  rate is *not* the render rate — the draw counter is the honest signal.

## Bundle sizes (`npm run build`, JS/CSS only)

| Chunk | Raw | gzip | Notes |
|---|---|---|---|
| `canvas3d` | **700.3 kB** | **182.8 kB** | Three.js + addons (EffectComposer, SSAOPass, RoomEnvironment) + scene builder |
| `exporters` | 111.3 kB | 33.9 kB | PDF/PNG/CSV/GLB (lazy-loaded on export) |
| `advanced` | 110.0 kB | 28.3 kB | Studio page code |
| `inter` (JS loader) | 38.4 kB | 14.2 kB | + Inter CSS 3.8 kB; fonts load separately |
| `residence` | 31.8 kB | 11.6 kB | `/editor` page code |
| `preview` | 18.2 kB | 6.8 kB | share viewer |
| CSS (largest) | reference-theme 33.4 / residence 26.8 / main 13.8 / advanced 13.2 kB | — | |

## Load time (4× CPU, dpr 2)

| Page | DOMContentLoaded | `load` | Canvas ready |
|---|---|---|---|
| Landing, desktop | 174 ms | 196 ms | — (unthrottled baseline: 26 ms) |
| Landing, 390 px | 82 ms | 89 ms | — |
| `/editor`, desktop | 1,092 ms | **9,215 ms** | **19,273 ms** |
| `/editor`, 390 px | 1,061 ms | 8,880 ms | 18,587 ms |
| `/advanced`, desktop | 396 ms | 3,835 ms | — |
| `/advanced`, 390 px | 390 ms | 451 ms | 1,657 ms (after selecting the 3D tab) |

`/editor` needs ~2.3 s unthrottled to `load` and ~4.8 s until the 3D canvas exists:
the 700 kB `canvas3d` chunk executes after first paint, then the scene builds
(`buildDesignScene`), the PMREM environment bakes, and shaders compile before the
first frame.

## Frame rate and draw cost (4× CPU, dpr 2)

| Scenario | rAF rate | drawElements rate | Interpretation |
|---|---|---|---|
| `/editor` idle, desktop | 58.6/s | low | on-demand loop, idle = no renders |
| `/editor` orbit, desktop | **2.1 renders/s** | **43,515/s** | ≈ **20,000 draw calls per rendered frame** |
| `/editor` orbit, 390 px | **1.8 renders/s** | 43,506/s | same cost at phone size |
| `/advanced` orbit, desktop | 51.6/s | 249/s | smooth |
| `/advanced` 3D tab, 390 px | 61/s idle | ~498/s orbit | smooth |
| `/editor` one engine change (sun) | — | 16,050 draws + **8.25 s of canvas readback** in **10.3 s wall** | ≈ 2.6 s unthrottled UI freeze per change |

## Specific checks requested

1. **MutationObserver (`src/i18n/index.ts`)** — `initLanguage` observes `document.body`
   (`childList+subtree+characterData`) and re-walks **the whole document** (TreeWalker over
   all text nodes + a full `querySelectorAll` sweep) on every mutation batch. Measured:
   21 batches for 20 status-text mutations in **0–0.1 ms**; the largest burst seen
   (one engine change) was 987 mutations in one batch, ~0 ms. **Not a bottleneck today**
   (mutations are event-driven, not per-frame; language `en` short-circuits `t()`).
   Latent hazard only: any future per-frame DOM writes (e.g., live sun readouts) would
   pay a full-page walk per frame.
2. **Autosave** — `main.ts` is fine: 600 ms debounce + flush on `pagehide`/
   `visibilitychange`; serialization itself measures 0.1–0.9 ms (56 kB project).
   **`residence.ts` line 86 is not debounced**: on *every* engine change it does a
   synchronous `localStorage.setItem`, a `saveHome()` POST, `updateProperties()`, and
   **`renderCards()` — six WebGL captures** (4 finish cards 720×470, exterior 960×620,
   thumbnail 320×210). That is the 10.3 s change-freeze measured above.
3. **Three.js render loop** — on-demand, single-rAF `invalidate()`; no continuous loop.
   Good. But every render is an `EffectComposer` chain: SSAO (16 samples) → Output, on a
   HalfFloat MSAA×4 target, plus a PCF shadow pass for the sun light.
4. **Pixel ratio** — capped at `min(devicePixelRatio, 2)`; capture paths force 1. OK.
5. **Shadows** — `shadowMap.enabled = true`, `PCFShadowMap`, casters throughout the scene;
   a second full-scene render per frame on top of SSAO.
6. **Disposal of removed objects** — correct: `rebuildScene()` runs
   `disposeTree()` on the building/furniture/lighting groups, and `destroy()` disposes
   scene, environment, composer passes and renderer. No leak found. The issue is
   *strategy*, not hygiene: **one deleted sofa rebuilds and re-disposes the entire scene**
   (all geometries/materials re-created through `buildDesignScene`), and furniture drags
   rebuild the selection ring per pointermove.
7. **Three.js chunk on the landing page** — **not loaded.** Verified statically
   (`landing.ts` imports only i18n + fonts + CSS) and at runtime (zero `three`/`canvas3d`
   module requests on `/`; 3 requests on the editor pages). The landing stays light; the
   700 kB chunk is editor-only.

## Problems ranked by measured impact

| # | Problem | Measured impact | Proposed fix |
|---|---|---|---|
| 1 | **Courtyard scene is draw-call bound**: ~20k draw calls per rendered frame (individually authored meshes for every wall/door/window/furniture part/plant) × SSAO + shadow + output passes | **2 fps orbit at 4× CPU** on desktop *and* phone; unusable on low-end hardware | Merge static geometry per material (`BufferGeometryUtils.mergeGeometries`), instance repeated elements (windows, plants, balusters), drop to one shadow-casting light with tight shadow-camera bounds, disable SSAO below a device benchmark (the flat stylized look barely needs it). Target ≥5–10× fewer draw calls. |
| 2 | **Every design change on `/editor` freezes the UI** (`renderCards` re-captures 6 views + full scene rebuild) | 10.3 s wall at 4× (16k draws + 8.25 s readback); ≈2.6 s unthrottled | Debounce captures ~800 ms after the last change; re-capture only the affected view (sun → exterior+cards, material → room card); reuse one offscreen renderer; move captures to `requestIdleCallback`; never capture during drags. |
| 3 | **Editor time-to-interactive** | ~4.8 s unthrottled until the canvas exists (700 kB chunk + PMREM + shader compile after first paint) | `import()` the three chunk only when the 3D pane is shown (the SVG plan already renders without WebGL); bake the environment into a small equirect texture instead of `RoomEnvironment` PMREM; lazily construct the composer/SSAO on first render; `modulepreload` only what the first paint needs. |
| 4 | **Full-scene rebuild per project change** (`rebuildScene` disposes + re-creates everything) | Contributes to #2; causes hitches on undo/redo too | Incremental sync keyed by project id (add/remove/update only changed objects); batch rebuilds via the same invalidate() path. |
| 5 | **Unbounded capture resolution on Retina** | Capture readbacks measured 4.1 s each at 4× | Captures already force pixelRatio 1 — also cap their output size (they are fixed-size already) and reuse one `WebGLRenderTarget` readback via `renderer.readRenderTargetPixels` instead of `toDataURL` round-trips. |
| 6 | **i18n MutationObserver is O(page) per batch** | ≤0.1 ms measured — not a problem | Guard rail only: if per-frame DOM writes ever land, scope the observer or ignore `characterData` on HUD nodes. Do not fix now. |
| 7 | **`residence.ts` autosave not debounced** (sync storage write + POST per change) | Sub-ms storage; network POST per keystroke-level change | Reuse `main.ts`'s 600 ms debounce + pagehide flush (also fixes the POST-per-change pattern). |

Not broken, verified working: on-demand render loop, pixel-ratio cap, disposal hygiene,
landing-page isolation from Three.js.

## Operation classification & incremental sync (Fix 2)

`MoppleProjectEngine` commits changes through `applyOperations` (direct UI controls such as `#sunlight`, lighting presets, room/wall/object inputs, and 3D/2D drags), `importProject` (used by `applyDesignPreview` after AI/local prompts and `[data-finish]` preset switching), and `undo` / `redo` / `loadProject`. Previously, every subscriber (`Canvas3D` main 3D view, `Canvas3D` furnished 2D plan, and `createArchitecturalPlan` SVG view) ran a full rebuild on every commit.

Every `MoppleOperation['type']` in `src/project/operations.ts` classifies into four sync categories:

| Category | Operations | Project fields changed | 3D & Furnished Plan (`Canvas3D`) action | Architectural SVG Plan action |
|---|---|---|---|---|
| **Geometry (structural)** | `create_house`, `add_floor`, `create_room`, `remove_room`, `resize_room`, `add_wall`, `move_wall`, `remove_wall`, `add_door`, `add_window`, `update_room` (with `height`), `update_wall` (with `thickness` or `height`), plus `stairs` objects | Building topology, room polygons/heights, wall endpoints/dimensions, openings, stair cutouts | **Full rebuild** (`rebuildScene()`) — disposes & recreates affected building/cutaway/roof meshes | Redraw SVG |
| **Furniture (non-stairs)** | `add_object`, `remove_object`, `move_object` (position & rotation), `scale_object` | `interior.objects` entry (`kind !== 'stairs'`) | **Safe in-place sync (A1)** — transforms (`position`/`rotation`/`scale`) update the existing `THREE.Group`; `add`/`remove` touch only that object's group | Redraw SVG |
| **Materials & finishes (non-geometric)** | `change_material`, `change_room_style`, `update_wall` (`materialId` only), `update_room` (`materials`, `name`, `type`, `style` only) | `materials[]`, room finish slots, wall `materialId`, furniture `materialId`/`materialOverrides` | **Safe in-place sync** — updates/rebinds only affected building slot materials & touched furniture groups; preserves all building geometries and untouched materials | Skip SVG redraw unless room `name`/`type` changed |
| **Lighting & sun** | `update_sun`, `update_lighting`, `update_geo` | `metadata.sun`, `lighting[]`, `metadata.geo` | **Safe in-place sync** — `updateSolarLighting()` updates sun position/color/shadows/sky dome/heliodon; `lighting` updates `lightingGroup` lights in-place with zero mesh/material disposal | Skip SVG redraw |
| **Metadata only** | `rename_project`, `update_design_brief` | `project.name`, `metadata.designBrief` | **No-op** (keep existing scene; no render needed) | Skip SVG redraw |

### Safety guards & fallbacks

1. **`importProject` (`applyDesignPreview` / `[data-finish]`):** Diffs previous vs. next snapshots structurally before choosing the fast path — any change to floors, doors, windows, wall geometry (`start`/`end`/`thickness`/`height`), room geometry (`boundary`/`height`), or `stairs` objects falls back to `rebuildScene()`, while non-stairs furniture adds/removes/transforms and material/sun/lighting edits sync incrementally.
2. **`undo`, `redo`, `loadProject`, and unknown sources:** Always run `rebuildScene()` for deterministic state restoration.
3. **Dev verification flag (`?fullrebuild=1`):** When `import.meta.env.DEV` is true and `?fullrebuild=1` is present, `Canvas3D` forces `rebuildScene()` on every commit so tests can compare incremental vs. full-rebuild pixels directly.
