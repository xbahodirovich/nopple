import { createStudio } from './studio.ts';
import { createSelectionEditor } from './selection-editor.ts';
import { previewEditWithAi, previewLocalEdit } from '../project/preview.ts';
import { track } from '../alpha/telemetry.ts';
import { shareHome, saveHome, saveLocation } from '../alpha/projects.ts';
import { exportPlan, download, materialsPdf, planDxf } from '../alpha/exporters.ts';
import { materialsCsv, materialsSchedule } from '../project/materials.ts';
import { initStudioBranding } from '../alpha/studio-ui.ts';
import { errorMessage, escapeHtml, labelControls, reportEditorError } from './ui.ts';
import { downloadMoppleFile, importMoppleFile } from '../project/files.ts';
import type { MoppleProjectEngine } from '../project/engine.ts';
import { roomPolygon } from '../project/geometry.ts';
import type { MoppleInteriorObject, MoppleSun } from '../project/schema.ts';
import { isHouseRequest, getStoredModel, setStoredModel, aiFallbackClientEnabled } from './ai.ts';
import { aiStateMessage, aiThinkingLabel, aiCancelLabel, aiNoticeText } from './ai-status.ts';
import { Canvas2D, type SelectedEntity, type SelectionAnchor } from './canvas2d.ts';
import { createArchitectureControls } from './architecture.ts';
import { Canvas3D } from './canvas3d.ts';
import { bindQualitySelect } from './quality.ts';
import { LayersPanel } from './layers.ts';
import { PropertyPanel } from './properties.ts';
import { createGenerationPlan } from '../project/generation.ts';
import { createBriefDialog } from './brief.ts';
import { createRenderGalleryDialog } from './render-gallery.ts';
import { DEFAULT_SUN } from './solar.ts';
import { DEFAULT_GEO } from './site.ts';

export interface CadWorkstationOptions {
  root: HTMLElement;
  engine: MoppleProjectEngine;
  storageKey: string;
  onSwitchToSimple?: () => void;
  ownAutosave?: boolean;
  onExternalStatus?: (message: string, type: 'error' | 'success' | 'loading') => void;
}

export interface CadWorkstationHandle {
  flushSave: () => void;
  setViewMode: (mode: '2d' | 'split' | '3d') => void;
  select: (entity: SelectedEntity | null, anchor?: SelectionAnchor) => void;
  destroy: () => void;
}

export function renderCadWorkstationHtml(projectName: string): string {
  return `
  <div id="editor-app">
    <header class="top-bar">
      <div class="brand-section">
        <a href="/" class="brand-link" title="Back to Nopple Home">
          <span>Nopple</span>
        </a>
        <span class="brand-badge">PRO CAD</span>
        <input aria-label="Project name" maxlength="200" type="text" id="project-title" class="project-title-input" value="${escapeHtml(projectName)}" title="Click to rename project" />

        <div class="cad-menu-group">
          <div class="cad-dropdown">
            <button type="button" class="btn btn-secondary btn-sm" id="cad-file-toggle" aria-expanded="false" aria-controls="cad-file-menu">File ▾</button>
            <div class="cad-popover" id="cad-file-menu" hidden>
              <button type="button" id="btn-new-home" class="cad-popover-item">New home / Brief</button>
              <a href="/homes" class="cad-popover-item">My homes</a>
              <div class="cad-popover-sep"></div>
              <button type="button" id="btn-import" class="cad-popover-item">Import .mopple</button>
              <button type="button" id="btn-export" class="cad-popover-item">Export .mopple</button>
              <button type="button" id="btn-history" class="cad-popover-item">Versions</button>
              <div class="cad-popover-sep"></div>
              <button type="button" id="cad-branding-toggle" class="cad-popover-item">Studio branding</button>
            </div>
          </div>

          <div class="cad-dropdown">
            <button type="button" class="btn btn-secondary btn-sm" id="cad-export-toggle" aria-expanded="false" aria-controls="cad-export-menu">Export ▾</button>
            <div class="cad-popover" id="cad-export-menu" hidden>
              <button type="button" id="export-dxf" class="cad-popover-item cad-popover-accent">CAD Floor Plan (.dxf)</button>
              <button type="button" data-cad-export="png" class="cad-popover-item">Plan PNG</button>
              <button type="button" data-cad-export="pdf" class="cad-popover-item">Plan PDF</button>
              <button type="button" data-cad-export="3d" class="cad-popover-item">3D image</button>
              <button type="button" id="export-glb" class="cad-popover-item">Export GLB</button>
              <div class="cad-popover-sep"></div>
              <button type="button" id="export-materials-csv" class="cad-popover-item">Materials CSV</button>
              <button type="button" id="export-materials-pdf" class="cad-popover-item">Materials PDF</button>
              <div class="cad-popover-sep"></div>
              <button type="button" data-cad-export="delivery" class="cad-popover-item">ZIP Home Package…</button>
              <button type="button" id="share-home" class="cad-popover-item">Share</button>
            </div>
          </div>
        </div>
      </div>

      <div class="cad-center-controls">
        <div class="view-switcher" role="tablist" aria-label="Design view">
          <button class="view-tab" id="tab-2d" data-view="2d" role="tab" aria-controls="pane-2d" title="Architecture Plan (Shortcut: 1)">2D Plan</button>
          <button class="view-tab active" id="tab-split" data-view="split" role="tab" aria-controls="pane-2d pane-3d" title="Dual Synchronized View (Shortcut: 2)">Split View</button>
          <button class="view-tab" id="tab-3d" data-view="3d" role="tab" aria-controls="pane-3d" title="3D Scene View (Shortcut: 3)">3D Scene</button>
        </div>
        <div class="cad-floor-wrap">
          <label for="floor-picker">Plan floor</label>
          <select id="floor-picker" class="input-select"></select>
        </div>
      </div>

      <div class="nav-actions">
        <div class="save-indicator">
          <span class="save-dot"></span>
          <span id="save-text">Saved</span>
        </div>

        <div class="history-group">
          <button class="icon-button disabled" id="btn-undo" title="Undo (Cmd+Z / Ctrl+Z)" disabled>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"/></svg>
          </button>
          <button class="icon-button disabled" id="btn-redo" title="Redo (Cmd+Shift+Z / Ctrl+Y)" disabled>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 7v6h-6"/><path d="M3 17a9 9 0 0 1 9-9 9 9 0 0 1 6 2.3l3 2.7"/></svg>
          </button>
        </div>

        <button id="btn-compare" class="btn btn-secondary btn-sm">Compare finishes</button>
        <button id="btn-delivery" class="btn btn-primary btn-sm">Export home</button>

        <div class="cad-quality-wrap">
          <label for="quality-mode">Quality</label>
          <select id="quality-mode" class="input-select" aria-label="3D quality">
            <option value="auto">Auto</option>
            <option value="high">High</option>
            <option value="low">Low</option>
          </select>
        </div>

        <div class="mode-switch simple-switch-link" role="group" aria-label="Workspace mode">
          <button type="button" class="mode-btn" id="switch-to-simple" aria-pressed="false" title="Switch to Simple visual editor">Simple</button>
          <button type="button" class="mode-btn" aria-pressed="true" title="Pro CAD Workstation">Pro CAD</button>
        </div>

        <button class="icon-button" id="btn-ai-settings" hidden title="AI settings">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/></svg>
        </button>
      </div>
    </header>

    <div class="mobile-studio-notice" role="note">
      <span>The CAD workstation works best on a larger screen.</span>
      <div class="mobile-panel-bar">
        <button type="button" class="btn btn-secondary btn-sm panel-toggle" data-panel="layers-container" aria-controls="layers-container" aria-expanded="false">Layers</button>
        <button type="button" class="btn btn-secondary btn-sm panel-toggle" data-panel="properties-container" aria-controls="properties-container" aria-expanded="false">Properties</button>
        <button type="button" class="btn btn-primary btn-sm" id="mobile-switch-simple">Simple Editor</button>
      </div>
    </div>

    <details id="studio-branding" class="studio-branding" hidden>
      <summary>Studio branding</summary>
      <div class="studio-fields">
        <label for="studio-name">Studio name</label>
        <input id="studio-name" maxlength="60" autocomplete="organization" placeholder="Studio name">
        <label for="studio-logo">Logo (PNG, JPEG or WebP, up to 20 KB)</label>
        <input id="studio-logo" type="file" accept="image/png,image/jpeg,image/webp">
        <img id="studio-logo-preview" alt="" hidden>
        <p id="studio-logo-hint" class="studio-hint" hidden>The logo will not appear in offline share links.</p>
        <button id="studio-save" class="btn btn-secondary">Save studio profile</button>
        <p id="studio-status" role="status"></p>
      </div>
    </details>

    <div id="delivery-source-buttons" hidden>
      <button id="export-png" class="btn btn-secondary">Plan PNG</button>
      <button id="export-pdf" class="btn btn-secondary">Plan PDF</button>
      <button id="export-3d" class="btn btn-secondary">3D image</button>
    </div>

    <main class="editor-workspace">
      <nav class="cad-tool-rail" aria-label="CAD drafting tools">
        <button type="button" class="cad-rail-btn" id="cad-tool-select" data-cad-tool="select" aria-pressed="true" title="Select & Move (V)">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m4 4 7 16 2.5-6.5L20 11 4 4Z"/></svg>
          <span>Select</span>
        </button>
        <button type="button" class="cad-rail-btn" id="cad-tool-measure" data-cad-tool="measure" aria-pressed="false" title="Tape Measure Ruler in 2D (M)">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 7h18v10H3Z M7 7v4 M11 7v3 M15 7v4 M19 7v3"/></svg>
          <span>Ruler</span>
        </button>
        <button type="button" class="cad-rail-btn" id="cad-snap-toggle" aria-pressed="true" title="Toggle 0.1m Grid Snap (G)">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 14v3a5 5 0 0 0 10 0v-3M7 4v4M11 4v4M4 8h10"/><circle cx="18" cy="6" r="2"/></svg>
          <span>Snap</span>
        </button>
        <button type="button" class="cad-rail-btn" id="cad-grid-toggle" aria-pressed="true" title="Toggle 2D Drafting Grid">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/></svg>
          <span>Grid</span>
        </button>
        <div class="cad-rail-sep" aria-hidden="true"></div>
        <button type="button" class="cad-rail-btn" id="btn-solar" title="Sun & Shadows Study (S)">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>
          <span>Solar</span>
        </button>
        <button type="button" class="cad-rail-btn" id="btn-open-gallery" title="Render Gallery">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>
          <span>Gallery</span>
        </button>
        <button type="button" class="cad-rail-btn" id="btn-house-brief" title="House Brief & Requirements">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M7 3h10l4 4v14H7Z"/><path d="M17 3v4h4M10 12h8M10 16h5"/></svg>
          <span>Brief</span>
        </button>
      </nav>

      <aside class="studio-sidebar" aria-label="Design tools">
        <section class="studio-brief">
          <div class="studio-brief-heading">
            <h1>Design your home</h1>
            <button class="btn btn-secondary btn-sm" id="studio-edit-brief">Review</button>
          </div>
          <div id="studio-brief-summary"></div>
        </section>
        <div class="panel-sidebar" id="layers-container" aria-label="Layers"></div>
        <div id="studio-composer"></div>
      </aside>

      <div class="viewport-container">
        <div class="cad-panes">
          <div class="canvas-pane split-left" id="pane-2d" role="tabpanel" aria-label="2D floor plan"></div>
          <div class="canvas-pane" id="pane-3d" role="tabpanel" aria-label="3D scene"></div>
        </div>

        <div class="viewport-hud">
          <button class="icon-button" id="hud-zoom-in" title="Zoom In">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><line x1="11" y1="8" x2="11" y2="14"/><line x1="8" y1="11" x2="14" y2="11"/></svg>
          </button>
          <button class="icon-button" id="hud-zoom-out" title="Zoom Out">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><line x1="8" y1="11" x2="14" y2="11"/></svg>
          </button>
          <button class="icon-button" id="hud-reset" title="Reset View">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>
          </button>
          <button class="icon-button" id="hud-view-iso" title="Isometric 3D">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/></svg>
          </button>
          <button class="icon-button" id="hud-view-top" title="Top Down 3D">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/></svg>
          </button>
          <button class="icon-button" id="hud-view-cutaway" title="Cutaway 3D (Roof removed)">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/></svg>
          </button>
          <button class="icon-button" id="hud-solar-toggle" title="Toggle Solar Study (S)">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>
          </button>
        </div>

        <div class="solar-floating-hud" id="solar-study-panel" style="display: none;" role="region" aria-label="Solar Study">
          <div class="solar-hud-header">
            <div class="solar-hud-title"><span>Sun & shadows</span></div>
            <div class="solar-hud-actions">
              <button class="solar-btn-icon" id="solar-timelapse-btn" title="Toggle 24-Hour Solar Timelapse Animation">Play</button>
              <button class="solar-btn-icon" id="solar-close-btn" title="Close Solar Panel">Close</button>
            </div>
          </div>
          <div class="solar-hud-body">
            <div class="solar-control-row">
              <label for="sun-mode">Sun control</label>
              <select id="sun-mode" class="input-select"><option value="manual">Manual direction</option><option value="solar">Date & solar time</option></select>
            </div>
            <div class="solar-control-row">
              <div class="solar-slider-label"><label for="sun-azimuth">Direction · N 0° / E 90° / S 180° / W 270°</label><output id="sun-azimuth-value" for="sun-azimuth">225°</output></div>
              <input id="sun-azimuth" class="solar-range" type="range" min="0" max="360" step="1" value="225">
            </div>
            <div class="solar-control-row">
              <div class="solar-slider-label"><label for="sun-elevation">Sun height</label><output id="sun-elevation-value" for="sun-elevation">40°</output></div>
              <input id="sun-elevation" class="solar-range" type="range" min="1" max="90" step="1" value="40">
            </div>
            <div class="solar-control-row">
              <div class="solar-slider-label"><label for="sun-warmth">Sun warmth & color</label><output id="sun-warmth-value" for="sun-warmth">35%</output></div>
              <input id="sun-warmth" class="solar-range" type="range" min="0" max="100" step="1" value="35">
            </div>
            <div class="solar-control-row">
              <div class="solar-slider-label"><label for="sun-intensity">Sun intensity</label><output id="sun-intensity-value" for="sun-intensity">2.8</output></div>
              <input id="sun-intensity" class="solar-range" type="range" min="0.5" max="5.0" step="0.1" value="2.8">
            </div>
            <div class="solar-readout-row">
              <div class="solar-digital-clock">
                <span class="clock-time" id="solar-clock-display">14:00</span>
                <span class="clock-period" id="solar-period-badge">Daylight</span>
              </div>
              <div class="solar-quick-times">
                <button class="solar-pill-btn" data-time="6.5">Dawn</button>
                <button class="solar-pill-btn" data-time="12.0">Noon</button>
                <button class="solar-pill-btn" data-time="17.5">Golden</button>
                <button class="solar-pill-btn" data-time="22.0">Night</button>
              </div>
            </div>
            <div class="solar-control-row" data-solar-auto>
              <div class="solar-slider-label"><span>Time of Day</span><span id="solar-time-label" class="solar-val-text">14:00</span></div>
              <input type="range" id="solar-time-slider" min="0" max="24" step="0.1" value="14" class="solar-range" />
            </div>
            <div class="solar-control-row" data-solar-auto>
              <div class="solar-slider-label"><span>Season / Solstice</span><span id="solar-date-label" class="solar-val-text">Jun 21 (Summer)</span></div>
              <input type="range" id="solar-date-slider" min="1" max="365" step="1" value="172" class="solar-range" />
            </div>
            <div class="solar-options-row" data-solar-auto>
              <label class="solar-checkbox-label"><input type="checkbox" id="solar-heliodon-check" /><span>Show 3D Sun Path Arcs</span></label>
            </div>
            <div class="solar-metrics-grid">
              <div class="solar-metric-card"><span class="metric-label">Elevation</span><span class="metric-value" id="solar-elevation-val">58.4°</span></div>
              <div class="solar-metric-card"><span class="metric-label">Azimuth</span><span class="metric-value" id="solar-azimuth-val">198.2°</span></div>
              <div class="solar-metric-card"><span class="metric-label">Sunrise / Sunset</span><span class="metric-value" id="solar-daylight-val">04:45 — 21:18</span></div>
              <div class="solar-metric-card"><span class="metric-label">Location / True N</span><span class="metric-value" id="solar-loc-val">London (0°)</span></div>
            </div>
          </div>
        </div>

        <div class="ai-floating-bar">
          <div class="ai-bar-header">
            <div class="ai-chips-row">
              <button class="ai-chip" id="btn-render-plan" type="button" disabled title="Export saved requirements and interior and exterior render jobs">Render plan</button>
            </div>
            <button class="ai-engine-badge" id="ai-engine-badge" type="button" title="Design commands run locally. AI is not connected.">
              <span class="engine-badge-dot"></span>
              <span class="engine-badge-text" id="engine-badge-text">Local designer</span>
            </button>
          </div>
          <div class="ai-input-row">
            <div class="ai-icon">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/></svg>
            </div>
            <input type="text" aria-label="Describe a house or a design change" id="ai-prompt-input" class="ai-prompt-input" placeholder="Try: change living room floor to oak" />
            <button class="btn btn-primary" id="btn-ai-submit">Preview</button>
          </div>
          <div class="ai-status" id="ai-status" role="alert" aria-live="polite"></div>
        </div>

        <div class="cad-statusbar" aria-label="CAD drafting status">
          <span id="cad-coords">X: 0.00 m · Z: 0.00 m</span>
          <span id="cad-measure-readout">Tool: Select</span>
          <span id="cad-snap-readout">Snap: 0.10 m</span>
          <span id="cad-zoom-readout">100%</span>
          <span>METERS</span>
        </div>
      </div>

      <aside class="panel-properties" id="properties-container" aria-label="Properties"></aside>
    </main>
  </div>

  <div class="modal-backdrop" id="modal-ai-settings">
    <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="ai-settings-title">
      <div class="modal-title" id="ai-settings-title">AI settings</div>
      <div class="modal-desc">
        Hosted AI is configured on the server — no key is needed, stored or sent from your browser. When the server has hosted AI enabled, a command the local rules cannot handle is sent to an AI service with only your text and the selected room, and the result is always previewed before you apply it.
      </div>
      <div class="prop-group">
        <div class="prop-label">AI model</div>
        <select id="ai-model-select" class="input-select">
          <option value="z-ai/glm-5.3-flash" selected>GLM 5.3 Flash (z-ai/glm-5.3-flash) — Recommended</option>
          <option value="meta/llama-3.3-70b-instruct">Llama 3.3 70B Instruct (meta/llama-3.3-70b-instruct)</option>
          <option value="deepseek-ai/deepseek-r1">DeepSeek R1 (deepseek-ai/deepseek-r1)</option>
          <option value="qwen/qwen2.5-72b-instruct">Qwen 2.5 72B Instruct (qwen/qwen2.5-72b-instruct)</option>
        </select>
      </div>
      <div class="modal-actions">
        <button class="btn btn-secondary" id="btn-close-ai-settings">Cancel</button>
        <button class="btn btn-primary" id="btn-save-ai-settings">Save</button>
      </div>
    </div>
  </div>`;
}

export function mountCadWorkstation(options: CadWorkstationOptions): CadWorkstationHandle {
  const { root, engine, storageKey, onSwitchToSimple, ownAutosave = true } = options;
  const events = new AbortController();
  const cleanups: (() => void)[] = [];
  let selectedEntity: SelectedEntity | null = null;
  let viewMode: '2d' | 'split' | '3d' = 'split';

  const q = <T extends HTMLElement>(id: string): T | null =>
    root.querySelector<T>(`#${CSS.escape(id)}`) ?? (document.getElementById(id) as T | null);

  const pane2D = q<HTMLElement>('pane-2d')!;
  const pane3D = q<HTMLElement>('pane-3d')!;
  const layersContainer = q<HTMLElement>('layers-container')!;
  const propertiesContainer = q<HTMLElement>('properties-container')!;

  const btnUndo = q<HTMLButtonElement>('btn-undo')!;
  const btnRedo = q<HTMLButtonElement>('btn-redo')!;
  const saveText = q<HTMLElement>('save-text')!;
  const projectTitle = q<HTMLInputElement>('project-title')!;

  const aiInput = q<HTMLInputElement>('ai-prompt-input')!;
  const aiSubmit = q<HTMLButtonElement>('btn-ai-submit')!;
  const aiStatus = q<HTMLElement>('ai-status')!;
  let statusTimeout: ReturnType<typeof setTimeout> | null = null;
  function showStatus(message: string, type: 'error' | 'success' | 'loading') {
    if (statusTimeout) clearTimeout(statusTimeout);
    aiStatus.className = `ai-status visible ${type}`;
    aiStatus.textContent = message;
    options.onExternalStatus?.(message, type);
  }
  window.addEventListener('mopple-error', event => showStatus(String((event as CustomEvent).detail), 'error'), {
    signal: events.signal,
  });

  const aiEngineBadge = q<HTMLElement>('ai-engine-badge');
  const engineBadgeText = q<HTMLElement>('engine-badge-text');

  const aiSettingsModal = q<HTMLElement>('modal-ai-settings')!;
  const aiModelSelect = q<HTMLSelectElement>('ai-model-select');
  const btnSaveAiSettings = q<HTMLButtonElement>('btn-save-ai-settings')!;
  const btnCloseAiSettings = q<HTMLButtonElement>('btn-close-ai-settings')!;

  const coordsEl = q<HTMLElement>('cad-coords');
  const measureEl = q<HTMLElement>('cad-measure-readout');
  const zoomEl = q<HTMLElement>('cad-zoom-readout');
  const snapEl = q<HTMLElement>('cad-snap-readout');

  const canvas2d = new Canvas2D(pane2D, {
    engine,
    onSelect: (entity, anchor) => handleSelect(entity, anchor),
    onCursorMove: coords => {
      if (coordsEl) coordsEl.textContent = coords ? `X: ${coords.x.toFixed(2)} m · Z: ${coords.z.toFixed(2)} m` : 'X: — · Z: —';
    },
    onZoomChange: pct => {
      if (zoomEl) zoomEl.textContent = `${pct}%`;
    },
    onMeasureChange: m => {
      if (measureEl) {
        measureEl.textContent = m
          ? `Tape: ${m.length.toFixed(2)} m (Δx ${Math.abs(m.dx).toFixed(2)} · Δz ${Math.abs(m.dz).toFixed(2)})`
          : `Tool: ${canvas2d.getToolMode() === 'measure' ? 'Measure (drag 2 points)' : 'Select'}`;
      }
    },
  });

  const cadMenus = [
    { btn: q<HTMLElement>('cad-file-toggle'), menu: q<HTMLElement>('cad-file-menu') },
    { btn: q<HTMLElement>('cad-export-toggle'), menu: q<HTMLElement>('cad-export-menu') },
  ];
  const closeCadMenus = (except?: HTMLElement | null) => {
    for (const m of cadMenus) {
      if (m.menu && m.menu !== except) {
        m.menu.hidden = true;
        m.btn?.setAttribute('aria-expanded', 'false');
      }
    }
  };
  for (const m of cadMenus) {
    m.btn?.addEventListener(
      'click',
      e => {
        e.stopPropagation();
        const opening = Boolean(m.menu?.hidden);
        closeCadMenus(opening ? m.menu : null);
        if (m.menu) m.menu.hidden = !opening;
        m.btn?.setAttribute('aria-expanded', String(opening));
      },
      { signal: events.signal },
    );
  }
  document.addEventListener(
    'click',
    e => {
      if (!(e.target as HTMLElement).closest('.cad-dropdown')) closeCadMenus();
    },
    { signal: events.signal },
  );

  const toolSelectBtn = q<HTMLElement>('cad-tool-select');
  const toolMeasureBtn = q<HTMLElement>('cad-tool-measure');
  const snapToggleBtn = q<HTMLElement>('cad-snap-toggle');
  const gridToggleBtn = q<HTMLElement>('cad-grid-toggle');
  const setCadTool = (mode: 'select' | 'measure') => {
    canvas2d.setToolMode(mode);
    toolSelectBtn?.setAttribute('aria-pressed', String(mode === 'select'));
    toolMeasureBtn?.setAttribute('aria-pressed', String(mode === 'measure'));
    if (measureEl) measureEl.textContent = mode === 'measure' ? 'Tool: Measure (drag 2 points)' : 'Tool: Select';
    if (mode === 'measure' && viewMode === '3d') setViewMode('split');
  };
  toolSelectBtn?.addEventListener('click', () => setCadTool('select'), { signal: events.signal });
  toolMeasureBtn?.addEventListener(
    'click',
    () => setCadTool(canvas2d.getToolMode() === 'measure' ? 'select' : 'measure'),
    { signal: events.signal },
  );

  let snapOn = true;
  const toggleSnap = () => {
    snapOn = !snapOn;
    canvas2d.setSnapEnabled(snapOn);
    snapToggleBtn?.setAttribute('aria-pressed', String(snapOn));
    if (snapEl) snapEl.textContent = snapOn ? 'Snap: 0.10 m' : 'Snap: Off';
  };
  snapToggleBtn?.addEventListener('click', toggleSnap, { signal: events.signal });

  let gridOn = true;
  gridToggleBtn?.addEventListener(
    'click',
    () => {
      gridOn = !gridOn;
      canvas2d.setGridVisible(gridOn);
      gridToggleBtn.setAttribute('aria-pressed', String(gridOn));
    },
    { signal: events.signal },
  );

  q<HTMLElement>('cad-branding-toggle')?.addEventListener(
    'click',
    () => {
      closeCadMenus();
      const branding = q<HTMLDetailsElement>('studio-branding');
      if (branding) {
        branding.hidden = false;
        branding.open = true;
      }
    },
    { signal: events.signal },
  );

  let canvas3d: Canvas3D | undefined;
  try {
    canvas3d = new Canvas3D(pane3D, {
      engine,
      onSelect: (entity, anchor) => handleSelect(entity, anchor),
      onError: reportEditorError,
    });
  } catch {
    pane3D.textContent = '3D is unavailable in this browser. You can continue editing in 2D.';
    showStatus('WebGL is unavailable; 2D editing is still available.', 'error');
  }

  canvas3d?.setViewPreset('cutaway');
  cleanups.push(bindQualitySelect(q<HTMLSelectElement>('quality-mode')));
  const studio = createStudio(engine, () => canvas3d, showStatus);
  const viewportContainer = root.querySelector<HTMLElement>('.viewport-container')!;
  const selectionEditor = createSelectionEditor(viewportContainer, engine, preview => studio.review(preview));
  cleanups.push(() => selectionEditor.destroy());
  cleanups.push(() => studio.destroy());
  const composerSlot = root.querySelector('#studio-composer');
  const aiBarEl = root.querySelector('.ai-floating-bar');
  if (composerSlot && aiBarEl) composerSlot.append(aiBarEl);

  for (const format of ['png', 'pdf'] as const) {
    q<HTMLElement>(`export-${format}`)?.addEventListener(
      'click',
      () => {
        track('export_clicked', { format });
        void exportPlan(engine.getSnapshot(), format).catch(e => showStatus(errorMessage(e), 'error'));
      },
      { signal: events.signal },
    );
  }
  q<HTMLElement>('export-3d')?.addEventListener(
    'click',
    () => {
      track('export_clicked', { format: '3d' });
      if (!canvas3d) {
        showStatus('3D is unavailable in this browser.', 'error');
        return;
      }
      void canvas3d
        .screenshot()
        .then(blob => download(blob, 'mopple-3d.png'))
        .catch(e => showStatus(errorMessage(e), 'error'));
    },
    { signal: events.signal },
  );
  q<HTMLElement>('export-glb')?.addEventListener(
    'click',
    () => {
      closeCadMenus();
      track('export_clicked', { format: 'glb' });
      if (!canvas3d) {
        showStatus('3D is unavailable in this browser.', 'error');
        return;
      }
      void canvas3d
        .exportGlb()
        .then(blob => download(blob, 'mopple-home.glb'))
        .catch(e => showStatus(errorMessage(e), 'error'));
    },
    { signal: events.signal },
  );
  q<HTMLElement>('export-dxf')?.addEventListener(
    'click',
    () => {
      closeCadMenus();
      track('export_clicked', { format: 'dxf' });
      const floorId = floorPicker?.value || engine.getSnapshot().building.floors[0]?.id;
      const dxf = planDxf(engine.getSnapshot(), floorId);
      download(new Blob([dxf], { type: 'application/dxf;charset=utf-8' }), `mopple-plan-${floorId ?? 'floor'}.dxf`);
      showStatus('CAD DXF plan exported (meters).', 'success');
    },
    { signal: events.signal },
  );
  q<HTMLElement>('export-materials-csv')?.addEventListener(
    'click',
    () => {
      closeCadMenus();
      track('export_clicked', { format: 'materials-csv' });
      const blob = new Blob([materialsCsv(materialsSchedule(engine.getSnapshot()))], {
        type: 'text/csv;charset=utf-8',
      });
      download(blob, 'mopple-materials.csv');
    },
    { signal: events.signal },
  );
  q<HTMLElement>('export-materials-pdf')?.addEventListener(
    'click',
    () => {
      closeCadMenus();
      track('export_clicked', { format: 'materials-pdf' });
      try {
        download(materialsPdf(engine.getSnapshot()), 'mopple-materials.pdf');
      } catch (e) {
        showStatus(errorMessage(e), 'error');
      }
    },
    { signal: events.signal },
  );
  root.querySelectorAll<HTMLButtonElement>('[data-cad-export]').forEach(btn =>
    btn.addEventListener(
      'click',
      () => {
        closeCadMenus();
        const kind = btn.dataset.cadExport;
        if (kind === 'delivery') q<HTMLElement>('btn-delivery')?.click();
        else if (kind === 'png') q<HTMLElement>('export-png')?.click();
        else if (kind === 'pdf') q<HTMLElement>('export-pdf')?.click();
        else if (kind === '3d') q<HTMLElement>('export-3d')?.click();
      },
      { signal: events.signal },
    ),
  );
  initStudioBranding();
  q<HTMLElement>('share-home')?.addEventListener(
    'click',
    () => {
      closeCadMenus();
      void shareHome(engine.getSnapshot())
        .then(async url => {
          track('home_shared');
          try {
            await navigator.clipboard.writeText(url);
            showStatus('Read-only share link copied.', 'success');
          } catch {
            const link = document.createElement('a');
            link.href = url;
            link.textContent = 'Open your share link';
            link.target = '_blank';
            link.rel = 'noopener';
            root.querySelector('.cad-statusbar')?.append(link);
            showStatus('Share link ready. Open it to copy the address.', 'success');
          }
        })
        .catch(e => showStatus(errorMessage(e), 'error'));
    },
    { signal: events.signal },
  );
  const architectureControls = canvas3d
    ? createArchitectureControls(pane3D, engine, canvas3d, entity => handleSelect(entity))
    : undefined;
  architectureControls?.setView('cutaway');
  if (architectureControls) cleanups.push(() => architectureControls.destroy());
  pane3D.querySelector<HTMLDetailsElement>('details.measurement-schedule')?.addEventListener(
    'toggle',
    event => {
      if ((event.target as HTMLDetailsElement).open) selectionEditor.setSelection(null);
    },
    { signal: events.signal },
  );

  const layersPanel = new LayersPanel(layersContainer, {
    engine,
    onSelect: entity => handleSelect(entity),
    onAddFurniture: kind => handleAddFurniture(kind),
    onDeleteSelected: () => handleDeleteSelected(),
  });

  const propertyPanel = new PropertyPanel(propertiesContainer, {
    engine,
    onExport: () => handleExport(),
    onImport: () => triggerFileInput(),
    onDeleteSelected: () => handleDeleteSelected(),
    onOpenAiSettings: () => openAiSettings(),
  });

  function handleSelect(entity: SelectedEntity | null, anchor?: SelectionAnchor) {
    selectedEntity = entity;
    canvas2d.setSelection(entity);
    canvas3d?.setSelection(entity);
    layersPanel.setSelection(entity);
    propertyPanel.setSelection(entity);
    selectionEditor.setSelection(entity, anchor);
  }

  function handleAddFurniture(kind: MoppleInteriorObject['kind']) {
    const p = engine.getSnapshot();
    const rooms = p.building.rooms;
    let targetRoom = rooms[0];
    let posX = 0,
      posZ = 0;

    if (selectedEntity?.type === 'room') {
      const found = rooms.find(r => r.id === selectedEntity?.id);
      if (found) targetRoom = found;
    }

    if (targetRoom) {
      const poly = roomPolygon(p, targetRoom);
      if (poly.length > 0) {
        const xs = poly.map(v => v.x),
          zs = poly.map(v => v.z);
        posX = (Math.min(...xs) + Math.max(...xs)) / 2;
        posZ = (Math.min(...zs) + Math.max(...zs)) / 2;
      }
    }

    if (!targetRoom) throw new Error('Create a house before adding furniture.');

    const newObj: MoppleInteriorObject = {
      id: `object_${kind}_${crypto.randomUUID()}`,
      assetId: `${kind}_item`,
      kind,
      roomId: targetRoom.id,
      position: {
        x: Math.round(posX * 10) / 10,
        y: p.building.floors.find(f => f.id === targetRoom.floorId)!.elevation,
        z: Math.round(posZ * 10) / 10,
      },
      rotation: { x: 0, y: 0, z: 0 },
      scale: { x: 1, y: 1, z: 1 },
    };

    engine.addInteriorObject(newObj);
    handleSelect({ type: 'object', id: newObj.id });
  }

  function handleDeleteSelected() {
    if (!selectedEntity) return;
    try {
      if (selectedEntity.type === 'object') {
        engine.removeInteriorObject(selectedEntity.id);
      } else if (selectedEntity.type === 'room') {
        engine.removeRoom(selectedEntity.id);
      } else if (selectedEntity.type === 'wall') {
        engine.removeWall(selectedEntity.id);
      }
      handleSelect(null);
    } catch (err) {
      reportEditorError(err);
    }
  }

  function setViewMode(mode: '2d' | 'split' | '3d') {
    viewMode = mode;
    root.querySelectorAll('.view-tab').forEach(tab => {
      const active = (tab as HTMLElement).dataset.view === mode;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', String(active));
      (tab as HTMLElement).tabIndex = active ? 0 : -1;
    });

    if (mode === '2d') {
      pane2D.classList.remove('hidden', 'split-left');
      pane3D.classList.add('hidden');
    } else if (mode === '3d') {
      pane2D.classList.add('hidden');
      pane3D.classList.remove('hidden');
    } else {
      pane2D.classList.remove('hidden');
      pane2D.classList.add('split-left');
      pane3D.classList.remove('hidden');
    }
  }

  root.querySelectorAll('.view-tab').forEach(tab => {
    tab.addEventListener(
      'click',
      () => {
        const mode = (tab as HTMLElement).dataset.view as '2d' | 'split' | '3d';
        if (mode) setViewMode(mode);
      },
      { signal: events.signal },
    );
  });

  function syncHistoryState() {
    btnUndo.disabled = !engine.canUndo;
    btnUndo.classList.toggle('disabled', !engine.canUndo);
    btnRedo.disabled = !engine.canRedo;
    btnRedo.classList.toggle('disabled', !engine.canRedo);
  }

  btnUndo.addEventListener(
    'click',
    () => {
      if (engine.undo()) handleSelect(null);
    },
    { signal: events.signal },
  );

  btnRedo.addEventListener(
    'click',
    () => {
      if (engine.redo()) handleSelect(null);
    },
    { signal: events.signal },
  );

  cleanups.push(engine.subscribeHistory(() => syncHistoryState()));
  syncHistoryState();

  let saveDebounceTimer: number | null = null;
  let pendingSave = false;
  function flushSave() {
    if (saveDebounceTimer !== null) clearTimeout(saveDebounceTimer);
    saveDebounceTimer = null;
    if (!ownAutosave || !pendingSave) return;
    const saveRevision = engine.revision;
    try {
      localStorage.setItem(storageKey, engine.saveProject());
      pendingSave = false;
      saveText.textContent = 'Saved locally';
      void saveHome(engine.getSnapshot())
        .then(() => {
          if (engine.revision === saveRevision) saveText.textContent = saveLocation();
          track('home_saved');
        })
        .catch(() => {
          if (engine.revision === saveRevision) saveText.textContent = 'Saved locally';
        });
    } catch {
      saveText.textContent = 'Not saved';
      showStatus('Browser storage is unavailable or full. Export your project to keep your changes.', 'error');
    }
  }
  projectTitle.value = engine.getSnapshot().project.name;
  cleanups.push(
    engine.subscribe(p => {
      projectTitle.value = p.project.name;
      syncFloorPicker();
      if (ownAutosave) {
        pendingSave = true;
        saveText.textContent = 'Saving…';
        if (saveDebounceTimer !== null) clearTimeout(saveDebounceTimer);
        saveDebounceTimer = window.setTimeout(flushSave, 600);
      } else {
        saveText.textContent = 'Synced';
      }
    }),
  );
  if (ownAutosave) {
    window.addEventListener('pagehide', flushSave, { signal: events.signal });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) flushSave();
    }, { signal: events.signal });
    window.addEventListener(
      'beforeunload',
      event => {
        flushSave();
        if (pendingSave) {
          event.preventDefault();
          event.returnValue = '';
        }
      },
      { signal: events.signal },
    );
  }
  projectTitle.addEventListener(
    'change',
    () => {
      try {
        engine.renameProject(projectTitle.value.trim() || 'Untitled project');
      } catch (error) {
        reportEditorError(error);
        projectTitle.value = engine.getSnapshot().project.name;
      }
    },
    { signal: events.signal },
  );

  function handleExport() {
    downloadMoppleFile(engine);
  }
  q<HTMLElement>('btn-export')?.addEventListener('click', handleExport, { signal: events.signal });

  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = '.mopple';
  fileInput.style.display = 'none';
  document.body.appendChild(fileInput);

  function triggerFileInput() {
    fileInput.click();
  }
  q<HTMLElement>('btn-import')?.addEventListener('click', triggerFileInput, { signal: events.signal });

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    try {
      await importMoppleFile(engine, file);
      handleSelect(null);
      canvas2d.resetView();
      canvas3d?.resetCamera();
    } catch (err) {
      reportEditorError(err);
    } finally {
      fileInput.value = '';
    }
  });

  window.addEventListener('dragover', e => e.preventDefault(), { signal: events.signal });
  window.addEventListener(
    'drop',
    async e => {
      e.preventDefault();
      const file = e.dataTransfer?.files?.[0];
      if (file && /\.mopple$/i.test(file.name)) {
        try {
          await importMoppleFile(engine, file);
          handleSelect(null);
          canvas2d.resetView();
          canvas3d?.resetCamera();
        } catch (err) {
          reportEditorError(err);
        }
      }
    },
    { signal: events.signal },
  );

  function updateEngineBadge() {
    if (!aiEngineBadge || !engineBadgeText) return;
    engineBadgeText.textContent = 'Local designer';
    aiEngineBadge.title = 'Design commands run locally. AI is not connected.';
  }
  updateEngineBadge();
  aiEngineBadge?.addEventListener(
    'click',
    () => showStatus('Commands and captures run locally. AI can be connected later.', 'success'),
    { signal: events.signal },
  );

  const houseBrief = createBriefDialog(engine, () => {
    track('home_generated', { source: 'local_architecture' });
    aiInput.value = '';
    handleSelect(null);
    canvas2d.resetView();
    canvas3d?.setFloor(engine.getSnapshot().building.floors[0]?.id ?? null);
    canvas3d?.resetCamera();
    const level = pane3D.querySelector<HTMLSelectElement>('#architecture-floor');
    if (level) level.value = engine.getSnapshot().building.floors[0]?.id ?? '';
    showStatus('Your home is ready. Compare finishes, capture room views, or export the complete design.', 'success');
  });
  const renderPlanButton = q<HTMLButtonElement>('btn-render-plan')!;
  function syncRenderPlan() {
    renderPlanButton.disabled = !engine.getSnapshot().metadata.designBrief;
  }
  syncRenderPlan();
  cleanups.push(engine.subscribe(syncRenderPlan));
  renderPlanButton.addEventListener(
    'click',
    () => {
      try {
        const plan = createGenerationPlan(engine.getSnapshot());
        const url = URL.createObjectURL(new Blob([JSON.stringify(plan, null, 2)], { type: 'application/json' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = 'mopple-generation-plan.json';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch (error) {
        reportEditorError(error);
      }
    },
    { signal: events.signal },
  );
  cleanups.push(() => houseBrief.destroy());
  q<HTMLElement>('btn-house-brief')?.addEventListener('click', () => { if (!aiBusy) houseBrief.open(); }, { signal: events.signal });

  const renderGallery = createRenderGalleryDialog(engine, () => canvas3d);
  cleanups.push(() => renderGallery.destroy());
  q<HTMLElement>('btn-open-gallery')?.addEventListener('click', () => { if (!aiBusy) renderGallery.open(); }, { signal: events.signal });

  q<HTMLElement>('studio-edit-brief')?.addEventListener('click', () => houseBrief.open(), { signal: events.signal });
  q<HTMLElement>('btn-new-home')?.addEventListener('click', () => houseBrief.open('Describe your new home', true), { signal: events.signal });

  const hostedAi = aiFallbackClientEnabled();
  if (hostedAi) {
    const inputRow = root.querySelector('.ai-floating-bar .ai-input-row');
    if (inputRow?.parentElement) {
      const notice = document.createElement('p');
      notice.className = 'ai-privacy-note';
      notice.textContent = aiNoticeText();
      inputRow.after(notice);
    }
  }
  let aiBusy = false;
  let aiAbort: AbortController | null = null;
  const aiBar = root.querySelector<HTMLElement>('.ai-floating-bar');
  async function runAiPrompt(promptText: string) {
    if (aiBusy) return;
    const text = promptText.trim();
    if (!text) {
      showStatus('Enter a house description or a change to make.', 'error');
      aiInput.focus();
      return;
    }
    if (isHouseRequest(text)) {
      houseBrief.open(text);
      return;
    }
    aiBusy = true;
    aiBar?.classList.add('is-thinking');
    aiSubmit.disabled = !hostedAi;
    if (hostedAi) aiSubmit.textContent = aiCancelLabel();
    root.querySelectorAll<HTMLButtonElement>('.ai-chip').forEach(b => (b.disabled = true));
    showStatus(aiThinkingLabel(), 'loading');
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    try {
      const preview = hostedAi
        ? await previewEditWithAi(engine, text, selectedEntity ?? undefined, { signal: (aiAbort = new AbortController()).signal })
        : previewLocalEdit(engine, text, selectedEntity?.id);
      studio.review(preview);
      showStatus('Preview ready. Review the change before applying it.', 'success');
      aiInput.value = '';
    } catch (error) {
      showStatus(hostedAi ? aiStateMessage(error) : errorMessage(error), 'error');
    } finally {
      aiBusy = false;
      aiAbort = null;
      aiBar?.classList.remove('is-thinking');
      aiSubmit.disabled = false;
      aiSubmit.textContent = 'Preview';
      root.querySelectorAll<HTMLButtonElement>('.ai-chip').forEach(b => (b.disabled = false));
      syncRenderPlan();
    }
  }
  aiSubmit.addEventListener(
    'click',
    () => {
      if (hostedAi && aiBusy && aiAbort) {
        aiAbort.abort();
        return;
      }
      void runAiPrompt(aiInput.value);
    },
    { signal: events.signal },
  );
  aiInput.addEventListener(
    'keydown',
    e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        void runAiPrompt(aiInput.value);
      }
    },
    { signal: events.signal },
  );
  root.querySelectorAll<HTMLButtonElement>('.ai-chip[data-prompt]').forEach(chip =>
    chip.addEventListener(
      'click',
      () => {
        aiInput.value = chip.dataset.prompt || '';
        void runAiPrompt(aiInput.value);
      },
      { signal: events.signal },
    ),
  );

  const editorApp = q<HTMLElement>('editor-app') ?? root;
  let modalTrigger: HTMLElement | null = null;
  function openAiSettings() {
    modalTrigger = document.activeElement as HTMLElement | null;
    if (aiModelSelect) aiModelSelect.value = getStoredModel();
    aiSettingsModal.classList.add('show');
    editorApp.inert = true;
    (aiModelSelect ?? btnCloseAiSettings).focus();
  }
  function closeAiSettings() {
    aiSettingsModal.classList.remove('show');
    editorApp.inert = false;
    modalTrigger?.focus();
  }
  q<HTMLElement>('btn-ai-settings')?.addEventListener('click', openAiSettings, { signal: events.signal });
  btnCloseAiSettings.addEventListener('click', closeAiSettings, { signal: events.signal });
  aiSettingsModal.addEventListener(
    'click',
    e => {
      if (e.target === aiSettingsModal) closeAiSettings();
    },
    { signal: events.signal },
  );
  aiSettingsModal.addEventListener(
    'keydown',
    event => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        closeAiSettings();
      }
      if (event.key === 'Tab') {
        const controls = [...aiSettingsModal.querySelectorAll<HTMLElement>('input, select, button, a')];
        const first = controls[0],
          last = controls.at(-1)!;
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    },
    { signal: events.signal },
  );
  btnSaveAiSettings.addEventListener(
    'click',
    () => {
      if (aiModelSelect) setStoredModel(aiModelSelect.value);
      closeAiSettings();
      showStatus('AI preferences saved.', 'success');
      if (statusTimeout) clearTimeout(statusTimeout);
      statusTimeout = setTimeout(() => aiStatus.classList.remove('visible'), 4000);
    },
    { signal: events.signal },
  );

  q<HTMLElement>('hud-zoom-in')?.addEventListener('click', () => canvas2d.zoomIn(), { signal: events.signal });
  q<HTMLElement>('hud-zoom-out')?.addEventListener('click', () => canvas2d.zoomOut(), { signal: events.signal });
  q<HTMLElement>('hud-reset')?.addEventListener(
    'click',
    () => {
      canvas2d.resetView();
      canvas3d?.resetCamera();
    },
    { signal: events.signal },
  );
  q<HTMLElement>('hud-view-iso')?.addEventListener(
    'click',
    () => {
      canvas3d?.setViewPreset('isometric');
      architectureControls?.setView('isometric');
    },
    { signal: events.signal },
  );
  q<HTMLElement>('hud-view-top')?.addEventListener(
    'click',
    () => {
      canvas3d?.setViewPreset('top');
      architectureControls?.setView('top');
    },
    { signal: events.signal },
  );
  q<HTMLElement>('hud-view-cutaway')?.addEventListener(
    'click',
    () => {
      canvas3d?.setViewPreset('cutaway');
      architectureControls?.setView('cutaway');
    },
    { signal: events.signal },
  );

  const solarPanel = q<HTMLElement>('solar-study-panel');
  const btnSolar = q<HTMLButtonElement>('btn-solar');
  const hudSolarToggle = q<HTMLButtonElement>('hud-solar-toggle');
  const solarCloseBtn = q<HTMLButtonElement>('solar-close-btn');
  const solarTimelapseBtn = q<HTMLButtonElement>('solar-timelapse-btn');
  const solarTimeSlider = q<HTMLInputElement>('solar-time-slider');
  const solarTimeLabel = q<HTMLElement>('solar-time-label');
  const solarClockDisplay = q<HTMLElement>('solar-clock-display');
  const solarPeriodBadge = q<HTMLElement>('solar-period-badge');
  const solarDateSlider = q<HTMLInputElement>('solar-date-slider');
  const solarDateLabel = q<HTMLElement>('solar-date-label');
  const solarHeliodonCheck = q<HTMLInputElement>('solar-heliodon-check');
  const solarElevationVal = q<HTMLElement>('solar-elevation-val');
  const solarAzimuthVal = q<HTMLElement>('solar-azimuth-val');
  const solarDaylightVal = q<HTMLElement>('solar-daylight-val');
  const solarLocVal = q<HTMLElement>('solar-loc-val');

  const sunMode = q<HTMLSelectElement>('sun-mode')!;
  const sunAzimuth = q<HTMLInputElement>('sun-azimuth')!;
  const sunElevation = q<HTMLInputElement>('sun-elevation')!;
  const sunWarmth = q<HTMLInputElement>('sun-warmth');
  const sunIntensity = q<HTMLInputElement>('sun-intensity');
  const sunWarmthVal = q<HTMLElement>('sun-warmth-value');
  const sunIntensityVal = q<HTMLElement>('sun-intensity-value');

  function readSun(): MoppleSun {
    return {
      mode: sunMode.value as MoppleSun['mode'],
      azimuth: Number(sunAzimuth.value),
      elevation: Number(sunElevation.value),
      warmth: sunWarmth ? Math.round((Number(sunWarmth.value) / 100) * 100) / 100 : undefined,
      intensity: sunIntensity ? Number(sunIntensity.value) : undefined,
    };
  }

  function syncSun(sun = engine.getSnapshot().metadata.sun ?? DEFAULT_SUN) {
    sunMode.value = sun.mode;
    sunAzimuth.value = String(sun.azimuth);
    sunElevation.value = String(sun.elevation);
    const warmthPercent = Math.round((sun.warmth ?? DEFAULT_SUN.warmth ?? 0.35) * 100);
    const intensityVal = sun.intensity ?? DEFAULT_SUN.intensity ?? 2.8;
    if (sunWarmth) sunWarmth.value = String(warmthPercent);
    if (sunIntensity) sunIntensity.value = String(intensityVal);
    q<HTMLElement>('sun-azimuth-value')!.textContent = `${sun.azimuth}°`;
    q<HTMLElement>('sun-elevation-value')!.textContent = `${sun.elevation}°`;
    if (sunWarmthVal) sunWarmthVal.textContent = `${warmthPercent}%`;
    if (sunIntensityVal) sunIntensityVal.textContent = `${intensityVal.toFixed(1)}`;
    const manual = sun.mode === 'manual';
    sunAzimuth.disabled = !manual;
    sunElevation.disabled = !manual;
    if (sunWarmth) sunWarmth.disabled = !manual;
    if (sunIntensity) sunIntensity.disabled = !manual;
    for (const el of [solarTimeSlider, solarDateSlider, solarTimelapseBtn, solarHeliodonCheck]) if (el) el.disabled = manual;
    root.querySelectorAll<HTMLButtonElement>('.solar-pill-btn').forEach(button => (button.disabled = manual));
    root.querySelectorAll<HTMLElement>('.solar-readout-row, [data-solar-auto]').forEach(element => (element.hidden = manual));
    updateSolarUI();
  }

  const sunSliders = [sunAzimuth, sunElevation];
  if (sunWarmth) sunSliders.push(sunWarmth);
  if (sunIntensity) sunSliders.push(sunIntensity);

  for (const slider of sunSliders) {
    slider.addEventListener(
      'input',
      () => {
        const sun = readSun();
        canvas3d?.previewSun(sun);
        syncSun(sun);
      },
      { signal: events.signal },
    );
    slider.addEventListener('change', () => engine.applyOperations({ operations: [{ type: 'update_sun', sun: readSun() }] }), {
      signal: events.signal,
    });
  }
  sunMode.addEventListener(
    'change',
    () => {
      canvas3d?.stopTimelapse();
      if (solarTimelapseBtn) solarTimelapseBtn.textContent = '▶ Play';
      engine.applyOperations({ operations: [{ type: 'update_sun', sun: readSun() }] });
    },
    { signal: events.signal },
  );
  cleanups.push(engine.subscribe(() => syncSun()));
  syncSun();

  function formatClockTime(decimalHours: number): string {
    const totalMinutes = Math.round(decimalHours * 60);
    const hrs = Math.floor(totalMinutes / 60) % 24;
    const mins = totalMinutes % 60;
    return `${hrs.toString().padStart(2, '0')}:${mins.toString().padStart(2, '0')}`;
  }

  function updateSolarUI() {
    if (!canvas3d) return;
    const time = canvas3d.getSolarTime();
    const metrics = canvas3d.getSolarMetrics();
    const clockStr = formatClockTime(time);

    if (solarClockDisplay) solarClockDisplay.textContent = sunMode.value === 'manual' ? 'Manual' : clockStr;
    if (solarTimeLabel) solarTimeLabel.textContent = clockStr;
    if (solarTimeSlider) solarTimeSlider.value = time.toFixed(1);

    if (solarPeriodBadge) {
      if (metrics.isGoldenHour) {
        solarPeriodBadge.textContent = 'Golden Hour';
        solarPeriodBadge.style.color = '#fd5321';
        solarPeriodBadge.style.background = 'rgba(253, 83, 33, 0.14)';
      } else if (metrics.isDaylight) {
        solarPeriodBadge.textContent = 'Daylight';
        solarPeriodBadge.style.color = '#007aff';
        solarPeriodBadge.style.background = 'rgba(0, 122, 255, 0.1)';
      } else if (metrics.elevationDeg > -6) {
        solarPeriodBadge.textContent = 'Twilight';
        solarPeriodBadge.style.color = '#001011';
        solarPeriodBadge.style.background = '#ededea';
      } else {
        solarPeriodBadge.textContent = 'Night';
        solarPeriodBadge.style.color = '#4a4b48';
        solarPeriodBadge.style.background = '#ededea';
      }
    }

    if (solarElevationVal) solarElevationVal.textContent = `${metrics.elevationDeg.toFixed(1)}°`;
    if (solarAzimuthVal) solarAzimuthVal.textContent = `${metrics.azimuthDeg.toFixed(1)}°`;
    if (solarDaylightVal) {
      const rise = formatClockTime(metrics.sunriseHour);
      const set = formatClockTime(metrics.sunsetHour);
      solarDaylightVal.textContent = sunMode.value === 'manual' ? 'Manual light' : `${rise} — ${set}`;
    }

    const geo = engine.getGeo() ?? DEFAULT_GEO;
    if (solarLocVal) {
      solarLocVal.textContent = sunMode.value === 'manual' ? 'Scene compass' : `${geo.city ?? 'Imported site'} (solar time)`;
    }
  }

  let isSolarOpen = false;
  function toggleSolarPanel(open?: boolean) {
    isSolarOpen = open ?? !isSolarOpen;
    if (solarPanel) {
      solarPanel.style.display = isSolarOpen ? 'flex' : 'none';
      if (isSolarOpen) {
        if (viewMode === '2d') setViewMode('split');
        updateSolarUI();
      }
    }
    if (!isSolarOpen) {
      canvas3d?.stopTimelapse();
      isTimelapsePlaying = false;
      if (solarTimelapseBtn) solarTimelapseBtn.textContent = 'Play';
    }
    btnSolar?.setAttribute('aria-expanded', String(isSolarOpen));
    hudSolarToggle?.setAttribute('aria-expanded', String(isSolarOpen));
    btnSolar?.classList.toggle('active', isSolarOpen);
    hudSolarToggle?.classList.toggle('active', isSolarOpen);
  }

  btnSolar?.addEventListener('click', () => toggleSolarPanel(), { signal: events.signal });
  hudSolarToggle?.addEventListener('click', () => toggleSolarPanel(), { signal: events.signal });
  solarCloseBtn?.addEventListener('click', () => toggleSolarPanel(false), { signal: events.signal });

  solarTimeSlider?.addEventListener(
    'input',
    () => {
      if (!canvas3d) return;
      canvas3d.setSolarTime(parseFloat(solarTimeSlider.value));
      updateSolarUI();
    },
    { signal: events.signal },
  );

  solarDateSlider?.addEventListener(
    'input',
    () => {
      if (!canvas3d) return;
      const day = parseInt(solarDateSlider.value, 10);
      const date = new Date(new Date().getFullYear(), 0, day);
      canvas3d.setSolarDate(date);
      const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      let season = '';
      if (day >= 79 && day <= 171) season = '(Spring)';
      else if (day >= 172 && day <= 265) season = '(Summer)';
      else if (day >= 266 && day <= 354) season = '(Autumn)';
      else season = '(Winter)';
      if (solarDateLabel) solarDateLabel.textContent = `${monthNames[date.getMonth()]} ${date.getDate()} ${season}`;
      updateSolarUI();
    },
    { signal: events.signal },
  );

  solarHeliodonCheck?.addEventListener('change', () => canvas3d?.setHeliodonVisible(Boolean(solarHeliodonCheck?.checked)), {
    signal: events.signal,
  });

  root.querySelectorAll<HTMLButtonElement>('.solar-pill-btn').forEach(btn =>
    btn.addEventListener(
      'click',
      () => {
        if (!canvas3d) return;
        canvas3d.setSolarTime(parseFloat(btn.dataset.time || '12'));
        updateSolarUI();
      },
      { signal: events.signal },
    ),
  );

  let isTimelapsePlaying = false;
  solarTimelapseBtn?.addEventListener(
    'click',
    () => {
      if (!canvas3d) return;
      isTimelapsePlaying = canvas3d.toggleTimelapse(() => updateSolarUI());
      if (solarTimelapseBtn) solarTimelapseBtn.textContent = isTimelapsePlaying ? 'Pause' : 'Play';
    },
    { signal: events.signal },
  );

  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  function syncSolarMotion() {
    if (!solarTimelapseBtn) return;
    solarTimelapseBtn.disabled = reducedMotion.matches;
    solarTimelapseBtn.title = reducedMotion.matches
      ? 'Animated sun study is disabled by your reduced-motion setting. Use the time controls instead.'
      : 'Play a 24-hour sun study';
    if (reducedMotion.matches) {
      canvas3d?.stopTimelapse();
      isTimelapsePlaying = false;
      solarTimelapseBtn.textContent = 'Play';
    }
  }
  syncSolarMotion();
  reducedMotion.addEventListener('change', syncSolarMotion, { signal: events.signal });
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) {
        canvas3d?.stopTimelapse();
        isTimelapsePlaying = false;
        if (solarTimelapseBtn) solarTimelapseBtn.textContent = 'Play';
      }
    },
    { signal: events.signal },
  );

  const triggerSimpleSwitch = () => {
    flushSave();
    onSwitchToSimple?.();
  };
  q<HTMLElement>('switch-to-simple')?.addEventListener('click', triggerSimpleSwitch, { signal: events.signal });
  q<HTMLElement>('mobile-switch-simple')?.addEventListener('click', triggerSimpleSwitch, { signal: events.signal });

  window.addEventListener(
    'keydown',
    e => {
      const target = e.target as HTMLElement;
      if (aiSettingsModal.classList.contains('show') || document.querySelector('dialog[open]')) return;
      if (e.key === 'Escape' && isSolarOpen) {
        toggleSolarPanel(false);
        hudSolarToggle?.focus();
        return;
      }
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return;

      if (e.key.toLowerCase() === 's' && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        toggleSolarPanel();
        return;
      }
      if (e.key.toLowerCase() === 'v' && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        setCadTool('select');
        return;
      }
      if (e.key.toLowerCase() === 'm' && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        setCadTool(canvas2d.getToolMode() === 'measure' ? 'select' : 'measure');
        return;
      }
      if (e.key.toLowerCase() === 'g' && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        toggleSnap();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        if (engine.undo()) handleSelect(null);
        return;
      }
      if (
        ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && e.shiftKey) ||
        ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y')
      ) {
        e.preventDefault();
        if (engine.redo()) handleSelect(null);
        return;
      }
      if (e.key === 'Backspace' || e.key === 'Delete') {
        if (selectedEntity) {
          e.preventDefault();
          handleDeleteSelected();
        }
        return;
      }
      if (e.key === 'Escape') {
        closeCadMenus();
        if (canvas2d.getToolMode() === 'measure') setCadTool('select');
        else handleSelect(null);
        return;
      }
      if (e.key === '1') setViewMode('2d');
      else if (e.key === '2') setViewMode('split');
      else if (e.key === '3') setViewMode('3d');
    },
    { signal: events.signal },
  );

  const floorPicker = q<HTMLSelectElement>('floor-picker')!;
  function syncFloorPicker() {
    const floors = engine.getSnapshot().building.floors;
    const selected = floorPicker?.value;
    if (!floorPicker) return;
    floorPicker.replaceChildren(
      ...floors.map(f => {
        const option = document.createElement('option');
        option.value = f.id;
        option.textContent = f.name;
        return option;
      }),
    );
    floorPicker.value = floors.some(f => f.id === selected) ? selected : floors[0]?.id ?? '';
    if (floorPicker.value) canvas2d.setFloor(floorPicker.value);
  }
  floorPicker.addEventListener(
    'change',
    () => {
      canvas2d.setFloor(floorPicker.value);
      canvas3d?.setFloor(floorPicker.value);
      const picker = pane3D.querySelector<HTMLSelectElement>('#architecture-floor');
      if (picker) picker.value = floorPicker.value;
    },
    { signal: events.signal },
  );
  syncFloorPicker();
  for (const button of root.querySelectorAll<HTMLButtonElement>('[data-panel]')) {
    button.addEventListener(
      'click',
      () => {
        const panel = button.dataset.panel!;
        root
          .querySelectorAll<HTMLElement>('.panel-sidebar, .panel-properties')
          .forEach(p => p.classList.toggle('mobile-open', p.id === panel && !p.classList.contains('mobile-open')));
        root
          .querySelectorAll<HTMLButtonElement>('[data-panel]')
          .forEach(b => b.setAttribute('aria-expanded', String(root.querySelector<HTMLElement>(`#${b.dataset.panel!}`)?.classList.contains('mobile-open') ?? false)));
      },
      { signal: events.signal },
    );
  }
  root.querySelector('.view-switcher')?.addEventListener(
    'keydown',
    event => {
      const e = event as KeyboardEvent;
      if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      e.preventDefault();
      const tabs = [...root.querySelectorAll<HTMLButtonElement>('.view-tab')];
      const i = tabs.indexOf(document.activeElement as HTMLButtonElement);
      const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : 2)) % 3];
      next.click();
      next.focus();
    },
    { signal: events.signal },
  );
  labelControls(root);
  setViewMode(matchMedia('(max-width: 760px)').matches || !canvas3d ? '2d' : 'split');

  function destroy() {
    flushSave();
    events.abort();
    cleanups.forEach(stop => stop());
    canvas2d.destroy();
    canvas3d?.destroy();
    layersPanel.destroy();
    propertyPanel.destroy();
    fileInput.remove();
  }

  return {
    flushSave,
    setViewMode,
    select: handleSelect,
    destroy,
  };
}
