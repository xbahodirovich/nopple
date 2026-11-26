# Editor simplification — one editor, two depths

Read-only proposal, branch `ui-simplify`. Companion to `docs/PERFORMANCE_AUDIT.md`.

## Principles

1. The screen mirrors the flow: **pick a place → say what changes → review**.
2. A **command bar is always visible** (one prompt input + primary actions).
3. A **side panel appears only when something is selected**; no permanent panel furniture.
4. **One Share & export menu** — not five export buttons in three places.
5. Phone uses **bottom sheets with 44 px targets**.
6. Nothing is deleted from the product: "Remove" below means *removed from the default
   surface*, folded into menus or dropped only where two controls do the same job.

## Control inventory

### `/editor` (residence page)

| Control | Where | Category |
|---|---|---|
| View tabs Plan / Split / 3D | workspace top | **Always visible** |
| Level tabs (All floors, per floor) | workspace top | **Always visible** |
| Plan style tabs (Architectural / Furnished) | plan pane | **Contextual to selection** of the plan view |
| Reset camera | canvas caption | **Always visible** (HUD) |
| Prompt: "What would you like to change?" + Preview change | brief panel | **Always visible** (command bar) |
| Target picker (room/object dropdown) | brief panel | **Remove** — direct selection in plan/3D replaces it; keep for keyboard users inside the command bar |
| Selected title + edit form | brief panel | **Contextual to selection** |
| Undo change | brief panel | **Always visible** (command bar) |
| "Your brief" facts (area/levels/bedrooms/baths) | brief panel | **Behind More** (project info) |
| "Local edits · AI not connected" note | brief panel | **Remove** (status belongs in the command bar, only when relevant) |
| AI setup dialog + button | stage header | **Remove** from surface (stale copy; server-side config) |
| Share (header) + Share home (delivery) | header + delivery | **Merge** → one Share & export menu |
| Export (header, project file) + Project file + Floor plans + Room view (delivery) | 3 places | **Merge** → one Share & export menu |
| Properties panel (Room / Material / View tabs) | right side | **Contextual to selection** |
| Sunlight slider | comparison header | **Behind More** (Light menu) |
| Finish comparisons (Warm oak / Light stone / Evening light) | comparison section | **Behind More** (Finishes) |
| Measurements (Dimensions & schedules, CSV) | below stage | **Behind More** (measure icon) |
| Open full editor link | brief panel | **Remove** once the editors merge |
| Selection editor (floating form) | canvas overlay | **Contextual to selection** |

### `/advanced` (Studio)

| Control | Where | Category |
|---|---|---|
| Project name input, save indicator | top bar | **Always visible** |
| View tabs 2D / Split / 3D | top bar | **Always visible** |
| Undo / Redo | top bar | **Always visible** |
| My homes | top bar | **Behind More** |
| Import / Export `.mopple` | top bar icons | **Behind More** (Share & export menu) |
| Solar button + full solar panel (time/date sliders, presets, heliodon, metrics) | top bar + overlay | **Behind More** (Light) |
| Layers toggle + add-furniture palette | tools row | **Contextual to selection** (add) / **Behind More** (list) |
| Properties toggle + panel (transform, materials, delete) | tools row | **Contextual to selection** |
| Plan floor select | tools row | **Always visible** (when floors > 1) |
| New home (brief dialog, multi-step) | tools row | **Behind More** (first-run + New) |
| Compare finishes dialog | tools row | **Behind More** (Finishes) |
| Export home (ZIP), Plan PNG, Plan PDF, 3D image | tools row ×4 | **Merge** → one Share & export menu |
| Versions dialog | tools row | **Behind More** |
| Share | tools row | **Merge** → Share & export menu |
| Render plan / Render gallery (capture, export viewpoints) | AI bar chips | **Behind More** (Camera) |
| House brief chip | AI bar | **Behind More** (New) |
| 5 prompt chips + prompt input + Preview | AI bar | Prompt input **Always visible**; chips **Remove** (first-run hints instead) |
| Architecture controls: 3D view select, Level select, Dimensions checkbox | pane overlay | **Contextual to selection** of the 3D view |
| Measurement schedule (filter, CSV, row→select) | pane overlay | **Behind More** (measure icon) |
| Selection editor (floating form) | viewport overlay | **Contextual to selection** |
| Materials CSV / PDF buttons | properties panel | **Merge** → Share & export menu |
| About local previews / AI settings modal | properties panel | **Remove** from surface |
| History/versions rows, gallery tabs, lightbox, delivery dialogs | dialogs | **Contextual** (open state only) |
| Hidden `btn-ai-settings` icon button | top bar | **Remove** |

## Merged editor

One route serves both depths. The difference is a **Simple/Advanced switch** in the
command bar: Simple hides everything except the flow; Advanced reveals the current
Studio panels exactly where they are today.

- **Command bar (always visible, bottom on phone, top on desktop):** selection status ·
  prompt input · Preview · Undo · [More ▾].
- **[More ▾]** contains, in order: New home, Finishes, Light (sun/solar), Measurements,
  Versions, Camera renders, Share & export (ZIP, PNG, PDF, 3D image, `.mopple`, link),
  My homes, Settings (language, Simple/Advanced).
- **Side panel (only for a selection):** identity, transform, finishes, delete —
  the union of today's properties panel and selection editor, one place.
- **Canvas HUD (always):** view tabs, floor picker, camera reset, dimensions toggle.

```
DESKTOP — Simple (default)
┌────────────────────────────────────────────────────────────────┐
│ Nopple            Plan | Split | 3D      Floor: All ▾   ☰ More │
├─────────────────────────────────────────────────────┬──────────┤
│                                                     │ Selection│
│                                                     │  Sofa    │
│              3D VIEW (the one memorable element)    │ Finish ▾ │
│         (dimensions toggle · reset camera HUD)      │ Size     │
│                                                     │ Delete   │
│                                                     │          │
├─────────────────────────────────────────────────────┴──────────┤
│ Selected: Sofa ▸ [ make it blue__________________ ] Preview ↺  │
└────────────────────────────────────────────────────────────────┘

DESKTOP — Advanced (switch on)
┌────────────────────────────────────────────────────────────────┐
│ Nopple  Untitled ▾   Plan|Split|3D   Undo Redo   ☰ More  ●Saved│
├──────────┬──────────────────────────────────────────┬──────────┤
│ Layers   │  [architecture controls] [measurements]  │ Properties│
│ + Chair  │                                          │ (context)│
│ + Sofa   │              3D / PLAN VIEW              │          │
│ …        │                                          │          │
├──────────┴──────────────────────────────────────────┴──────────┤
│ Selected: Sofa ▸ [ make it blue__________________ ] Preview ↺  │
└────────────────────────────────────────────────────────────────┘

PHONE (390 px) — Simple
┌──────────────────────┐
│ Nopple        ☰ More │
│ ┌──────────────────┐ │
│ │                  │ │
│ │     3D VIEW      │ │  ← pinch/orbit; HUD: view ▾ floor ▾ ⟲
│ │                  │ │
│ └──────────────────┘ │
│ ▸ Measurements       │ ← bottom sheet, closed
│ ▸ Finishes · Light   │
├──────────────────────┤
│ Selected: Sofa    ✕  │ ← bottom sheet, 44 px rows
│ [ make it blue____ ] │
│ [ Preview ]  [ Undo ]│
└──────────────────────┘
Every sheet: drag handle, 44 px minimum row height, one column.
```

## First-run flow

1. **Open `/editor`** → the furnished courtyard home loads in 3D, Simple depth,
   a one-line coach mark over the canvas: *"Drag to orbit. Tap anything to change it."*
   (dismissed on first selection, remembered locally).
2. **Tap the sofa** → side panel (desktop) / bottom sheet (phone) opens: *Sofa —
   describe a change or pick a finish.* The command bar is prefilled with
   `make it blue` as placeholder, not text.
3. **Preview** → before/after review with Apply / Keep (unchanged from today —
   preview/apply/undo stays the safety model).
4. **No selection + prompt** → the command bar still answers ("Select a room, wall, or
   object first" when the command needs one) — local commands work without a selection.
5. **First change saved** → the save indicator appears; no account, no AI setup, no
   export choice until the user opens [More ▾] → Share & export.
6. **Advanced switch** discovered only inside [More ▾] → Settings, one tap, persisted.
