# Competitor Lessons & Product Roadmap

Status: analysis and planning only (no application code changed).  
Scope: distills capability patterns observed across public browser-based home-design tools and maps them against Nopple's verified codebase and `docs/` plans. All candidate feature names below are original to Nopple.

---

## Strengths to protect

Before adopting new capabilities, every addition must preserve what already distinguishes Nopple in code:

- **Local-first, zero-account drafting:** Projects persist on-device in `localStorage` (`mopple_courtyard_studio_v1` in `src/editor/residence.ts`, `mopple_homes_v1` via `localHomes()`/`saveHome()` in `src/alpha/projects.ts`) and run offline without registration.
- **Scoped plain-language edits with preview, apply, and undo:** Changes pass through a single command flow (`previewSelectionEdit`, `previewLocalEdit`, `applyDesignPreview`, `MoppleProjectEngine.undo`/`redo`) so users inspect rendered diffs before committing.
- **Portable share links with studio branding:** `shareHome()` generates self-contained `#gz=` compressed offline links carrying the design and studio name (stored logos remain on-device unless cloud sharing is enabled in `src/alpha/projects.ts`), opening read-only in `/share`.
- **Trilingual UI:** Full English, Russian, and Uzbek (`EN` / `RU` / `UZ`) switching and prompt normalization (`src/i18n/index.ts`).
- **Briefs & starting templates:** Six structured starter briefs (`homeTemplates` in `src/project/templates.ts`: Compact 50 m², 2-bedroom apartment 68 m², Small house 110 m², Compact home 90 m², Family home 220 m², Your home 240 m²) feeding `src/editor/brief.ts`.
- **Open client-side exports:** Floor plan PNG & PDF (`src/alpha/exporters.ts`), measured SVG plans (`src/editor/architectural-plan.ts`), Materials CSV & PDF (`src/project/materials.ts`), 3D GLB (`Canvas3D.exportGlb`), room/exterior PNG captures, `.mopple` JSON, and ZIP packages (`src/alpha/archive.ts`, `src/editor/studio.ts`).
- **One command bar, opt-in AI:** Local deterministic rules run first; hosted LLM fallback (`AI_FALLBACK_ENABLED` / `VITE_ENABLE_AI_FALLBACK`) stays off by default.

Conversely, our study highlights four competitor pitfalls we will avoid: locked item catalogs/resizing, stacked subscription + credit packs, fragmented AI entry points, and heavy upfront JS bundles (see `docs/PERFORMANCE_AUDIT.md`, where `canvas3d` is already `700.3 kB` raw and reducing draw calls is a top priority).

---

## 1. Capability gap table

| Capability | Studied pattern | Nopple today (verified in code & docs) | Gap |
|---|---|---|---|
| **Guest editing & auth trigger** | Anonymous editing until save/export gates sign-up | Full local editing, saving, sharing, and exporting work with **zero account**. Optional Google OAuth (`signIn()` via Supabase in `src/alpha/projects.ts`) activates only when `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` are set. | No gap on free drafting; only missing optional cloud-prompt ergonomics when cross-device sync matters. |
| **Multi-path start screen** | Four paths on entry: blank, describe a home, template, upload a plan | `/` launches into `/editor` (preloaded courtyard home) or `/advanced`; `#btn-new-home` opens `src/editor/brief.ts` with brief form, guided chat, and 6 `homeTemplates`. | Missing a single 4-path launch sheet (explicit **blank canvas** and **upload floor plan** sit absent or buried). |
| **Workspace chrome** | Narrow task rail (build, furnish, finishes, outdoor, search, upload) + compact top bar | `/editor` (`residence.ts`) uses a 3-panel stage + lower finish/delivery cards; `/advanced` (`advanced.html`) uses `.workspace-tools` horizontal bar + Layers/Brief + Properties. | Functional split between `/editor` and `/advanced`; no task rail grouping build/furnish/finish/upload actions concisely on desktop. |
| **Precision drafting tools** | Toggleable snap modes, wall/furniture locks, on-canvas ruler, live dimensions, multi-select | 0.1 m grid snap & 15° rotation snap (`Shift` disables in `Canvas2D`/`Canvas3D`); wall/opening dimension toggle in `architectural-plan.ts` & `measurement-panel.ts`; single selection (`SelectedEntity`). | No UI toggles for wall/corner snapping vs grid; no lock flag on walls/furniture; no freehand tape/ruler tool; no drag-time distance callouts; no multi-select. |
| **Surface placement** | Items snap onto tabletops, counters, and wall heights automatically | Furniture stores 3D `position` (`x, y, z`) and `roomId` (`src/project/schema.ts`); `Canvas3D` drags along a flat horizontal `dragPlane` at `obj.position.y`. | No vertical raycast placement onto supporting meshes (tables/counters) or wall surfaces; height must be typed manually in Properties. |
| **Live cost breakdown** | Running item & material cost ledger during layout | `materialsSchedule()` (`src/project/materials.ts`) already aggregates room floor areas (`m²`), finish usage counts, and furniture `qty`/sizes, exported to CSV & PDF. | Missing local editable unit prices and live subtotal/grand-total display. |
| **CAD / DXF plan export** | Export vector floor plan to `.dxf` | Exports PNG, PDF, measured SVG (`nopple-measured-plan-*.svg`), CSV, GLB, `.mopple`, and ZIP (`exporters.ts`, `architectural-plan.ts`, `studio.ts`). `docs/floorplan-import-design.md` excludes DWG/DXF *import*. | No `.dxf` *export* (pure ASCII R12 DXF export of 2D wall/opening/room geometry requires zero dependencies). |
| **Floor plan upload / import** | Upload scan/PDF to convert into editable walls | Design spec completed in `docs/floorplan-import-design.md` (Phase 1 assisted tracing + scale calibration; Phase 2 local raster detector). | Not yet implemented in `src/project/` or editor UI. |
| **Scene collaboration** | Pinned client comments on the 3D/2D model | Read-only `/share` view (`src/alpha/share.ts`) with offline `#gz=` links or cloud `?id=`; no annotations or comment threads. `docs/GOAL.md` notes Supabase setup is pending. | No pinned comments or persistent review threads (requires backend storage). |
| **AI workflows** | Multiple separate AI tools (scan, generate, edit, render ideas) | One command bar for scoped edits (`previewEditWithAi`), plus one guided brief flow (`brief.ts`) for home generation. Hosted AI is behind opt-in server flags. | Missing local plan trace/import (non-AI CV pipeline can solve Phase 1); we intentionally reject splitting scene edits across multiple UI tools. |

---

## 2. Candidate features (original Nopple names)

### 2.1 Open Door — *Four-path workspace launcher*
- **User problem:** Visitors coming for quick sketching vs client briefs vs renovating an existing house all land in the pre-populated courtyard residence without choosing their starting mode.
- **Smallest V1:** A modal/sheet triggered from `#btn-new-home` (and optional `?start=1` entry route) offering four clear cards: **Blank room sheet** (empty ground floor via `createProject`), **Describe your brief** (`brief.ts` form/chat), **Start from a template** (`homeTemplates`), and **Trace an existing plan** (links into Plan Trace once ready, disabled/preview badge until shipped).
- **Acceptance criteria:** All 4 options visible in EN/RU/UZ; picking Blank creates a valid validated project in `< 50 ms`; picking Template or Brief reuses existing `brief.ts` flow with zero `.mopple` schema change; accessible keyboard navigation & mobile stacking.
- **Effort:** `S` | **Risk:** Low | **Dependencies/Backend:** None | **Local-first fit:** Strong (zero network, instant client state).

### 2.2 Drafting Board — *Snap controls, element locks & tape measure*
- **User problem:** Designers accidentally nudge finished walls while moving sofas, want to check clear walkways (door swing to table edge) without opening the full schedule table, and occasionally want corner-to-corner alignment rather than strict 0.1 m grid steps.
- **Smallest V1:** (a) Toolbar toggles in `Canvas2D`/`Canvas3D`: Grid Snap (`0.1 m`), Angle/Wall Snap, and a click-drag **Tape Measure** overlay drawing live `m` distance in 2D (`Canvas2D`) and `SVG`; (b) live drag-time clearance dimensions from the dragged item/wall to nearest room walls; (c) per-session or optional `.mopple`-compatible UI lock toggle (`lockedIds` in UI metadata or optional schema field evaluated for strict backwards compatibility) that blocks pointer drags on locked walls/items; (d) Shift-click multi-select in 2D to nudge/delete/recolor a group.
- **Acceptance criteria:** Locked walls/items ignore drag & move operations and show a lock badge in Properties; Tape Measure measures any two points in meters accurate within `0.01 m` of `geometry.ts` distances; multi-select supports `move_object` batch atomic undo (`applyOperations`); existing `.mopple` files open cleanly.
- **Effort:** `M` | **Risk:** Medium (touch interaction & hit-test priority between handles, multi-select box, and tape tool) | **Dependencies/Backend:** None | **Local-first fit:** Strong.

### 2.3 Shelf & Counter Drop — *Surface & wall-mount placement*
- **User problem:** Placing a lamp on a table, sink on a vanity, or decor on a counter currently drops it onto `y = 0` (`position.y` fixed to floor elevation unless typed manually in `properties.ts`).
- **Smallest V1:** In `Canvas3D` pointer-drag (`setupEvents`), raycast against visible horizontal surfaces inside `furnitureGroup` (excluding the dragged object itself) and room walls within reach: if the pointer hits a `table` / `cabinet` top bounding box `max.y`, set `draggedObject.position.y` cleanly to that surface top (`Box3` height) with visual snap outline; restore `floor.elevation` when dragged back to empty floor.
- **Acceptance criteria:** Dragging `floor_lamp` or `decoration` over `coffee_table` / `kitchen_counter_*` snaps `position.y` to the top surface without intersecting geometry, commits cleanly via `engine.moveInteriorObject`, and undoes atomically.
- **Effort:** `M` | **Risk:** Low-medium (`furniture.ts` bounding-box `size` scaling must report accurate top height; stairs excluded from drop targets) | **Dependencies/Backend:** None | **Local-first fit:** Strong.

### 2.4 Project Ledger — *Live budget estimate from the materials & item schedule*
- **User problem:** Designers and builders routinely export Nopple's materials CSV to manually multiply areas and counts by prices in a spreadsheet during client meetings.
- **Smallest V1:** Pure helper in `src/project/cost-estimate.ts` layered on top of `materialsSchedule(project)`: joins `rooms` (`m²` floor finish), walls (area from `measurements.ts`), and aggregated `furniture` (`qty`) against an editable on-device rate table (`localStorage` key `mopple_unit_prices_v1` with currency selector, default blank `0` rates so Nopple never invents regional prices). Renders a collapsible drawer/panel next to Measurement Schedule and adds a `Unit price` + `Subtotal` column to CSV/PDF exports when rates exist.
- **Acceptance criteria:** Editing any finish area, room resize, or furniture quantity updates the total immediately in sync with `engine.subscribe`; unit prices persist on-device without altering `.mopple` project files; works in EN/RU/UZ with safe CSV formula escaping (`quote()`).
- **Effort:** `S` | **Risk:** Low | **Dependencies/Backend:** None | **Local-first fit:** Strong (commercial rates remain private on the designer's device).

### 2.5 CAD Line Sheet — *ASCII DXF floor plan export*
- **User problem:** Architects, contractors, and MEP engineers often ask for a CAD-readable 2D underlay (`DXF`) alongside PDF/PNG sheets to draft construction drawings in external CAD tools.
- **Smallest V1:** Pure TypeScript writer `planDxf(project, floorId)` in `src/alpha/exporters.ts` (~120 lines, standard ASCII R12 DXF `ENTITIES` section with layers `A-WALL`, `A-DOOR`, `A-WIND`, `A-FURN`, `A-ROOM-TXT` matching real-meter coordinates in `project.building` and `project.interior`), wired into `/advanced` Export menu and ZIP home packages (`plans/${floor.id}.dxf`).
- **Acceptance criteria:** Zero third-party dependencies; unit test validates R12 header/EOF structure and layer entities for every wall segment, opening, room label, and furniture box; opens in LibreCAD / QCAD / AutoCAD with true metric scale (`1 drawing unit = 1 m`).
- **Effort:** `S` | **Risk:** Low (Unicode text encoding in R12 vs R2000 for RU/UZ room labels — emit ASCII transliteration or UTF-8 DXF `AC1015` test-verified) | **Dependencies/Backend:** None | **Local-first fit:** Strong.

### 2.6 Plan Trace — *Assisted floor plan import*
- **User problem:** Recreating an existing apartment from a broker photo or PDF by typing wall coordinates is the biggest barrier to starting a renovation project.
- **Smallest V1:** Implement Phase 1 of `docs/floorplan-import-design.md`: in-memory PNG/JPEG/WebP upload (≤ 5 MB, ≤ 4096 px) overlaid inside the 2D canvas, 2-point scale calibration from a known wall dimension, assisted wall corner clicking (`8 px` dark-line snap), room naming, door/window wall placement, and batch `previewDesign` → apply (`validateProject` checked, undoable). Phase 2 adds offline run-length wall auto-detection and page-1 PDF rasterization.
- **Acceptance criteria:** Round-trip unit test rendering `planCanvas()` and tracing back stays within `±2%` wall lengths; image stays purely in memory (zero network upload); invalid/open wall chains blocked cleanly with inline feedback.
- **Effort:** `L` (Phase 1 `M`, Phase 2 `L`) | **Risk:** Medium (angled walls, noisy phone photos) | **Dependencies/Backend:** None | **Local-first fit:** Very strong (client privacy guaranteed for client floor plans).

### 2.7 Quiet Bench — *Unified task rail & compact studio header*
- **User problem:** `/advanced` splits actions across two rows (`.top-bar` + `.workspace-tools`) and nested panels, creating crowding at laptop/tablet widths (`studio.css`), while `/editor` hides geometry editing tools.
- **Smallest V1:** Progressive cleanup of `/advanced` top chrome into one slim bar (Home / Title, `2D / Split / 3D`, Floor selector, `Undo / Redo`, Ruler/Zoom, Share, Export) plus a compact left task rail (`Build`, `Furnish`, `Finishes`, `Site & Light`, `Import/Export`) switching one contextual drawer, preserving the single command bar.
- **Acceptance criteria:** Existing `/advanced` browser tests (`check-studio`, `check-editor`, `check-architecture`) updated or preserved without regressions; passes tablet (`768–1024 px`) and desktop (`1280+ px`) responsive audits with zero overlap and `≥ 44 px` touch targets on touch widths.
- **Effort:** `M` | **Risk:** Medium (refactoring `advanced.html` CSS/DOM affects selectors across existing tests & responsive layout) | **Dependencies/Backend:** None | **Local-first fit:** Neutral / improves clarity.

### 2.8 Scene Notes — *Pinned client review comments on shared 3D/2D views*
- **User problem:** Clients reviewing `/share` links currently reply in chat apps ("change that beige chair in the corner"), forcing designers to guess which view or object they mean.
- **Smallest V1:** Click-to-pin `(x, y, z)` world coordinates + camera camera-target snapshot on cloud-shared views (`/share?id=...`), allowing author name + short plain-text note and designer Resolve toggle from `/advanced` / `/editor`. Offline `#gz=` links stay strictly read-only with no comment UI.
- **Acceptance criteria:** Notes sanitize via `textContent` only (consistent with `src/project/studio.ts` XSS posture); clicking a note smoothly moves camera to saved target; row-level security restricts edits/deletes to project owner while letting share token viewers post rate-limited comments.
- **Effort:** `L` | **Risk:** High (moderation/spam prevention, auth UX for guest commenters, schema & Supabase migrations) | **Dependencies/Backend:** **Supabase required** (Postgres table, RPCs/RLS policies, cloud `?id=` shares; aligns with paused Goal #6 short links) | **Local-first fit:** Cloud-only extension (offline projects remain unaffected).

---

## 3. Recommended sequence (local-first before backend)

| Phase | Items | Backend / Paid AI | Rationale |
|---|---|---|---|
| **Phase A — Quick local wins (no backend)** | **CAD Line Sheet** (DXF export), **Open Door** (4-path start sheet), **Project Ledger** (local unit pricing on `materialsSchedule`) | None | High user value for builders/architects/designers using existing `geometry.ts`, `materials.ts`, `templates.ts`, and `brief.ts` with zero new dependencies and low UI risk. |
| **Phase B — Core drafting upgrades (no backend)** | **Drafting Board** (snap presets, locks, tape measure, live clearances, multi-select) → **Shelf & Counter Drop** (surface placement) | None | Directly upgrades daily 2D/3D editing speed once Fix 2 incremental scene sync lands (important so dragging/measuring stays crisp). |
| **Phase C — Plan ingestion & shell clarity (no backend)** | **Plan Trace** Phase 1 (`docs/floorplan-import-design.md`) → **Quiet Bench** rail refinement | None | Unlocks renovation workflows (most requested pro workflow) completely on-device before polishing the outer studio shell around it. |
| **Phase D — Cloud collaboration (depends on Supabase)** | Resume Goal #6 (**stored short links + studio logos in cloud shares**) → **Scene Notes** (pinned comments on `/share?id=...`) | **Supabase required** (Postgres + Auth + Storage/RPC) | Blocked cleanly on human Supabase setup in `docs/GOAL.md`; shipping short cloud share links first builds the exact project ID + ownership foundation Scene Notes needs. |

---

## 4. Three SEO use-case landing pages (EN / RU / UZ)

Static HTML entry points (like existing `index.html`), keeping `Three.js` completely unloaded until entering `/editor`, preserving the waitlist/CTA flow and `initLanguage()` trilingual dictionary:

### Page 1: Floor plan creator
- **Routes / slugs:** `/floor-plan-creator` (`?lang=en|ru|uz` or static trilingual dictionary matching `src/i18n/index.ts`)
- **EN:** Target query `browser floor plan creator in meters` | **H1:** `Draw accurate floor plans in your browser.` | **Meta:** `Sketch walls, doors, windows and measured rooms in meters with instant PNG, PDF, SVG and DXF export — free, local-first, no install.`
- **RU:** Target query `онлайн планировщик этажа в метрах` | **H1:** `Чертите точные планы этажей прямо в браузере.` | **Meta:** `Стены, проёмы, площади комнат и экспорт в PNG, PDF, SVG и DXF без установки программ. Все проекты хранятся на вашем устройстве.`
- **UZ:** Target query `brauzerda uy rejasi chizish dasturi` | **H1:** `Brauzerda aniq qavat rejalarini chizing.` | **Meta:** `Devorlar, eshik-derazalar va xona maydonlarini metrda loyihalang, PNG, PDF, SVG va DXF ko‘rinishida yuklab oling — hisobsiz va bepul.`
- **Outline:** (1) Hero + live interactive SVG sample + CTA `/editor?view=plan` → (2) Three workflows: draw walls/openings, import scan (`Plan Trace` preview), live centerline & interior measurements → (3) Export grid (PDF scale sheet, SVG dimensions, CSV/DXF CAD) → (4) FAQ (desktop-free browser editing, data privacy, measurement scope disclaimer) → (5) Footer CTA + waitlist.

### Page 2: Room layout planner
- **Routes / slugs:** `/room-layout-planner`
- **EN:** Target query `3d room layout and furniture planner` | **H1:** `Arrange furniture and finishes, live in 2D and 3D.` | **Meta:** `Test room layouts, adjust dimensions, compare wood and stone finishes, and inspect lighting in synchronized 2D/3D — right in your browser.`
- **RU:** Target query `3d планировщик расстановки мебели и отделки` | **H1:** `Расставляйте мебель и меняйте отделку сразу в 2D и 3D.` | **Meta:** `Проверяйте планировку комнат, двигайте мебель с шагом 0,1 м, сравнивайте материалы и солнечный свет в одном окне браузера.`
- **UZ:** Target query `xona dizayni va mebel joylashtirish 3d` | **H1:** `Mebel va pardozni 2D va 3D rejimida darhol sinang.` | **Meta:** `Xonalarni jihozlang, 0,1 m aniqlikda mebel suring, pol va devor ranglarini solishtiring hamda quyosh yorug‘ligini tekshiring.`
- **Outline:** (1) Hero split 2D/3D courtyard preview + CTA `/editor?view=split` → (2) Plain-language scoped edits showcase (`"make the floor oak"`, `"move table 0.4m right"`, undoable preview) → (3) Solar & finish comparison strip + budget schedule (`Project Ledger`) → (4) Who uses it (interior designers, homeowners renovating, furniture buyers) → (5) Footer CTA.

### Page 3: Client home presenter
- **Routes / slugs:** `/client-presentation`
- **EN:** Target query `interactive 3d home presentation link for clients` | **H1:** `Let clients explore their home before it exists.` | **Meta:** `Send a branded read-only 3D walkthrough link and downloadable PDF/ZIP package — clients orbit and switch rooms with no app or sign-up.`
- **RU:** Target query `интерактивная 3d презентация дизайна для клиента` | **H1:** `Покажите клиенту дом до начала ремонта.` | **Meta:** `Отправьте брендированную ссылку на 3D-просмотр и пакет чертежей PDF/ZIP. Клиент открывает проект в браузере без регистрации и установки.`
- **UZ:** Target query `mijozlar uchun 3d uy taqdimoti havolasi` | **H1:** `Mijozga uyni qurilishdan oldin 3D ko‘rinishda ko‘rsating.` | **Meta:** `Studiya brendi bilan faqat ko‘rish havolasi va PDF/ZIP paket yuboring — mijoz ilova o‘rnatmasdan brauzerda ko‘rib chiqadi.`
- **Outline:** (1) Hero `/share` mobile & desktop preview + CTA `/homes` / `/editor` → (2) Branded studio header + read-only safety + zero-install client view → (3) Client package deliverables (measured floor plans PDF, materials CSV/PDF, room captures, GLB, ZIP) → (4) Upcoming Supabase milestones (`Goal #6` multi-option links & `Scene Notes`) → (5) Pro waitlist & CTA.

---

## 5. Things we deliberately will NOT build

| Rejected idea | Why Nopple skips it |
|---|---|
| **10,000+ locked branded 3D catalog items** | Bloats the asset pipeline, kills offline startup speed, explodes WebGL draw calls (our procedural furniture keeps bundle weight bounded, and users can resize/recolor any object freely instead of buying unlocked variants). |
| **Stacked subscriptions + credit / render token packs** | Metered credit anxiety pushes pros away and forces premature login gates; Nopple's local exports (`PNG`, `PDF`, `CSV`, `GLB`, `ZIP`) and 3D renders run free on the user's own GPU. |
| **Multiple separate AI buttons / modes across the UI** | Splitting prompt boxes across menus confuses which tool edits what. Keeping one scoped preview → apply → undo command flow plus one brief generator avoids accidental whole-house overwrites. |
| **Locked walls / rooms / resize paywalls** | Blocking room dimensions or custom furniture sizing breaks real architectural iteration and alienates builders. |
| **Heavy commercial CAD/BIM parsers (DWG / RVT binaries)** | Introduces large WASM/native dependencies and licensing risk; client-side image tracing (`Plan Trace`) + ASCII `DXF` export cover 90% of real workflows cleanly. |

---

## 6. Pricing & pilot validation questions (no invented numbers)

Do not set price points before running structured pro interviews (`VITE_WAITLIST_ENDPOINT` respondents and Nopple Pro pilot users):

1. **Trigger for paying:** Which capability first justifies paying beyond the free local editor — custom studio-branded cloud share links (`Goal #6`), pinned client review comments (`Scene Notes`), automated plan import (`Plan Trace`), or commercial exports (`DXF` / client ZIP packages)?
2. **Unit of value:** Do interior studios, builders, and real-estate agents prefer **per-seat**, **per-active-shared-project**, or **flat studio tier** pricing, and how many concurrent active client homes do they juggle monthly?
3. **Export vs presentation separation:** Should technical deliverables (`Materials CSV`, `DXF`, `GLB`) remain free in the Pro tier while client-facing hosted links, studio logos, and multi-option comparisons sit on a Studio/Team tier?
4. **AI cost boundary:** When hosted AI fallback (`NVIDIA` / cloud models) is enabled in production, do users expect it bundled inside a flat subscription cap or completely optional (local-rules-only tier at a lower price)?
5. **Regional willingness & billing in EN / RU / UZ markets:** Which payment rails (card, local invoicing, corporate transfers) and billing intervals (monthly vs project pass) remove friction for solo designers and renovation contractors across our three languages?
