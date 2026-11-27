# Design direction — ink on parchment, one memorable view

Revision 2, branch `ui-simplify`. Adopts the approved reference system (warm parchment
canvas, white cards, nested stone, hairline borders, editorial restraint) with the
substitutions required for Nopple, each justified below: our sage accent instead of the
reference's clay orange, open fonts instead of the reference's proprietary pair, and
functional state colors the reference intentionally omits. No brand names, logos, or
proprietary fonts are copied; token names are generic.

## Principles

1. **One memorable element: the 3D view.** It is the only large dark surface on the
   page. Everything else is quiet parchment, white paper and hairlines.
2. **Ink on paper, not pixels on glass.** Flat surfaces, hairline borders, generous
   spacing, restrained weights. Shadow appears only on hover or for floating layers,
   always at low opacity.
3. **Hierarchy through size and weight, never through extra color.** Sans weights stop
   at 580; the serif is weight 400.
4. **State colors are for state** — selection, error, success, warning — never for
   decoration, never for button fills.
5. No decorative gradients, no identical card grids, no all-caps labels, sentence-case
   plain copy, keyboard focus always visible, reduced motion respected.

## Surfaces (the paper progression)

| Level | Token | Value | Purpose |
|---|---|---|---|
| 1 | `--color-canvas` | `#f8f8f6` | Page canvas, nav, secondary bands |
| 2 | `--color-card` | `#ffffff` | Elevated cards, primary content surfaces |
| 3 | `--color-stone` | `#efeeeb` | Nested surfaces: inputs, table headers, wells inside cards |
| 4 | `--color-ink` | `#121212` | Text, the 3D viewport frame, primary button fill, footer band |

Flat surfaces; hairline borders `1px #e7e6e1` (inside light surfaces) or `#b7b7b5`
(alone on the canvas). Radii: **8** px controls (buttons, inputs, nav) · **16** px
nested cards and panels · **24** px elevated cards and bottom sheets. Shadows —
`0 4px 20px rgba(0,0,0,.04)` on hover, `0 4px 24px rgba(32,26,20,.10)` for floating
layers (command bar, sheets, dialogs); never on resting cards.

## Text colors (measured)

| Token | Value | Role | parchment | white | stone |
|---|---|---|---|---|---|
| `--color-ink` | `#121212` | Primary text, headings | **17.62:1** | **18.73:1** | **16.15:1** |
| `--color-text-secondary` | `#373734` | Secondary text, button/nav labels | **11.23:1** | **11.94:1** | **10.29:1** |
| `--color-text-muted` | `#6d6b65` | Muted helper text, captions, placeholders | **5.01:1** | **5.33:1** | **4.59:1** |

**Darkening applied:** the reference's muted gray `#7b7974` measures **4.09:1** on
parchment, **4.35:1** on white and **3.75:1** on nested stone — under the 4.5:1
small-text threshold on every surface. Muted is therefore darkened to `#6d6b65`
(warm gray, same hue family): **5.01 / 5.33 / 4.59:1** — compliant everywhere.
Hairlines (`#e7e6e1`, `#b7b7b5`) are borders, never text.

## Accent — sage `#4F6457` (kept, used sparingly)

The reference's single chromatic breath is clay orange; **Nopple keeps sage**
`#4F6457` instead. Justification: sage is already the product's material accent (the
sage-plaster finish ships in the app), it keeps the editor's error red and the warm
oak/walnut palette clearly separated (orange would collide with both), and it preserves
continuity with the existing UI. Role is identical to the reference's accent discipline:
a signature, not a flood — **focus rings, selection highlight, active states, small
marks. Never a button fill** (the reference's own rule; primary actions stay ink).
Measured: sage on parchment **6.0:1**, on white **6.38:1**, on stone **5.5:1**;
white text on a sage fill **6.38:1** (AA for any use it might earn).

## Functional state colors (justified addition)

The reference is warm-monochrome and pushes status into warm-gray badges. A design tool
must communicate *what changed and what is selected* unambiguously, so four state
colors are added — measured, and used **only for state** (never decoration, never
brand, never button fills except the filled toast edge):

| Token | Value | Use | parchment | white | stone | fill + text |
|---|---|---|---|---|---|---|
| `--state-selection` | `#4F6457` | selection ring/outline; tint fill `#E4EAE5` | 6.0:1 | 6.38:1 | 5.5:1 | ink on `#E4EAE5` **15.34:1** |
| `--state-error` | `#B3261E` | error text + filled chip | 6.15:1 | 6.54:1 | 5.63:1 | white on fill **6.54:1** |
| `--state-success` | `#2F6B46` | success text + filled chip | 5.96:1 | 6.34:1 | 5.46:1 | white on fill **6.34:1** |
| `--state-warning` | `#8A5C00` | warning text; tint fill `#F3E8CE` | 5.47:1 | 5.81:1 | 5.01:1 | white on fill **5.81:1**; ink on tint **15.38:1** |

Anti-pattern to avoid (measured): ink text directly on the amber fill is **2.96:1** —
warning fills use white text or the tint + ink.

## Fonts — tested

| Role | Font | Where | Test |
|---|---|---|---|
| Interface (everything in the editor) | **Inter Variable** (self-hosted, already shipped) | all UI | canvas paint-test in the app: own letterforms for `oʻ` U+02BB, `o‘` U+2018, `ғ` U+0493, `қ` U+049B, `Ё`, `Йж` — no fallback detected |
| Marketing headlines only | **Source Serif 4** (open, SIL OFL — replaces the reference's proprietary serif) | landing page and marketing headings; **the editor never loads it** | canvas paint-test with latin + cyrillic + cyrillic-ext subsets (400/600): own letterforms for `oʻ` U+02BB, `gʻ`, `o‘` U+2018, `ғ`, `қ`, `Ё`, `Йж` — all pass. Lora verified as the backup candidate (same results). Subset sizes: 20–22 kB latin, 14–15 kB cyrillic, 7–13 kB cyrillic-ext |

Rules inherited from the reference, kept: the serif appears only at 24 px and 30 px,
weight 400, line-height 1.2–1.33 — headlines whisper authority through typographic
contrast; the sans carries 11–16 px at weights **400–580** (never 700); hierarchy is
size and weight, not color. Links are typography: graphite → ink on hover, underlined,
no chromatic link color.

### Type scale

| Role | Family | Size/line | Weight |
|---|---|---|---|
| caption | sans | 11/16 | 500 |
| body | sans | 14/21 | 400 |
| input | sans | 16/24 | 450 |
| emphasis / buttons | sans | 15/20 | 500–580 |
| heading-sm | **serif** | 24/32 | 400 |
| heading | **serif** | 30/36 | 400 |

## Spacing, layout

Base unit **8 px**; scale 8 · 16 · 24 · 32 · 40 · 64 · 80. Page max-width **1200 px**;
section gap **64–80 px**; card padding **32 px**; element gap **8–12 px**. Phone:
same scale, cards pad 16, section gap 40.

## The 3D viewport in the quiet chrome

- The viewport is an **ink panel**: radius **16 px**, hairline border `#e7e6e1`,
  inset on the parchment canvas — the only dark rectangle on the page, so the render
  reads as the artifact being worked on.
- **Scene background matches the frame:** renderer clear color `#121212` (today's
  `#0a0d0c`/`#010202` are colder and slightly darker than the chrome, which reads as a
  seam) — canvas and chrome become one material; no gradient sky, no vignette.
- **Selection color in-scene:** sage `#4F6457` outline/ring (replaces the mint ring);
  on the dark ground it reads clearly, and it matches the DOM selection tint used in
  panels (`#E4EAE5`).
- **Panel surfaces floating over the viewport** (command bar, sheets, dialogs): white
  `#ffffff`, radius 16 (24 for bottom sheets), hairline border, floating shadow
  `0 4px 24px rgba(32,26,20,.10)`.
- **HUD text on ink:** parchment `#f8f8f6` (17.62:1) for primary readouts, oak
  `#C4A67E` (8.12:1) for secondary values; state colors keep their measured values.

## Components (token values)

| Component | Tokens |
|---|---|
| **Primary dark button** | bg `--color-ink` #121212 · text `#f8f8f6` (17.62:1) · radius 8 · padding 8/20 · 15px sans w500 · hover: bg `#2a2a28` + `--shadow-hover` `0 4px 20px rgba(0,0,0,.04)` |
| **Secondary button** | bg `--color-card` #ffffff · text ink · border hairline `#e7e6e1` · radius 8 · padding 8/20 · 15px w500 · hover: shadow-hover + border `#b7b7b5` |
| **Ghost / nav button** | transparent · text `#373734` (11.23:1) · radius 8 · padding 8/16 · 15px w500 · hover: text ink, bg stone |
| **Input** | bg white (or transparent on stone) · border 1px `#b7b7b5` · radius 8 · height 40 · 16px sans w450 · placeholder muted `#6d6b65` (5.33:1) · focus: 2px sage outline, offset 2, border sage · error: border `#B3261E` + message text `#B3261E` (6.54:1) |
| **Panel** (side panel / dialogs) | bg white · radius 16 · border hairline · padding 24 · title serif? **no** — panel titles are sans 16 w580; serif stays on marketing pages |
| **Card** | elevated: white, radius 24, padding 32, no shadow at rest · nested: stone, radius 16, padding 24, flat |
| **Toast** | white card · radius 12 · hairline border · 3px left edge in the state color (error/success/warning) · text ink 14px · shadow floating · 5 s minimum + manual close |
| **Command bar** | sticky · bg white · radius 16 (desktop, floats on canvas) / top-corners 24 (phone sheet) · hairline border · floating shadow · contains: selection status (sage tint `#E4EAE5` pill, graphite text 9.78:1), prompt input, Preview (primary dark), Undo (ghost) |
| **Apply / Keep / Undo bar** | appears with every preview · white card, radius 16 · **Apply** = primary dark button · **Keep** = secondary button · **Undo** = ghost text button · destructive delete = error text `#B3261E` (6.54:1) |
| **Status badge** | stone tint, radius 8, 11–12px w500, graphite text (10.29:1) — state badges may use the state tint + state text per the table above |

## Do / Don't

**Do** keep the canvas parchment (never pure white for large areas) · set marketing
headlines in the serif 400 at 24/30 px · pair white cards with stone wells for the
layered-paper effect · keep every state color in its state · measure contrast whenever
a token changes · let the 3D view carry the drama.

**Don't** fill buttons with sage or any state color · use gradients, glow, or glass ·
shout at weight 700+ · put text on sage-on-oak or ink-on-amber pairs (measured
2.76:1 / 2.96:1) · introduce a second chromatic accent · remove focus outlines ·
animate anything without purpose or without the reduced-motion guard.
