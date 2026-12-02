# Goal: Nopple v1.1 (fast, simple, professional-ready)

Audience: designers, builders, small developers and agents who present homes to
clients. Product stays local-first, with no account, no new paid services, and no
new dependencies without asking.

## Milestones (do in order; stop at every gate)
A. Performance (branch per fix from docs/PERFORMANCE_AUDIT.md)
   A1 incremental furniture edits (move, rotate, scale, add, remove) with a
      seeded scene-graph consistency test; A2 adaptive quality (SSAO, shadows,
      anti-aliasing lower on weak devices, plus a manual Quality setting);
      A3 draw-call merging and instancing for static geometry; A4 lazy-load the
      3D chunk and baked environment.
   GATE A: report before and after numbers. Human tests on a real phone, merges.
B. Quick features (specs in docs/PLANNER_LESSONS_ROADMAP.md)
   B1 CAD Line Sheet (DXF export), B2 Project Ledger (cost estimate with editable
   local unit prices, exported to CSV and PDF), B3 Open Door (start screen).
   GATE B: human merges, then watches 3 to 5 professionals use the editor.
C. Simpler editor (docs/EDITOR_SIMPLIFICATION.md, docs/DESIGN_DIRECTION.md)
   Merge /editor and /advanced behind a Simple/Advanced switch, contextual side
   panel, one Share and export menu, a More menu, phone bottom sheets, design
   tokens. Do it in small steps, one per commit, screenshots at 390 and 1280 px.
   GATE C after every two steps.
D. Remaining features (roadmap order): Drafting Board, Shelf & Counter Drop,
   Plan Trace phase 1, then Quiet Bench.
E. Three landing pages (floor plan creator, room layout planner, client home
   presenter) in EN, RU, UZ, from the roadmap outlines.

## Not for the agent (the human does these)
Supabase, stored short links, Scene Notes, AI flags, pricing, payment provider,
demo video, pilot interviews, merging, deployment settings.

## Rules
- Work only on the branch I name. Never push, merge, rebase, or rewrite history.
- Never touch .env files, secrets, vercel.json or deployment settings.
- Never edit server/ai.ts, server/ai-guard.ts, server/quota.ts or
  server/generation.ts. Do not enable AI flags.
- Do not change the saved .mopple format or add dependencies without asking.
  Old saved homes and old share links must keep opening.
- Do not copy any competitor's text, images, models, icons, layouts, code or
  feature names. Use our own names and the design tokens in DESIGN_DIRECTION.md.
- One commit per task. Run npm run build, npm test and npm run test:browser:all
  after each. Do not continue while something that passed now fails (check-design
  is a known stale script).
- Performance and visual changes: record before and after numbers and screenshots,
  and report any visible difference, including exported PNG, PDF and ZIP.
- No invented facts (prices, statistics, customers). All new text in EN, RU, UZ.
- Stop after three failed attempts at one problem, or when a task needs an
  account, key, paid service, or a decision from me.
- After every task append to docs/PROGRESS.md (date, task, commit, results, open
  questions), then stop and report. Do not start the next task until I say "next".
