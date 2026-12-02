import { createMeasurementPanel } from './measurement-panel.ts';
import { initLanguage, normalizeLocalPrompt } from '../i18n/index.ts';
import '../design-v2-tokens.css';
import './editor.css';
import './studio.css';
import './residence.css';
import './courtyard-theme.css';
import '../reference-theme.css';
import { mountCadWorkstation, renderCadWorkstationHtml, type CadWorkstationHandle } from './cad-workstation.ts';
import { createArchitecturalPlan } from './architectural-plan.ts';
import { createSelectionEditor } from './selection-editor.ts';
import { escapeHtml } from './ui.ts';
import { createCourtyardResidence } from '../project/courtyard.ts';
import { MoppleProjectEngine } from '../project/engine.ts';
import { Canvas3D } from './canvas3d.ts';
import { bindQualitySelect } from './quality.ts';
import type { SelectedEntity, SelectionAnchor } from './canvas2d.ts';
import { finishOptions, finishVariant } from '../project/finishes.ts';
import { previewSelectionEdit } from '../project/selection-preview.ts';
import { applyDesignPreview, previewEditWithAi, type DesignPreview } from '../project/preview.ts';
import { aiPatchLoggingFlagEnabled, hasAiLoggingConsent, recordAiPatchDecision, setAiLoggingConsent, trackUserEditsAfterAiPatch } from '../project/ai-patch-log.ts';
import { aiFallbackClientEnabled } from './ai.ts';
import { aiStateMessage, aiThinkingLabel, aiCancelLabel } from './ai-status.ts';
import { polygonArea, roomPolygon } from '../project/geometry.ts';
import { shareHome, localHomes, saveHome } from '../alpha/projects.ts';
import { planCanvas } from '../alpha/exporters.ts';
import type { MoppleInteriorObject } from '../project/schema.ts';

const routeParams = new URLSearchParams(location.search);
const homeId = routeParams.get('home');
const key = homeId
  ? 'mopple_draft_' + homeId
  : routeParams.get('source') === 'editor'
    ? 'mopple_editor_project'
    : 'mopple_courtyard_studio_v1';
let initial = (homeId ? localHomes().find(h => h.id === homeId)?.model : undefined) ?? createCourtyardResidence();
try {
  const saved = localStorage.getItem(key);
  if (saved) initial = new MoppleProjectEngine(JSON.parse(saved)).getSnapshot();
} catch {
  /* A broken local draft must not prevent opening the studio. */
}

const engine = new MoppleProjectEngine(initial);
const $ = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const icon = (path: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
const arrow = icon('m9 5 7 7-7 7');

const catalogItems: { kind: MoppleInteriorObject['kind']; label: string; svg: string }[] = [
  { kind: 'sofa', label: 'Sofa', svg: 'M4 11V8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v3M2 11h20v5H2zM4 16v2M20 16v2' },
  { kind: 'bed', label: 'Bed', svg: 'M3 7v11M21 7v11M3 13h18M5 10h6M13 10h6M3 18h18' },
  { kind: 'table', label: 'Dining table', svg: 'M3 9h18v2H3zM6 11v7M18 11v7' },
  { kind: 'chair', label: 'Chair', svg: 'M7 4v8h10V4M7 12v7M17 12v7' },
  { kind: 'cabinet', label: 'Cabinet', svg: 'M4 4h16v14H4zM12 4v14M7 18v2M17 18v2' },
  { kind: 'lamp', label: 'Floor lamp', svg: 'M8 8l2-4h4l2 4H8zM12 8v11M9 19h6' },
  { kind: 'decoration', label: 'Indoor plant', svg: 'M12 21v-7M12 14c-3 0-5-2-5-5 3 0 5 2 5 5zM12 12c3 0 5-2 5-5-3 0-5 2-5 5zM9 21h6' },
  { kind: 'appliance', label: 'Appliance', svg: 'M5 3h14v18H5zM5 9h14M9 6h.01M12 6h.01' },
];

$('#residence').innerHTML = `
<header class="planner-topbar">
  <div class="topbar-left">
    <a class="brand-word" href="/">Nopple</a>
    <span class="topbar-sep" aria-hidden="true">/</span>
    <span class="home-name" id="home-title-badge">${escapeHtml(initial.project.name)}</span>
    <span id="save-status" role="status">Saved locally</span>
  </div>

  <div class="topbar-center">
    <nav class="view-tabs" aria-label="Design view">
      <button type="button" data-view="plan" aria-pressed="false">Plan</button>
      <button type="button" data-view="split" aria-pressed="true">Split</button>
      <button type="button" data-view="model" aria-pressed="false">3D</button>
    </nav>
    <div class="level-tabs" role="group" aria-label="Visible level">
      <button type="button" data-floor="" aria-pressed="true">All levels</button>
      ${initial.building.floors.map(f => `<button type="button" data-floor="${escapeHtml(f.id)}" aria-pressed="false">${escapeHtml(f.name)}</button>`).join('')}
    </div>
  </div>

  <div class="topbar-right">
    <button type="button" id="undo" class="icon-pill" disabled title="Undo change">${icon('M9 5 4 10l5 5 M4 10h9a6 6 0 0 1 0 12')}<span>Undo</span></button>
    <div class="mode-switch" role="group" aria-label="Workspace mode">
      <button type="button" class="mode-btn" id="mode-simple-btn" data-workspace-mode="simple" aria-pressed="true">Simple</button>
      <button type="button" class="mode-btn advanced-link" id="mode-cad-btn" data-workspace-mode="cad" aria-pressed="false" title="Switch in-place to Pro CAD Workstation">Pro CAD</button>
    </div>

    <div class="menu-anchor">
      <button type="button" id="share-export-toggle" class="primary-outline" aria-expanded="false" aria-controls="share-export-menu">Share & export ▾</button>
      <div class="popover-menu" id="share-export-menu" hidden>
        <div class="popover-preview">
          <div class="exterior-image"><img id="exterior" alt="The residence exterior"><span>Rendering exterior…</span><button type="button" class="card-refresh" hidden aria-label="Out of date · Click to refresh"><span>Out of date</span><small>Refresh</small></button></div>
        </div>
        <button type="button" class="primary-menu-btn" data-action="share">${icon('M12 16V3m-4 4 4-4 4 4 M5 11v10h14V11')}Share home</button>
        <button type="button" data-action="plan">${icon('M6 3h8l4 4v14H6z M14 3v5h4 M9 12h6 M9 16h6')}Floor plans ${arrow}</button>
        <button type="button" data-action="room">${icon('M3 3h18v18H3z M3 16l6-6 5 5 3-3 4 4')}Room view ${arrow}</button>
        <button type="button" data-action="project">${icon('M3 5h7l2 3h9v13H3z')}Project file ${arrow}</button>
      </div>
    </div>

    <div class="menu-anchor">
      <button type="button" id="more-menu-toggle" aria-expanded="false" aria-controls="more-menu">More ▾</button>
      <div class="popover-menu popover-menu-narrow" id="more-menu" hidden>
        <a href="/homes" class="menu-link">${icon('M3 10 12 3l9 7v10H3Z M9 20v-7h6v7')}My homes</a>
        <button type="button" id="open-measures-btn">${icon('M3 7h18v10H3Z M7 7v5 M11 7v3 M15 7v5')}Dimensions & schedules</button>
        <button type="button" id="ai-setup">${icon('M12 3v3M12 18v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M3 12h3M18 12h3')}AI setup</button>
        <div class="menu-divider"></div>
        <div class="menu-section-facts">
          <strong>Your brief</strong>
          <dl id="brief-facts"></dl>
        </div>
      </div>
    </div>
  </div>
</header>

<section class="design-stage" aria-labelledby="design-title">
  <h1 id="design-title" class="sr-only">A home, in the making.</h1>
  <div class="planner-shell">
    <!-- Left Planner 5D Icon Rail -->
    <nav class="planner-rail" aria-label="Editor tools">
      <button type="button" class="rail-btn" data-rail="furnish" aria-pressed="true">
        ${icon('M4 11V8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v3M2 11h20v5H2zM4 16v2M20 16v2')}
        <span>Furnish</span>
      </button>
      <button type="button" class="rail-btn" data-rail="finishes" aria-pressed="false">
        ${icon('M12 3a9 9 0 1 0 9 9c0-1.5-1-2.5-2.5-2.5h-2A1.5 1.5 0 0 1 15 8V6a3 3 0 0 0-3-3Z')}
        <span>Finishes</span>
      </button>
      <button type="button" class="rail-btn" data-rail="rooms" aria-pressed="false">
        ${icon('M3 3h18v18H3zM3 11h10M13 3v18')}
        <span>Plan</span>
      </button>
      <button type="button" class="rail-btn" data-rail="prompt" aria-pressed="false">
        ${icon('M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4')}
        <span>Edit</span>
      </button>
      <button type="button" class="rail-collapse" id="rail-collapse-btn" aria-label="Collapse side drawer" title="Toggle panel">
        ${icon('M15 18l-6-6 6-6')}
      </button>
    </nav>

    <!-- Collapsible Left Catalog / Finishes / Edit Drawer -->
    <aside class="planner-drawer" id="planner-drawer" aria-label="Tool drawer">
      <section class="drawer-pane" data-drawer-pane="furnish">
        <header class="drawer-head">
          <h2>Add furniture</h2>
          <p>Click an item to drop it into the active room.</p>
        </header>
        <div class="catalog-grid">
          ${catalogItems
            .map(
              item => `<button type="button" class="catalog-card" data-catalog-add="${item.kind}">
                <span class="catalog-icon">${icon(item.svg)}</span>
                <span>${item.label}</span>
              </button>`,
            )
            .join('')}
        </div>
        <p id="catalog-status" class="drawer-status" role="status"></p>
      </section>

      <section class="drawer-pane" data-drawer-pane="finishes" hidden>
        <header class="drawer-head">
          <h2 id="compare-title">Find your finish.</h2>
          <label class="sun-control">
            ${icon('M12 3V1 M12 23v-2 M3 12H1 M23 12h-2 M5 5 3 3 M21 21l-2-2 M5 19l-2 2 M21 3l-2 2 M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0')}
            <span>Sunlight</span>
            <input id="sunlight" type="range" min="10" max="75" value="48" aria-label="Sun elevation">
          </label>
        </header>
        <div class="options">
          ${finishOptions
            .map(
              (f, i) => `<div class="finish-card">
                <button type="button" class="finish" data-finish="${f.id}" aria-pressed="${i === 0}">
                  <span class="render-placeholder"><img id="finish-${f.id}" alt="${f.name} living room"><span>Rendering room…</span></span>
                  <span class="finish-label"><i style="background:${f.color}"></i>${f.name}<span class="radio"></span></span>
                </button>
                <button type="button" class="card-refresh" hidden aria-label="Out of date · Click to refresh"><span>Out of date</span><small>Refresh</small></button>
              </div>`,
            )
            .join('')}
        </div>
      </section>

      <section class="drawer-pane" data-drawer-pane="rooms" hidden>
        <header class="drawer-head">
          <h2>Plan & Rooms</h2>
          <p>Select any room or item on the canvas, or pick below.</p>
        </header>
        <div class="drawer-group">
          <label class="target-label" for="target-picker">Select a room or item</label>
          <select id="target-picker" aria-label="Select a room or item"></select>
        </div>
        <div class="drawer-group">
          <span class="target-label">Plan style</span>
          <div class="plan-style-tabs" aria-label="Plan style">
            <button type="button" data-plan-style="architectural" aria-pressed="true">Architectural</button>
            <button type="button" data-plan-style="furnished" aria-pressed="false">Furnished</button>
          </div>
        </div>
        <button type="button" class="drawer-action-btn" id="drawer-open-measures">${icon('M3 7h18v10H3Z M7 7v5 M11 7v3 M15 7v5')}Open measurement schedule ${arrow}</button>
      </section>

      <section class="drawer-pane" data-drawer-pane="prompt" hidden>
        <header class="drawer-head">
          <h2>Shape the details</h2>
          <div id="selected-title" class="selected-pill">Living room</div>
        </header>
        <form id="edit-form">
          <label for="request">What would you like to change?</label>
          <textarea id="request" rows="3" placeholder="Make the sofa olive green"></textarea>
          <button class="primary-outline" type="submit">Preview change ${arrow}</button>
        </form>
        <div id="edit-progress" class="selection-progress" hidden role="status" aria-live="polite">
          <span class="progress-dots" aria-hidden="true"><span></span><span></span><span></span></span>
          <span id="edit-progress-text">Thinking…</span>
        </div>
        <p class="local-note">Local edits · AI not connected</p>
        <p id="edit-status" role="status"></p>
      </section>
    </aside>

    <!-- Main 2D / 3D Canvas Stage -->
    <div class="model-workspace" data-view="split">
      <div id="plan-view" aria-label="Floor plan">
        <div class="plan-style-tabs plan-style-floating" aria-label="Plan style">
          <button type="button" data-plan-style="architectural" aria-pressed="true">Architectural</button>
          <button type="button" data-plan-style="furnished" aria-pressed="false">Furnished</button>
        </div>
        <div id="architecture-plan"></div>
        <div id="furnished-plan" hidden></div>
      </div>
      <div id="model-view" aria-label="Interactive courtyard house"></div>

      <div class="model-caption">
        <span>Drag to orbit · Scroll to zoom</span>
        <span id="render-status" role="status"></span>
        <label class="quality-control">
          <span>Quality</span>
          <select id="quality-mode" aria-label="3D quality">
            <option value="auto">Auto</option>
            <option value="high">High</option>
            <option value="low">Low</option>
          </select>
        </label>
        <button type="button" id="reset-camera" aria-label="Reset camera">${icon('M4 10a8 8 0 1 1 1 9 M4 4v6h6')}</button>
      </div>
    </div>

    <!-- Contextual Selection Inspector (right panel on desktop, bottom card on mobile) -->
    <aside class="properties" aria-label="Properties">
      <div class="prop-header-card">
        <div class="room-thumb-frame">
          <img id="room-thumbnail" alt="Current living room rendering">
          <button type="button" class="card-refresh card-refresh-compact" hidden aria-label="Out of date · Click to refresh"><span>Out of date</span><small>Refresh</small></button>
        </div>
        <div>
          <span class="prop-eyebrow">Properties</span>
          <h3 id="property-name">Living room</h3>
        </div>
      </div>
      <div class="property-tabs">
        <button type="button" data-property="room" aria-pressed="true">Room</button>
        <button type="button" data-property="material" aria-pressed="false">Material</button>
        <button type="button" data-property="view" aria-pressed="false">View</button>
      </div>
      <div id="property-content"></div>
      <div id="quick-object-actions" class="quick-object-actions" hidden>
        <button type="button" id="quick-rotate-45">Rotate +45°</button>
        <button type="button" id="quick-delete-item" class="danger-outline">Remove</button>
      </div>
    </aside>
  </div>
</section>
<div id="cad-workstation-host" hidden></div>

<dialog id="measures-dialog" class="measures-dialog" aria-labelledby="measure-title">
  <header class="measures-dialog-head">
    <span>Dimensions & schedules</span>
    <button type="button" id="close-measures" aria-label="Close dimensions">Close</button>
  </header>
  <div id="measures-slot"></div>
</dialog>

<dialog id="review">
  <header><h2>Review your change</h2><button type="button" id="close-review" aria-label="Close preview">×</button></header>
  <img id="review-image" alt="Proposed design change">
  <p id="review-description"></p>
  <ul id="review-changes" class="review-changes" hidden></ul>
  <p id="review-notice" class="review-notice" hidden></p>
  <footer><button type="button" id="discard">Keep current</button><button type="button" class="primary" id="apply">Apply change</button></footer>
</dialog>

<dialog id="share-dialog">
  <header><h2>Share your home</h2><button type="button" id="close-share" aria-label="Close sharing">×</button></header>
  <p>Anyone with this link can view this snapshot. The link cannot be revoked.</p>
  <label for="share-address">Share address</label>
  <input id="share-address" readonly>
  <button type="button" id="copy-link" class="primary">Copy link</button>
  <p id="share-status" role="status"></p>
</dialog>
`;

let selection: SelectedEntity = {
  type: 'room',
  id: initial.building.rooms.find(r => r.type === 'living_room')?.id ?? initial.building.rooms[0].id,
};
let pending: DesignPreview | undefined;
let propertyTab = 'room';
let thumbnailRoom = 'living';
const MAX_VIEW_CACHE_BYTES = 20 * 1024 * 1024;
type CachedView = { url: string; bytes: number };
const viewCache = new Map<string, CachedView>();
const retiredBlobUrls = new Set<string>();
let viewCacheBytes = 0;
let roomThumbRevision = -1;

const activePreviewUrls = () =>
  new Set(
    ['#room-thumbnail', '#exterior', ...finishOptions.map(f => `#finish-${f.id}`)]
      .map(s => document.querySelector<HTMLImageElement>(s)?.src)
      .filter((s): s is string => Boolean(s)),
  );

const sweepRetiredUrls = () => {
  const active = activePreviewUrls();
  for (const url of retiredBlobUrls) {
    if (!active.has(url)) {
      URL.revokeObjectURL(url);
      retiredBlobUrls.delete(url);
    }
  }
};

const dataUrlToBlob = (dataUrl: string) => {
  const comma = dataUrl.indexOf(',');
  if (comma === -1) return new Blob([dataUrl], { type: 'text/plain' });
  const mime = dataUrl.slice(0, comma).match(/data:([^;]+)/)?.[1] ?? 'image/png';
  const raw = atob(dataUrl.slice(comma + 1));
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return new Blob([bytes], { type: mime });
};

const captureCached = (revision: number, slot: string, render: () => string) => {
  const cacheKey = `${revision}:${slot}`;
  const hit = viewCache.get(cacheKey);
  if (hit) return hit.url;
  const blob = dataUrlToBlob(render());
  const url = URL.createObjectURL(blob);
  const bytes = blob.size;
  if (bytes <= MAX_VIEW_CACHE_BYTES) {
    while (viewCache.size > 0 && viewCacheBytes + bytes > MAX_VIEW_CACHE_BYTES) {
      const oldest = viewCache.keys().next().value;
      if (oldest === undefined) break;
      const evicted = viewCache.get(oldest)!;
      viewCache.delete(oldest);
      viewCacheBytes -= evicted.bytes;
      if (evicted.url.startsWith('blob:')) retiredBlobUrls.add(evicted.url);
    }
    viewCache.set(cacheKey, { url, bytes });
    viewCacheBytes += bytes;
  } else if (url.startsWith('blob:')) {
    retiredBlobUrls.add(url);
  }
  return url;
};

const setRoomThumbStale = (stale: boolean) => {
  const frameEl = $('.room-thumb-frame');
  const btn = $<HTMLButtonElement>('.room-thumb-frame .card-refresh');
  const hasImg = $<HTMLImageElement>('#room-thumbnail').hasAttribute('src');
  frameEl.classList.toggle('stale', stale && hasImg);
  btn.hidden = !(stale && hasImg);
};

const scheduleIdle = () =>
  new Promise<void>(resolve => {
    const ric = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number })
      .requestIdleCallback;
    if (ric) ric(() => resolve(), { timeout: 400 });
    else setTimeout(resolve, 16);
  });

const select = (entity: SelectedEntity | null, anchor?: SelectionAnchor) => {
  if (!entity) return;
  selection = entity;
  model.setSelection(entity);
  plan.setSelection(entity);
  architecturePlan.setSelection(entity);
  selectionEditor.setSelection(entity, anchor);
  updateProperties();
  const room = selectedRoom();
  if (thumbnailRoom !== room.id || roomThumbRevision !== engine.revision) {
    thumbnailRoom = room.id;
    const img = $<HTMLImageElement>('#room-thumbnail');
    const cached = viewCache.get(`${engine.revision}:thumb:${room.id}`);
    if (cached) {
      img.onload = sweepRetiredUrls;
      img.src = cached.url;
      roomThumbRevision = engine.revision;
      setRoomThumbStale(false);
      return;
    }
    img.removeAttribute('src');
    img.alt = `${room.name} room view`;
    setRoomThumbStale(false);
    const rev = engine.revision;
    requestAnimationFrame(() => {
      try {
        if (thumbnailRoom !== room.id || engine.revision !== rev) return;
        img.onload = sweepRetiredUrls;
        img.src = captureCached(rev, `thumb:${room.id}`, () => model.captureRoomView(room.id, 320, 210));
        roomThumbRevision = rev;
        setRoomThumbStale(false);
      } catch (error) {
        showError(error);
      }
    });
  }
};

const model = new Canvas3D($('#model-view'), { engine, onSelect: select, onError: showError });
const plan = new Canvas3D($('#furnished-plan'), { engine, onSelect: select, onError: showError });
const unbindQuality = bindQualitySelect($<HTMLSelectElement>('#quality-mode'));
const architecturePlan = createArchitecturalPlan($('#architecture-plan'), engine, select);
const selectionEditor = createSelectionEditor($('.model-workspace'), engine, showPreview);
const measurements = createMeasurementPanel(
  $('#measures-slot'),
  engine,
  s => {
    select(s);
    $<HTMLDialogElement>('#measures-dialog').close();
  },
  enabled => {
    model.setDimensionsVisible(enabled);
    plan.setDimensionsVisible(enabled);
    architecturePlan.setInteriorDimensions(enabled);
  },
  enabled => architecturePlan.setDimensions(enabled),
  () => architecturePlan.download(),
);

// Open the inner <details> inside the dedicated measures dialog by default
const innerMeasuresDetails = $('#measures-dialog .editor-measurements details');
if (innerMeasuresDetails) innerMeasuresDetails.setAttribute('open', '');

function showPreview(preview: DesignPreview) {
  pending = preview;
  model.setHighlightedIds(preview.affectedIds ?? []);
  $<HTMLImageElement>('#review-image').src = model.captureAlternative(preview.project, preview.focusRoomId, 960, 600);
  $('#review-description').textContent = preview.title;
  const list = $<HTMLUListElement>('#review-changes');
  list.replaceChildren();
  if (preview.changeDescriptions?.length) {
    for (const item of preview.changeDescriptions) {
      const li = document.createElement('li');
      li.textContent = item;
      list.append(li);
    }
    list.hidden = false;
  } else {
    list.hidden = true;
  }
  const notice = $('#review-notice');
  if (preview.notice) {
    notice.textContent = preview.notice;
    notice.hidden = false;
  } else {
    notice.textContent = '';
    notice.hidden = true;
  }
  $('#discard').textContent = preview.patchOps ? 'Reject' : 'Keep current';
  $('#apply').textContent = preview.patchOps ? 'Apply' : 'Apply change';
  $<HTMLDialogElement>('#review').showModal();
}

if (matchMedia('(max-width:600px)').matches) {
  $('.model-workspace').dataset.view = 'model';
  document
    .querySelectorAll('button[data-view]')
    .forEach(b => b.setAttribute('aria-pressed', String((b as HTMLElement).dataset.view === 'model')));
}
model.setViewPreset('cutaway');
plan.setFloor(initial.building.floors[0].id);
plan.setViewPreset('top');

function showError(error: unknown) {
  $('#edit-status').textContent = error instanceof Error ? error.message : String(error);
}

function selectedRoom() {
  const p = engine.getSnapshot();
  const o = p.interior.objects.find(o => o.id === selection.id);
  return (
    p.building.rooms.find(r => r.id === (o?.roomId ?? selection.id)) ??
    p.building.rooms.find(r => r.boundary.some(e => e.wallId === selection.id)) ??
    p.building.rooms[0]
  );
}

function updateProperties() {
  const p = engine.getSnapshot();
  const r = selectedRoom();
  const object = p.interior.objects.find(o => o.id === selection.id);
  const label = object
    ? (object.id.startsWith(`object_${object.kind}_`) ? object.kind.replaceAll('_', ' ') : object.id.replaceAll('_', ' '))
    : selection.type === 'wall'
      ? 'Selected wall'
      : r.name;

  $('#home-title-badge').textContent = p.project.name;

  const picker = $<HTMLSelectElement>('#target-picker');
  picker.replaceChildren();
  for (const rm of p.building.rooms) {
    const group = document.createElement('optgroup');
    group.label = rm.name;
    group.append(new Option(rm.name, `room:${rm.id}`));
    for (const o of p.interior.objects.filter(o => o.roomId === rm.id && !o.assetId.includes('shrub'))) {
      group.append(new Option(o.id.replaceAll('_', ' '), `object:${o.id}`));
    }
    picker.append(group);
  }
  picker.value = `${selection.type}:${selection.id}`;
  $('#selected-title').textContent = label;
  $('#property-name').textContent = label;

  const area = p.building.rooms.filter(rm => rm.type !== 'custom').reduce((sum, rm) => sum + polygonArea(roomPolygon(p, rm)), 0);
  $('#brief-facts').innerHTML = `<div><dt>Floor area</dt><dd>${Math.round(area)} m²</dd></div><div><dt>Levels</dt><dd>${p.building.floors.length} floors</dd></div><div><dt>Bedrooms</dt><dd>${p.building.rooms.filter(rm => rm.type === 'bedroom').length} bedrooms</dd></div><div><dt>Bathrooms</dt><dd>${p.building.rooms.filter(rm => rm.type === 'bathroom').length} bathrooms</dd></div>`;

  const content = $('#property-content');
  content.replaceChildren();
  if (propertyTab === 'view') {
    for (const [name, preset] of [
      ['Cutaway', 'cutaway'],
      ['Exterior', 'street'],
      ['Overhead', 'top'],
    ] as const) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = name;
      button.onclick = () => model.setViewPreset(preset);
      content.append(button);
    }
  } else {
    const metric = document.createElement('div');
    metric.className = 'property-row';
    metric.textContent = object
      ? (object.size ? `Size · ${object.size.x.toFixed(2)} × ${object.size.z.toFixed(2)} m` : `Type · ${object.kind}`)
      : `Room area · ${polygonArea(roomPolygon(p, r)).toFixed(1)} m²`;
    content.append(metric);
    for (const [title, id] of [
      ['Floor finish', r.materials?.floor],
      ['Wall finish', r.materials?.wall],
      ['Ceiling', r.materials?.ceiling],
    ]) {
      const mat = p.materials.find(m => m.id === id);
      const row = document.createElement('div');
      row.className = 'property-row';
      const caption = document.createElement('span');
      caption.textContent = title ?? '';
      row.append(caption);
      const value = document.createElement('strong');
      const swatch = document.createElement('i');
      swatch.style.background = mat?.color ?? '#dee2de';
      value.append(swatch, document.createTextNode(mat?.name ?? 'Default'));
      row.append(value);
      content.append(row);
    }
    if (propertyTab === 'material') {
      const help = document.createElement('p');
      help.textContent = 'Choose a finish in Finishes, or describe a finish for the selected room or object.';
      content.append(help);
    }
  }

  const quickActions = $('#quick-object-actions');
  quickActions.hidden = !object;

  $('#undo').toggleAttribute('disabled', !engine.canUndo);
}
updateProperties();

const catalogDefaultSizes: Record<MoppleInteriorObject['kind'], { x: number; y: number; z: number }> = {
  sofa: { x: 2.1, y: 0.85, z: 0.95 },
  bed: { x: 1.8, y: 0.95, z: 2.1 },
  table: { x: 1.6, y: 0.75, z: 0.95 },
  chair: { x: 0.65, y: 0.85, z: 0.65 },
  cabinet: { x: 1.4, y: 0.9, z: 0.5 },
  lamp: { x: 0.45, y: 1.65, z: 0.45 },
  decoration: { x: 0.55, y: 1.35, z: 0.55 },
  stairs: { x: 1.2, y: 2.8, z: 3.0 },
  fixture: { x: 0.65, y: 0.85, z: 0.55 },
  appliance: { x: 0.7, y: 0.9, z: 0.65 },
};

// Quick Planner 5D actions for furniture catalog + selected object rotate/remove
document.querySelectorAll<HTMLButtonElement>('[data-catalog-add]').forEach(btn => {
  btn.onclick = () => {
    const kind = btn.dataset.catalogAdd as MoppleInteriorObject['kind'];
    const p = engine.getSnapshot();
    const room = selectedRoom();
    const poly = roomPolygon(p, room);
    const xs = poly.map(v => v.x);
    const zs = poly.map(v => v.z);
    const cx = xs.length ? (Math.min(...xs) + Math.max(...xs)) / 2 : 0;
    const cz = zs.length ? (Math.min(...zs) + Math.max(...zs)) / 2 : 0;
    const floor = p.building.floors.find(f => f.id === room.floorId);
    const newObj: MoppleInteriorObject = {
      id: `object_${kind}_${crypto.randomUUID().slice(0, 8)}`,
      assetId: `${kind}_item`,
      kind,
      roomId: room.id,
      position: { x: Math.round(cx * 10) / 10, y: floor?.elevation ?? 0, z: Math.round(cz * 10) / 10 },
      rotation: { x: 0, y: 0, z: 0 },
      scale: { x: 1, y: 1, z: 1 },
      size: { ...catalogDefaultSizes[kind] },
    };
    try {
      engine.addInteriorObject(newObj);
      select({ type: 'object', id: newObj.id });
      $('#catalog-status').textContent = `Added ${kind} to ${room.name}.`;
    } catch (error) {
      $('#catalog-status').textContent = error instanceof Error ? error.message : String(error);
    }
  };
});

$('#quick-rotate-45').onclick = () => {
  const p = engine.getSnapshot();
  const obj = p.interior.objects.find(o => o.id === selection.id);
  if (!obj) return;
  engine.moveInteriorObject(obj.id, obj.position, { ...obj.rotation, y: obj.rotation.y + Math.PI / 4 }, obj.roomId);
};

$('#quick-delete-item').onclick = () => {
  const p = engine.getSnapshot();
  const obj = p.interior.objects.find(o => o.id === selection.id);
  if (!obj) return;
  const fallbackRoom = p.building.rooms.find(r => r.id === obj.roomId) ?? p.building.rooms[0];
  engine.removeInteriorObject(obj.id);
  select({ type: 'room', id: fallbackRoom.id });
};

// Planner 5D Rail Tabs & Collapsible Drawer
const drawer = $('#planner-drawer');
const setDrawerTab = (tabId: string) => {
  drawer.hidden = false;
  document.querySelectorAll<HTMLButtonElement>('[data-rail]').forEach(btn => {
    btn.setAttribute('aria-pressed', String(btn.dataset.rail === tabId));
  });
  document.querySelectorAll<HTMLElement>('[data-drawer-pane]').forEach(pane => {
    pane.hidden = pane.dataset.drawerPane !== tabId;
  });
};

document.querySelectorAll<HTMLButtonElement>('[data-rail]').forEach(btn => {
  btn.onclick = () => {
    const tabId = btn.dataset.rail!;
    const alreadyActive = !drawer.hidden && btn.getAttribute('aria-pressed') === 'true';
    if (alreadyActive) {
      drawer.hidden = true;
      btn.setAttribute('aria-pressed', 'false');
    } else {
      setDrawerTab(tabId);
    }
    window.dispatchEvent(new Event('resize'));
  };
});

$('#rail-collapse-btn').onclick = () => {
  drawer.hidden = !drawer.hidden;
  window.dispatchEvent(new Event('resize'));
};

// Collapse drawer by default on narrow viewports so 3D gets maximum room
if (matchMedia('(max-width: 960px)').matches) {
  drawer.hidden = true;
  document.querySelectorAll<HTMLButtonElement>('[data-rail]').forEach(btn => btn.setAttribute('aria-pressed', 'false'));
}

// Grouped Topbar Popovers (Share & Export / More)
const popovers = [
  { btn: $('#share-export-toggle'), menu: $('#share-export-menu') },
  { btn: $('#more-menu-toggle'), menu: $('#more-menu') },
];

const closePopovers = (except?: HTMLElement) => {
  for (const p of popovers) {
    if (p.menu !== except) {
      p.menu.hidden = true;
      p.btn.setAttribute('aria-expanded', 'false');
    }
  }
};

for (const p of popovers) {
  p.btn.onclick = e => {
    e.stopPropagation();
    const opening = p.menu.hidden;
    closePopovers(opening ? p.menu : undefined);
    p.menu.hidden = !opening;
    p.btn.setAttribute('aria-expanded', String(opening));
  };
}

document.addEventListener('click', e => {
  if (!(e.target as HTMLElement).closest('.menu-anchor')) closePopovers();
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') closePopovers();
});

const openMeasuresDialog = () => {
  closePopovers();
  $<HTMLDialogElement>('#measures-dialog').showModal();
};
$('#open-measures-btn').onclick = openMeasuresDialog;
$('#drawer-open-measures').onclick = openMeasuresDialog;
$('#close-measures').onclick = () => $<HTMLDialogElement>('#measures-dialog').close();

// Live preview card rendering (Finish thumbnails + Room thumbnail + Exterior)
let renderSerial = 0;
let cardsDirty = false;
let cardsRenderedRevision = -1;
let cardsRefreshTimer: number | undefined;

const setPreviewCardsStale = (stale: boolean) => {
  document.querySelectorAll<HTMLElement>('.finish-card').forEach(card => {
    const holder = card.querySelector('.render-placeholder');
    const btn = card.querySelector<HTMLButtonElement>('.card-refresh');
    const ready = Boolean(holder?.classList.contains('loaded'));
    if (holder) holder.classList.toggle('stale', stale && ready);
    if (btn) btn.hidden = !(stale && ready);
  });
  const ext = $('.exterior-image');
  const extBtn = ext.querySelector<HTMLButtonElement>('.card-refresh');
  const extReady = ext.classList.contains('loaded');
  ext.classList.toggle('stale', stale && extReady);
  if (extBtn) extBtn.hidden = !(stale && extReady);
  const status = $('#render-status');
  if (stale) {
    status.textContent = 'Out of date · Click to refresh';
    status.dataset.stale = 'true';
  } else if (status.dataset.stale) {
    delete status.dataset.stale;
    status.textContent = '';
  }
};

async function renderCards() {
  const serial = ++renderSerial;
  const rev = engine.revision;
  const p = engine.getSnapshot();
  const room = selectedRoom();
  if (cardsRefreshTimer !== undefined) {
    clearTimeout(cardsRefreshTimer);
    cardsRefreshTimer = undefined;
  }
  cardsDirty = false;
  delete $('#render-status').dataset.stale;
  $('#render-status').textContent = 'Updating views…';
  try {
    for (const finish of finishOptions) {
      await scheduleIdle();
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      if (serial !== renderSerial || engine.revision !== rev) return;
      const img = $<HTMLImageElement>(`#finish-${finish.id}`);
      const card = img.closest('.finish-card');
      img.onload = () => {
        img.parentElement!.classList.add('loaded');
        img.parentElement!.classList.remove('stale');
        const btn = card?.querySelector<HTMLButtonElement>('.card-refresh');
        if (btn) btn.hidden = true;
        sweepRetiredUrls();
      };
      img.src = captureCached(rev, `finish:${room.id}:${finish.id}`, () =>
        model.captureAlternative(finishVariant(p, finish.id, room.id), room.id, 720, 470),
      );
    }
    await scheduleIdle();
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    if (serial !== renderSerial || engine.revision !== rev) return;
    thumbnailRoom = room.id;
    const thumb = $<HTMLImageElement>('#room-thumbnail');
    thumb.onload = sweepRetiredUrls;
    thumb.src = captureCached(rev, `thumb:${room.id}`, () => model.captureRoomView(room.id, 320, 210));
    roomThumbRevision = rev;
    setRoomThumbStale(false);

    const extImg = $<HTMLImageElement>('#exterior');
    extImg.onload = () => {
      extImg.parentElement!.classList.add('loaded');
      extImg.parentElement!.classList.remove('stale');
      const btn = extImg.parentElement!.querySelector<HTMLButtonElement>('.card-refresh');
      if (btn) btn.hidden = true;
      sweepRetiredUrls();
    };
    extImg.src = captureCached(rev, 'exterior', () => model.captureExteriorView('street', 960, 620));
    cardsRenderedRevision = rev;
    delete $('#render-status').dataset.stale;
    $('#render-status').textContent = '';
  } catch (error) {
    $('#render-status').textContent = 'Some views could not render. Reload to retry.';
    showError(error);
  }
}

const scheduleCardsRefresh = () => {
  if (!cardsDirty || cardsRenderedRevision === engine.revision) return;
  if (cardsRefreshTimer !== undefined) clearTimeout(cardsRefreshTimer);
  cardsRefreshTimer = window.setTimeout(() => {
    cardsRefreshTimer = undefined;
    if (cardsDirty) void renderCards();
  }, 2500);
};

const SAVE_DEBOUNCE_MS = 600;
let saveDebounceTimer: number | undefined;
let pendingSave = false;

const flushSave = () => {
  if (saveDebounceTimer !== undefined) {
    clearTimeout(saveDebounceTimer);
    saveDebounceTimer = undefined;
  }
  if (!pendingSave) return;
  pendingSave = false;
  try {
    const snapshot = engine.getSnapshot();
    localStorage.setItem(key, JSON.stringify(snapshot));
    void saveHome(snapshot).catch(() => {});
    $('#save-status').textContent = 'Saved locally';
  } catch {
    $('#save-status').textContent = 'Storage full · Export to save';
  }
};

const scheduleSave = () => {
  pendingSave = true;
  $('#save-status').textContent = 'Saving…';
  if (saveDebounceTimer !== undefined) clearTimeout(saveDebounceTimer);
  saveDebounceTimer = window.setTimeout(flushSave, SAVE_DEBOUNCE_MS);
};

let cadHandle: CadWorkstationHandle | null = null;

engine.subscribe(p => {
  $('#home-title-badge').textContent = p.project.name;
  scheduleSave();
  updateProperties();
  renderSerial++;
  cardsDirty = cardsRenderedRevision !== engine.revision;
  if (roomThumbRevision !== engine.revision) setRoomThumbStale(true);
  if (cardsDirty && !cadHandle) {
    setPreviewCardsStale(true);
    scheduleCardsRefresh();
  }
});

document.querySelectorAll<HTMLButtonElement>('.card-refresh').forEach(
  btn =>
    (btn.onclick = () => {
      if (cardsDirty || roomThumbRevision !== engine.revision) void renderCards();
    }),
);
$('#render-status').onclick = () => {
  if (cardsDirty || roomThumbRevision !== engine.revision) void renderCards();
};

$('#undo').onclick = () => engine.undo();
document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach(button => {
  button.onclick = () => {
    if (!button.matches('button')) return;
    $('.model-workspace').dataset.view = button.dataset.view;
    document
      .querySelectorAll('button[data-view]')
      .forEach(b => b.setAttribute('aria-pressed', String(b === button)));
    window.dispatchEvent(new Event('resize'));
  };
});

document.querySelectorAll<HTMLButtonElement>('[data-floor]').forEach(button => {
  button.onclick = () => {
    model.setFloor(button.dataset.floor || null);
    plan.setFloor(button.dataset.floor || engine.getSnapshot().building.floors[0].id);
    architecturePlan.setFloor(button.dataset.floor || engine.getSnapshot().building.floors[0].id);
    model.setViewPreset('cutaway');
    plan.setViewPreset('top');
    document.querySelectorAll('[data-floor]').forEach(b => b.setAttribute('aria-pressed', String(b === button)));
  };
});

document.querySelectorAll<HTMLButtonElement>('[data-property]').forEach(button => {
  button.onclick = () => {
    propertyTab = button.dataset.property!;
    document.querySelectorAll('[data-property]').forEach(b => b.setAttribute('aria-pressed', String(b === button)));
    updateProperties();
  };
});

$('#reset-camera').onclick = () => model.setViewPreset('cutaway');

const editSubmit = $<HTMLButtonElement>('#edit-form button[type=submit]');
const editSubmitHtml = editSubmit.innerHTML;
let editAbort: AbortController | null = null;

$('#edit-form').onsubmit = async event => {
  event.preventDefault();
  if (editAbort) {
    editAbort.abort();
    return;
  }
  const request = $<HTMLTextAreaElement>('#request').value;
  const status = $('#edit-status');
  const progress = $('#edit-progress');
  const progressText = $('#edit-progress-text');
  const setThinking = (active: boolean, label?: string) => {
    $('#edit-form').classList.toggle('is-thinking', active);
    progress.hidden = !active;
    if (label) progressText.textContent = label;
  };
  try {
    if (!aiFallbackClientEnabled()) {
      setThinking(true, aiThinkingLabel());
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      const preview = previewSelectionEdit(engine, selection, normalizeLocalPrompt(request));
      preview.title = request;
      showPreview(preview);
      status.textContent = '';
      setThinking(false);
      return;
    }
  } catch (error) {
    setThinking(false);
    showError(error);
    return;
  }
  editAbort = new AbortController();
  editSubmit.textContent = aiCancelLabel();
  setThinking(true, aiThinkingLabel());
  status.textContent = '';
  status.dataset.aiThinking = 'true';
  void (async () => {
    try {
      const preview = await previewEditWithAi(engine, normalizeLocalPrompt(request), selection, {
        signal: editAbort?.signal,
      });
      preview.title = request;
      showPreview(preview);
      status.textContent = '';
    } catch (error) {
      showError(aiStateMessage(error));
    } finally {
      editAbort = null;
      setThinking(false);
      editSubmit.innerHTML = editSubmitHtml;
      delete status.dataset.aiThinking;
    }
  })();
};

if (aiFallbackClientEnabled()) $('.local-note').textContent = 'Local edits · AI fallback available';
for (const id of ['close-review', 'discard']) {
  $(`#${id}`).onclick = () => {
    if (pending?.patchLogId) recordAiPatchDecision(pending.patchLogId, 'rejected');
    pending = undefined;
    model.setHighlightedIds([]);
    $<HTMLDialogElement>('#review').close();
  };
}
$('#review').addEventListener('close', () => {
  if (pending?.patchLogId) recordAiPatchDecision(pending.patchLogId, 'rejected');
  pending = undefined;
  model.setHighlightedIds([]);
});
$('#apply').onclick = () => {
  try {
    const logId = pending?.patchLogId;
    if (pending) applyDesignPreview(engine, pending);
    pending = undefined;
    recordAiPatchDecision(logId, 'accepted');
    trackUserEditsAfterAiPatch(engine, logId);
    model.setHighlightedIds([]);
    $<HTMLDialogElement>('#review').close();
    $('#edit-status').textContent = 'Change applied. You can undo it.';
  } catch (error) {
    showError(error);
  }
};

document.querySelectorAll<HTMLButtonElement>('[data-finish]').forEach(button => {
  button.onclick = () => {
    const id = button.dataset.finish as (typeof finishOptions)[number]['id'];
    engine.importProject(JSON.stringify(finishVariant(engine.getSnapshot(), id)));
    document.querySelectorAll('[data-finish]').forEach(b => b.setAttribute('aria-pressed', String(b === button)));
  };
});

$('#sunlight').oninput = () => {
  const sun = { mode: 'manual' as const, azimuth: 225, elevation: Number($<HTMLInputElement>('#sunlight').value), intensity: 3.1, warmth: 0.25 };
  model.previewSun(sun);
  plan.previewSun(sun);
};
$('#sunlight').onchange = () =>
  engine.applyOperations({
    operations: [
      {
        type: 'update_sun',
        sun: { mode: 'manual', azimuth: 225, elevation: Number($<HTMLInputElement>('#sunlight').value), intensity: 3.1, warmth: 0.25 },
      },
    ],
  });

function download(href: string, name: string) {
  const a = document.createElement('a');
  a.href = href;
  a.download = name;
  a.click();
}

document.querySelectorAll<HTMLButtonElement>('[data-action]').forEach(button => {
  button.onclick = async () => {
    closePopovers();
    try {
      const p = engine.getSnapshot();
      switch (button.dataset.action) {
        case 'project': {
          const url = URL.createObjectURL(new Blob([JSON.stringify(p, null, 2)], { type: 'application/json' }));
          download(url, 'courtyard-home.mopple');
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          break;
        }
        case 'plan':
          for (const floor of p.building.floors) download(planCanvas(p, floor.id).toDataURL('image/png'), `${floor.name}.png`);
          break;
        case 'room':
          download(
            captureCached(engine.revision, `room-export:${selectedRoom().id}`, () =>
              model.captureRoomView(selectedRoom().id, 1920, 1200),
            ),
            'room-view.png',
          );
          break;
        case 'share':
          $<HTMLDialogElement>('#share-dialog').showModal();
          $<HTMLInputElement>('#share-address').value = await shareHome(p);
          break;
      }
    } catch (error) {
      showError(error);
    }
  };
});

$('#close-share').onclick = () => $<HTMLDialogElement>('#share-dialog').close();
$('#copy-link').onclick = async () => {
  try {
    await navigator.clipboard.writeText($<HTMLInputElement>('#share-address').value);
    $('#share-status').textContent = 'Link copied.';
  } catch {
    $('#share-status').textContent = 'Select the address and copy it manually.';
  }
};

matchMedia('(max-width:600px)').addEventListener('change', event => {
  if (event.matches && $('.model-workspace').dataset.view === 'split') {
    $('.model-workspace').dataset.view = 'model';
    document
      .querySelectorAll('button[data-view]')
      .forEach(b => b.setAttribute('aria-pressed', String((b as HTMLElement).dataset.view === 'model')));
  }
  requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
});

const exitProCad = () => {
  if (!cadHandle) return;
  cadHandle.flushSave();
  cadHandle.destroy();
  cadHandle = null;
  const host = $('#cad-workstation-host');
  host.replaceChildren();
  host.hidden = true;
  $<HTMLElement>('.planner-topbar').hidden = false;
  $<HTMLElement>('.design-stage').hidden = false;
  $('#mode-simple-btn').setAttribute('aria-pressed', 'true');
  $('#mode-cad-btn').setAttribute('aria-pressed', 'false');
  const p = engine.getSnapshot();
  $('#home-title-badge').textContent = p.project.name;
  const exists =
    (selection.type === 'room' && p.building.rooms.some(r => r.id === selection.id)) ||
    (selection.type === 'wall' && p.building.walls.some(w => w.id === selection.id)) ||
    (selection.type === 'object' && p.interior.objects.some(o => o.id === selection.id));
  if (!exists && p.building.rooms[0]) {
    selection = { type: 'room', id: p.building.rooms[0].id };
  }
  select(selection);
  updateProperties();
  flushSave();
  requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
  if (cardsDirty) scheduleCardsRefresh();
};

const enterProCad = () => {
  if (cadHandle) return;
  closePopovers();
  flushSave();
  if (cardsRefreshTimer !== undefined) {
    clearTimeout(cardsRefreshTimer);
    cardsRefreshTimer = undefined;
  }
  const host = $('#cad-workstation-host');
  $<HTMLElement>('.planner-topbar').hidden = true;
  $<HTMLElement>('.design-stage').hidden = true;
  host.innerHTML = renderCadWorkstationHtml(engine.getSnapshot().project.name);
  host.hidden = false;
  cadHandle = mountCadWorkstation({
    root: host,
    engine,
    storageKey: key,
    ownAutosave: false,
    onSwitchToSimple: exitProCad,
  });
};

$('#mode-cad-btn').onclick = enterProCad;
$('#mode-simple-btn').onclick = exitProCad;

document.addEventListener('visibilitychange', () => {
  if (document.hidden) flushSave();
});
window.addEventListener('beforeunload', flushSave);
window.addEventListener(
  'pagehide',
  () => {
    flushSave();
    cadHandle?.destroy();
    cadHandle = null;
    unbindQuality();
    if (cardsRefreshTimer !== undefined) clearTimeout(cardsRefreshTimer);
    renderSerial++;
    for (const entry of viewCache.values()) if (entry.url.startsWith('blob:')) URL.revokeObjectURL(entry.url);
    viewCache.clear();
    viewCacheBytes = 0;
    for (const url of retiredBlobUrls) URL.revokeObjectURL(url);
    retiredBlobUrls.clear();
    model.destroy();
    plan.destroy();
    architecturePlan.destroy();
    selectionEditor.destroy();
    measurements.destroy();
  },
  { once: true },
);

void renderCards();

$('#target-picker').onchange = () => {
  const [type, id] = $<HTMLSelectElement>('#target-picker').value.split(':');
  select({ type: type as SelectedEntity['type'], id });
};

document.querySelectorAll<HTMLButtonElement>('[data-plan-style]').forEach(button => {
  button.onclick = () => {
    const furnished = button.dataset.planStyle === 'furnished';
    $('#architecture-plan').hidden = furnished;
    $('#furnished-plan').hidden = !furnished;
    document.querySelectorAll<HTMLButtonElement>('[data-plan-style]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.planStyle === button.dataset.planStyle)));
    if (furnished) requestAnimationFrame(() => plan.setViewPreset('top'));
  };
});

const settings = document.createElement('dialog');
settings.id = 'ai-settings';
settings.innerHTML = `<header><h2>AI on this site</h2><button type="button" id="close-ai">Close</button></header><p>Local design commands always run in your browser.</p><p>When hosted AI is enabled on the server, a command the local rules cannot handle is sent to an AI service — only your text and the selected room. You never enter or send an API key from the browser.</p><p>Server operators configure hosted AI with NVIDIA_API_KEY and AI_FALLBACK_ENABLED. The free NVIDIA tier is intended for development only.</p>${aiPatchLoggingFlagEnabled() ? `<label class="ai-logging-consent"><input type="checkbox" id="ai-log-consent"> Save local AI patch logs on this device only (never sent externally)</label>` : ''}`;
document.body.append(settings);
$('#ai-setup').onclick = () => {
  closePopovers();
  const box = settings.querySelector<HTMLInputElement>('#ai-log-consent');
  if (box) box.checked = hasAiLoggingConsent();
  settings.showModal();
};
$('#close-ai').onclick = () => settings.close();
settings.querySelector<HTMLInputElement>('#ai-log-consent')?.addEventListener('change', e => setAiLoggingConsent((e.target as HTMLInputElement).checked));

// Carry URL query state (?mode=cad&view=plan|model&tab=finishes|furnish|rooms|prompt&select=room:living)
const entry = new URLSearchParams(location.search);
const entryView = entry.get('view');
if (entryView && ['plan', 'split', 'model'].includes(entryView)) {
  document.querySelector<HTMLButtonElement>(`button[data-view="${entryView}"]`)?.click();
}
const entryTab = entry.get('tab');
if (entryTab && ['furnish', 'finishes', 'rooms', 'prompt'].includes(entryTab)) {
  setDrawerTab(entryTab);
}
const entrySelection = entry.get('select');
if (entrySelection) {
  const [type, id] = entrySelection.split(':');
  const project = engine.getSnapshot();
  if (
    (type === 'room' && project.building.rooms.some(r => r.id === id)) ||
    (type === 'object' && project.interior.objects.some(o => o.id === id)) ||
    (type === 'wall' && project.building.walls.some(w => w.id === id))
  ) {
    select({ type: type as SelectedEntity['type'], id });
  }
}
if (entry.get('mode') === 'cad') {
  enterProCad();
}

initLanguage();
