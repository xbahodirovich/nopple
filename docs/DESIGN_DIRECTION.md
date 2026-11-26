# Design direction — one memorable view, everything else quiet

Read-only proposal, branch `ui-simplify`. Tokens are drawn from the home materials the
product already ships (plaster, stone, oak finishes in `src/editor/ai.ts`, the ink canvas
of the reference theme) — the UI should feel like the houses it makes.

## Color tokens (5 + 1 derived neutral)

| Token | Hex | From | Role |
|---|---|---|---|
| `--color-plaster` | `#F3EFE6` | Warm white plaster (interior walls) | Light surface, page ground |
| `--color-stone` | `#E6E2D9` | Limestone / Carrara marble | Raised surface, cards, inputs |
| `--color-oak` | `#C4A67E` | Natural oak floor | Secondary accents, selected-state fills, highlights on ink |
| `--color-ink` | `#201A14` | Walnut/dark-oak shadow, near-black | Text on light, dark canvas, headers |
| `--color-sage` | `#4F6457` | Sage plaster — **the accent, not terracotta** | Focus rings, primary buttons, active states, links |
| `--color-muted` | `#6B6459` | Derived: ink over plaster | Secondary text, placeholders (derived neutral, not a brand color) |

**Measured contrast (WCAG):** ink on plaster **15.01:1** · sage on plaster **5.56:1** ·
sage on stone **4.93:1** · plaster on ink **15.01:1** · oak on ink **7.47:1** · white on
sage **6.38:1** · muted on plaster **5.09:1**. All text pairs pass AA (≥4.5:1).
The only failing pair — sage on oak (2.76:1) — is decorative only; never set text in it.
3D-view chrome may invert: plaster/ink on the dark canvas.

## Type — Inter Variable (tested)

The app self-hosts **Inter Variable** (`@fontsource-variable/inter`). Tested in the real
app with a canvas paint comparison against system/serif/monospace fallbacks — Inter
Variable renders **its own letterforms** for every string the UI needs:

| String | Codepoint | Inter Variable |
|---|---|---|
| `oʻ` | U+02BB | own glyphs ✓ |
| `o‘` | U+2018 — **what the i18n dictionary actually uses** (143×) | own glyphs ✓ |
| `ғ`, `қ` | U+0493 / U+049B (Uzbek Cyrillic) | own glyphs ✓ |
| `Ё`, `йж` | Cyrillic | own glyphs ✓ |

Decision: **one family — Inter Variable — for everything** (UI, plans, headings; 400/500/650).
Two rules follow from the test: (1) standardize the Uzbek apostrophe on **U+2018** (the
dictionary is already uniform at 143 uses; U+02BB also renders but mixing both is
inconsistent — normalize to one); (2) drop decorative display fonts from the UI (Anton and
Caveat remain landing-only if wanted; the editor never uses them). Drop the old
`-apple-system` first position so the tested family always wins.

### Type scale (base 16, 1.25 ratio)

| Role | Size/line | Weight | Use |
|---|---|---|---|
| caption | 12/16 | 500 | HUD badges, measurement units |
| body | 14/20 | 450 | panel body, labels |
| input | 16/24 | 450 | prompts, inputs (16 px prevents iOS zoom) |
| title | 20/26 | 600 | panel/section titles |
| page | 28/34 | 600 | page heading (the only large text) |

Sentence case everywhere. No all-caps labels; letter-spacing stays at 0 except
`0.01em` on the caption role.

## Spacing, radius, focus

- **Spacing scale (4 px base):** 4 · 8 · 12 · 16 · 24 · 32 · 48. Panel padding 16,
  canvas gutters 12, control gaps 8, label→field 4.
- **Radius:** 4 (inputs, small buttons) · 8 (buttons, cards) · 12 (panels/bottom sheets) ·
  999 (pills). One value per element class, never mixed inside a component.
- **Focus:** `outline: 2px solid var(--color-sage); outline-offset: 2px;` on every
  interactive element, never `outline: none` — visible on plaster, stone and ink surfaces
  (5.56:1 vs plaster, 6.38:1 equivalent against sage fills use white text + sage ring).
  Focus is also announced by the selection panel opening (the keyboard-selected entity is
  the same selection mouse users make).
- **Borders:** 1px `color-mix(in srgb, var(--color-ink) 14%, transparent)`; no shadows
  except one `0 8px 24px rgb(32 26 20 / .14)` on floating panels (prompt, sheets).
- **Motion:** transforms/opacity only, 150–200 ms ease-out, `@media
  (prefers-reduced-motion: reduce)` disables every non-essential transition (the
  codebase already gates scroll effects this way — keep that discipline).
- **Imagery:** no decorative gradients; no identical card grids (the three finish
  comparisons stay asymmetric: one primary + two secondary tiles); the 3D view is the
  hero — everything around it is plaster-quiet.
- **Copy:** sentence case, plain verbs ("Preview change", "Keep current"), no exclamation
  marks, numbers in digits ("3 bedrooms").
