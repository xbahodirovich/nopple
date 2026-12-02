import {initLanguage} from '../i18n/index.ts';
import { createStudio } from './studio.ts';
import { createSelectionEditor } from './selection-editor.ts';
import { previewEditWithAi, previewLocalEdit } from '../project/preview.ts';
import { track } from '../alpha/telemetry.ts';
import { shareHome } from '../alpha/projects.ts';
import { exportPlan, download, materialsPdf, planDxf } from '../alpha/exporters.ts';
import { materialsCsv, materialsSchedule } from '../project/materials.ts';
import { initStudioBranding } from '../alpha/studio-ui.ts';
import { saveHome, saveLocation } from '../alpha/projects.ts';
import { errorMessage, labelControls, reportEditorError } from './ui.ts';
import '../design-v2-tokens.css';
import './editor.css';
import './studio.css';
import { createCourtyardResidence } from '../project/courtyard.ts';
import { downloadMoppleFile, importMoppleFile } from '../project/files.ts';
import { MoppleProjectEngine } from '../project/engine.ts';
import { roomPolygon } from '../project/geometry.ts';
import type { MoppleInteriorObject } from '../project/schema.ts';
import { parseProject } from '../project/validation.ts';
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
import type { MoppleSun } from '../project/schema.ts';
import { DEFAULT_GEO } from './site.ts';

const routeParams=new URLSearchParams(location.search);
const AUTOSAVE_STORAGE_KEY = routeParams.get('home') ? 'mopple_draft_'+routeParams.get('home') : routeParams.get('source')==='courtyard' ? 'mopple_courtyard_studio_v1' : 'mopple_editor_project';

// Initialize Project Engine from local storage or fallback example
function initializeEngine(): MoppleProjectEngine {
  let saved: string | null = null;
  try { saved = localStorage.getItem(AUTOSAVE_STORAGE_KEY); } catch { /* Private browsing may disable storage. */ }
  if (saved) {
    try {
      return new MoppleProjectEngine(parseProject(saved));
    } catch (err) {
      console.warn('Failed to parse autosaved project, falling back to default example:', err);
    }
  }
  return new MoppleProjectEngine(createCourtyardResidence());
}

export function initEditor() {
  track('editor_opened');
  const engine = initializeEngine();
  const events = new AbortController();
  const cleanups: (() => void)[] = [];
  let selectedEntity: SelectedEntity | null = null;
  let viewMode: '2d' | 'split' | '3d' = 'split';

  // DOM elements
  const pane2D = document.getElementById('pane-2d') as HTMLElement;
  const pane3D = document.getElementById('pane-3d') as HTMLElement;
  const layersContainer = document.getElementById('layers-container') as HTMLElement;
  const propertiesContainer = document.getElementById('properties-container') as HTMLElement;

  const btnUndo = document.getElementById('btn-undo') as HTMLButtonElement;
  const btnRedo = document.getElementById('btn-redo') as HTMLButtonElement;
  const saveText = document.getElementById('save-text') as HTMLElement;
  const projectTitle = document.getElementById('project-title') as HTMLInputElement;

  // AI Prompt elements
  const aiInput = document.getElementById('ai-prompt-input') as HTMLInputElement;
  const aiSubmit = document.getElementById('btn-ai-submit') as HTMLButtonElement;
  const aiStatus = document.getElementById('ai-status') as HTMLElement;
  let statusTimeout: ReturnType<typeof setTimeout> | null = null;
  function showStatus(message: string, type: 'error' | 'success' | 'loading') {
    if (statusTimeout) clearTimeout(statusTimeout);
    aiStatus.className = `ai-status visible ${type}`; aiStatus.textContent = message;
  }
  window.addEventListener('mopple-error', event => showStatus(String((event as CustomEvent).detail), 'error'), { signal: events.signal });
  const aiEngineBadge = document.getElementById('ai-engine-badge') as HTMLElement | null;
  const engineBadgeText = document.getElementById('engine-badge-text') as HTMLElement | null;

  // Modals
  const aiSettingsModal = document.getElementById('modal-ai-settings') as HTMLElement;
  const aiModelSelect = document.getElementById('ai-model-select') as HTMLSelectElement | null;
  const btnSaveAiSettings = document.getElementById('btn-save-ai-settings') as HTMLButtonElement;
  const btnCloseAiSettings = document.getElementById('btn-close-ai-settings') as HTMLButtonElement;

  // 1. Instantiate 2D & 3D Renderers
  const coordsEl = document.getElementById('cad-coords');
  const measureEl = document.getElementById('cad-measure-readout');
  const zoomEl = document.getElementById('cad-zoom-readout');
  const snapEl = document.getElementById('cad-snap-readout');

  const canvas2d = new Canvas2D(pane2D, {
    engine,
    onSelect: (entity, anchor) => handleSelect(entity, anchor),
    onCursorMove: (coords) => {
      if (coordsEl) coordsEl.textContent = coords ? `X: ${coords.x.toFixed(2)} m · Z: ${coords.z.toFixed(2)} m` : 'X: — · Z: —';
    },
    onZoomChange: (pct) => {
      if (zoomEl) zoomEl.textContent = `${pct}%`;
    },
    onMeasureChange: (m) => {
      if (measureEl) measureEl.textContent = m ? `Tape: ${m.length.toFixed(2)} m (Δx ${Math.abs(m.dx).toFixed(2)} · Δz ${Math.abs(m.dz).toFixed(2)})` : `Tool: ${canvas2d.getToolMode() === 'measure' ? 'Measure (drag 2 points)' : 'Select'}`;
    },
  });

  // CAD Grouped Menu Popovers (File / Export)
  const cadMenus = [
    { btn: document.getElementById('cad-file-toggle'), menu: document.getElementById('cad-file-menu') },
    { btn: document.getElementById('cad-export-toggle'), menu: document.getElementById('cad-export-menu') },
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
    m.btn?.addEventListener('click', e => {
      e.stopPropagation();
      const opening = Boolean(m.menu?.hidden);
      closeCadMenus(opening ? m.menu : null);
      if (m.menu) m.menu.hidden = !opening;
      m.btn?.setAttribute('aria-expanded', String(opening));
    });
  }
  document.addEventListener('click', e => {
    if (!(e.target as HTMLElement).closest('.cad-dropdown')) closeCadMenus();
  }, { signal: events.signal });

  // CAD Left Tool Rail wiring (Select, Ruler/Measure, Snap, Grid)
  const toolSelectBtn = document.getElementById('cad-tool-select');
  const toolMeasureBtn = document.getElementById('cad-tool-measure');
  const snapToggleBtn = document.getElementById('cad-snap-toggle');
  const gridToggleBtn = document.getElementById('cad-grid-toggle');
  const setCadTool = (mode: 'select' | 'measure') => {
    canvas2d.setToolMode(mode);
    toolSelectBtn?.setAttribute('aria-pressed', String(mode === 'select'));
    toolMeasureBtn?.setAttribute('aria-pressed', String(mode === 'measure'));
    if (measureEl) measureEl.textContent = mode === 'measure' ? 'Tool: Measure (drag 2 points)' : 'Tool: Select';
    if (mode === 'measure' && viewMode === '3d') setViewMode('split');
  };
  toolSelectBtn?.addEventListener('click', () => setCadTool('select'));
  toolMeasureBtn?.addEventListener('click', () => setCadTool(canvas2d.getToolMode() === 'measure' ? 'select' : 'measure'));

  let snapOn = true;
  const toggleSnap = () => {
    snapOn = !snapOn;
    canvas2d.setSnapEnabled(snapOn);
    snapToggleBtn?.setAttribute('aria-pressed', String(snapOn));
    if (snapEl) snapEl.textContent = snapOn ? 'Snap: 0.10 m' : 'Snap: Off';
  };
  snapToggleBtn?.addEventListener('click', toggleSnap);

  let gridOn = true;
  gridToggleBtn?.addEventListener('click', () => {
    gridOn = !gridOn;
    canvas2d.setGridVisible(gridOn);
    gridToggleBtn.setAttribute('aria-pressed', String(gridOn));
  });

  document.getElementById('cad-branding-toggle')?.addEventListener('click', () => {
    closeCadMenus();
    const branding = document.getElementById('studio-branding') as HTMLDetailsElement | null;
    if (branding) {
      branding.hidden = false;
      branding.open = true;
    }
  });

  let canvas3d: Canvas3D | undefined;
  try { canvas3d = new Canvas3D(pane3D, { engine, onSelect: (entity, anchor) => handleSelect(entity, anchor), onError: reportEditorError }); }
  catch { pane3D.textContent = '3D is unavailable in this browser. You can continue editing in 2D.'; showStatus('WebGL is unavailable; 2D editing is still available.', 'error'); }

  canvas3d?.setViewPreset('cutaway');
  cleanups.push(bindQualitySelect(document.getElementById('quality-mode') as HTMLSelectElement | null));
  const studio = createStudio(engine, () => canvas3d, showStatus);
  const selectionEditor=createSelectionEditor(document.querySelector<HTMLElement>('.viewport-container')!,engine,preview=>studio.review(preview));
  cleanups.push(()=>selectionEditor.destroy());
  cleanups.push(() => studio.destroy());
  document.querySelector('#studio-composer')?.append(document.querySelector('.ai-floating-bar')!);

  for (const format of ['png','pdf'] as const) document.getElementById(`export-${format}`)?.addEventListener('click',()=>{ track('export_clicked',{format}); void exportPlan(engine.getSnapshot(),format).catch(e=>showStatus(errorMessage(e),'error')); });
  document.getElementById('export-3d')?.addEventListener('click',()=>{track('export_clicked',{format:'3d'});if(!canvas3d){showStatus('3D is unavailable in this browser.','error');return;}void canvas3d.screenshot().then(blob=>download(blob,'mopple-3d.png')).catch(e=>showStatus(errorMessage(e),'error'));});
  document.getElementById('export-glb')?.addEventListener('click',()=>{closeCadMenus();track('export_clicked',{format:'glb'});if(!canvas3d){showStatus('3D is unavailable in this browser.','error');return;}void canvas3d.exportGlb().then(blob=>download(blob,'mopple-home.glb')).catch(e=>showStatus(errorMessage(e),'error'));});
  document.getElementById('export-dxf')?.addEventListener('click',()=>{closeCadMenus();track('export_clicked',{format:'dxf'});const floorId=floorPicker?.value||engine.getSnapshot().building.floors[0]?.id;const dxf=planDxf(engine.getSnapshot(),floorId);download(new Blob([dxf],{type:'application/dxf;charset=utf-8'}),`mopple-plan-${floorId??'floor'}.dxf`);showStatus('CAD DXF plan exported (meters).','success');});
  document.getElementById('export-materials-csv')?.addEventListener('click',()=>{closeCadMenus();track('export_clicked',{format:'materials-csv'});const blob=new Blob([materialsCsv(materialsSchedule(engine.getSnapshot()))],{type:'text/csv;charset=utf-8'});download(blob,'mopple-materials.csv');});
  document.getElementById('export-materials-pdf')?.addEventListener('click',()=>{closeCadMenus();track('export_clicked',{format:'materials-pdf'});try{download(materialsPdf(engine.getSnapshot()),'mopple-materials.pdf');}catch(e){showStatus(errorMessage(e),'error');}});
  document.querySelectorAll<HTMLButtonElement>('[data-cad-export]').forEach(btn=>btn.addEventListener('click',()=>{
    closeCadMenus();
    const kind=btn.dataset.cadExport;
    if(kind==='delivery')document.getElementById('btn-delivery')?.click();
    else if(kind==='png')document.getElementById('export-png')?.click();
    else if(kind==='pdf')document.getElementById('export-pdf')?.click();
    else if(kind==='3d')document.getElementById('export-3d')?.click();
  }));
  initStudioBranding();
  document.getElementById('share-home')?.addEventListener('click',()=>{closeCadMenus();void shareHome(engine.getSnapshot()).then(async url=>{track('home_shared');try{await navigator.clipboard.writeText(url);showStatus('Read-only share link copied.','success');}catch{const link=document.createElement('a');link.href=url;link.textContent='Open your share link';link.target='_blank';link.rel='noopener';document.querySelector('.cad-statusbar')?.append(link);showStatus('Share link ready. Open it to copy the address.','success');}}).catch(e=>showStatus(errorMessage(e),'error'));});
  const architectureControls = canvas3d ? createArchitectureControls(pane3D, engine, canvas3d, entity => handleSelect(entity)) : undefined;
  architectureControls?.setView('cutaway');
  if (architectureControls) cleanups.push(() => architectureControls.destroy());
  // Opening the measurement schedule dismisses the floating edit prompt so the
  // schedule is fully usable on small screens; the selection itself is kept.
  pane3D.querySelector<HTMLDetailsElement>('details.measurement-schedule')?.addEventListener('toggle', event => {
    if ((event.target as HTMLDetailsElement).open) selectionEditor.setSelection(null);
  });

  // 2. Instantiate Panels
  const layersPanel = new LayersPanel(layersContainer, {
    engine,
    onSelect: (entity) => handleSelect(entity),
    onAddFurniture: (kind) => handleAddFurniture(kind),
    onDeleteSelected: () => handleDeleteSelected(),
  });

  const propertyPanel = new PropertyPanel(propertiesContainer, {
    engine,
    onExport: () => handleExport(),
    onImport: () => triggerFileInput(),
    onDeleteSelected: () => handleDeleteSelected(),
    onOpenAiSettings: () => openAiSettings(),
  });

  // Synchronized Selection Handler
  function handleSelect(entity: SelectedEntity | null, anchor?: SelectionAnchor) {
    selectedEntity = entity;
    canvas2d.setSelection(entity);
    canvas3d?.setSelection(entity);
    layersPanel.setSelection(entity);
    propertyPanel.setSelection(entity);
    selectionEditor.setSelection(entity, anchor);
  }

  // Add Furniture Helper
  function handleAddFurniture(kind: MoppleInteriorObject['kind']) {
    const p = engine.getSnapshot();
    const rooms = p.building.rooms;
    let targetRoom = rooms[0];
    let posX = 0, posZ = 0;

    if (selectedEntity?.type === 'room') {
      const found = rooms.find(r => r.id === selectedEntity?.id);
      if (found) targetRoom = found;
    }

    if (targetRoom) {
      const poly = roomPolygon(p, targetRoom);
      if (poly.length > 0) {
        const xs = poly.map(v => v.x), zs = poly.map(v => v.z);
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
      position: { x: Math.round(posX * 10) / 10, y: p.building.floors.find(f => f.id === targetRoom.floorId)!.elevation, z: Math.round(posZ * 10) / 10 },
      rotation: { x: 0, y: 0, z: 0 },
      scale: { x: 1, y: 1, z: 1 },
    };

    engine.addInteriorObject(newObj);
    handleSelect({ type: 'object', id: newObj.id });
  }

  // Delete Selected Entity Helper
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

  // View Switcher Handler
  function setViewMode(mode: '2d' | 'split' | '3d') {
    viewMode = mode;
    document.querySelectorAll('.view-tab').forEach(tab => {
      const active = (tab as HTMLElement).dataset.view === mode;
      tab.classList.toggle('active', active); tab.setAttribute('aria-selected', String(active));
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

  document.querySelectorAll('.view-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      const mode = (tab as HTMLElement).dataset.view as '2d' | 'split' | '3d';
      if (mode) setViewMode(mode);
    });
  });

  // History Undo / Redo
  function syncHistoryState() {
    btnUndo.disabled = !engine.canUndo;
    btnUndo.classList.toggle('disabled', !engine.canUndo);
    btnRedo.disabled = !engine.canRedo;
    btnRedo.classList.toggle('disabled', !engine.canRedo);
  }

  btnUndo.addEventListener('click', () => {
    if (engine.undo()) {
      handleSelect(null);
    }
  });

  btnRedo.addEventListener('click', () => {
    if (engine.redo()) {
      handleSelect(null);
    }
  });

  cleanups.push(engine.subscribeHistory(() => syncHistoryState()));
  syncHistoryState();

  // Debounced autosave, with synchronous flush at navigation/background boundaries.
  let saveDebounceTimer: number | null = null;
  let pendingSave = false;
  function flushSave() {
    if (saveDebounceTimer !== null) clearTimeout(saveDebounceTimer);
    saveDebounceTimer = null;
    if (!pendingSave) return;
    const saveRevision = engine.revision;
    try { localStorage.setItem(AUTOSAVE_STORAGE_KEY, engine.saveProject()); pendingSave = false; saveText.textContent = 'Saved locally'; void saveHome(engine.getSnapshot()).then(() => { if(engine.revision === saveRevision)saveText.textContent = saveLocation(); track('home_saved'); }).catch(() => { if(engine.revision === saveRevision)saveText.textContent = 'Saved locally'; }); }
    catch { saveText.textContent = 'Not saved'; showStatus('Browser storage is unavailable or full. Export your project to keep your changes.', 'error'); }
  }
  projectTitle.value = engine.getSnapshot().project.name;
  cleanups.push(engine.subscribe(p => {
    projectTitle.value = p.project.name; syncFloorPicker();
    pendingSave = true; saveText.textContent = 'Saving…';
    if (saveDebounceTimer !== null) clearTimeout(saveDebounceTimer);
    saveDebounceTimer = window.setTimeout(flushSave, 600);
  }));
  window.addEventListener('pagehide', flushSave, { signal: events.signal });
  document.addEventListener('visibilitychange', () => { if (document.hidden) flushSave(); }, { signal: events.signal });
  window.addEventListener('beforeunload', event => { flushSave(); if (pendingSave) { event.preventDefault(); event.returnValue = ''; } }, { signal: events.signal });
  projectTitle.addEventListener('change', () => {
    try { engine.renameProject(projectTitle.value.trim() || 'Untitled project'); }
    catch (error) { reportEditorError(error); projectTitle.value = engine.getSnapshot().project.name; }
  });
  function handleExport() { downloadMoppleFile(engine); }

  document.getElementById('btn-export')?.addEventListener('click', handleExport);

  // Import File
  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = '.mopple';
  fileInput.style.display = 'none';
  document.body.appendChild(fileInput);

  function triggerFileInput() {
    fileInput.click();
  }

  document.getElementById('btn-import')?.addEventListener('click', triggerFileInput);

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    try {
      await importMoppleFile(engine, file);
      handleSelect(null); canvas2d.resetView(); canvas3d?.resetCamera();
    } catch (err) {
      reportEditorError(err);
    } finally {
      fileInput.value = '';
    }
  });

  // Drag and drop .mopple file onto window
  window.addEventListener('dragover', e => e.preventDefault(), { signal: events.signal });
  window.addEventListener('drop', async e => {
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (file && (/\.mopple$/i.test(file.name))) {
      try {
        await importMoppleFile(engine, file);
        handleSelect(null); canvas2d.resetView(); canvas3d?.resetCamera();
      } catch (err) {
        reportEditorError(err);
      }
    }
  }, { signal: events.signal });

  // AI Engine Badge Synchronization
  function updateEngineBadge() {
    if (!aiEngineBadge || !engineBadgeText) return;
    engineBadgeText.textContent = 'Local designer';
    aiEngineBadge.title = 'Design commands run locally. AI is not connected.';
  }
  updateEngineBadge();
  aiEngineBadge?.addEventListener('click', () => showStatus('Commands and captures run locally. AI can be connected later.', 'success'));

  const houseBrief = createBriefDialog(engine, () => {
    track('home_generated', {source:'local_architecture'});
    aiInput.value = ''; handleSelect(null); canvas2d.resetView(); canvas3d?.setFloor(engine.getSnapshot().building.floors[0]?.id ?? null); canvas3d?.resetCamera();
    const level = document.querySelector<HTMLSelectElement>('#architecture-floor'); if(level)level.value=engine.getSnapshot().building.floors[0]?.id ?? '';
    showStatus('Your home is ready. Compare finishes, capture room views, or export the complete design.', 'success');
  });
  const renderPlanButton = document.getElementById('btn-render-plan') as HTMLButtonElement;
  function syncRenderPlan() { renderPlanButton.disabled = !engine.getSnapshot().metadata.designBrief; }
  syncRenderPlan(); cleanups.push(engine.subscribe(syncRenderPlan));
  renderPlanButton.addEventListener('click', () => {
    try {
      const plan = createGenerationPlan(engine.getSnapshot());
      const url = URL.createObjectURL(new Blob([JSON.stringify(plan, null, 2)], { type: 'application/json' }));
      const link = document.createElement('a'); link.href = url; link.download = 'mopple-generation-plan.json'; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) { reportEditorError(error); }
  });
  const briefDialog = houseBrief.dialog;
  cleanups.push(() => houseBrief.destroy());
  document.getElementById('btn-house-brief')?.addEventListener('click', () => { if (!aiBusy) houseBrief.open(); });

  const renderGallery = createRenderGalleryDialog(engine, () => canvas3d);
  cleanups.push(() => renderGallery.destroy());
  document.getElementById('btn-open-gallery')?.addEventListener('click', () => {
    if (!aiBusy) renderGallery.open();
  });

  document.getElementById('studio-edit-brief')?.addEventListener('click', () => houseBrief.open());
  document.getElementById('btn-new-home')?.addEventListener('click', () => houseBrief.open('Describe your new home', true));

  // One outstanding request; errors preserve input and never guess a fallback edit.
  // With VITE_ENABLE_AI_FALLBACK on, an unsupported local command may consult the
  // hosted service; the result is always a reviewable preview, never a direct apply.
  const hostedAi = aiFallbackClientEnabled();
  if (hostedAi) {
    const inputRow = document.querySelector('.ai-floating-bar .ai-input-row');
    if (inputRow?.parentElement) {
      const notice = document.createElement('p');
      notice.className = 'ai-privacy-note';
      notice.textContent = aiNoticeText();
      inputRow.after(notice);
    }
  }
  let aiBusy = false;
  let aiAbort: AbortController | null = null;
  const aiBar = document.querySelector<HTMLElement>('.ai-floating-bar');
  async function runAiPrompt(promptText: string) {
    if (aiBusy) return;
    const text = promptText.trim();
    if (!text) { showStatus('Enter a house description or a change to make.', 'error'); aiInput.focus(); return; }
    if (isHouseRequest(text)) { houseBrief.open(text); return; }
    aiBusy = true;
    aiBar?.classList.add('is-thinking');
    aiSubmit.disabled = !hostedAi;
    if (hostedAi) aiSubmit.textContent = aiCancelLabel();
    document.querySelectorAll<HTMLButtonElement>('.ai-chip').forEach(b => b.disabled = true);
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
    }
    finally {
      aiBusy = false; aiAbort = null;
      aiBar?.classList.remove('is-thinking');
      aiSubmit.disabled = false; aiSubmit.textContent = 'Preview';
      document.querySelectorAll<HTMLButtonElement>('.ai-chip').forEach(b => b.disabled = false); syncRenderPlan();
    }
  }
  aiSubmit.addEventListener('click', () => {
    if (hostedAi && aiBusy && aiAbort) { aiAbort.abort(); return; }
    void runAiPrompt(aiInput.value);
  });
  aiInput.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); void runAiPrompt(aiInput.value); } });
  document.querySelectorAll<HTMLButtonElement>('.ai-chip[data-prompt]').forEach(chip => chip.addEventListener('click', () => {
    aiInput.value = chip.dataset.prompt || ''; void runAiPrompt(aiInput.value);
  }));

  // AI Settings modal: model preference only. No key is ever entered, stored or sent from the browser.
  let modalTrigger: HTMLElement | null = null;
  function openAiSettings() {
    modalTrigger = document.activeElement as HTMLElement | null;
    if (aiModelSelect) {
      aiModelSelect.value = getStoredModel();
    }
    aiSettingsModal.classList.add('show'); document.getElementById('editor-app')!.inert = true; (aiModelSelect ?? btnCloseAiSettings).focus();
  }

  function closeAiSettings() {
    aiSettingsModal.classList.remove('show'); document.getElementById('editor-app')!.inert = false; modalTrigger?.focus();
  }

  document.getElementById('btn-ai-settings')?.addEventListener('click', openAiSettings);
  btnCloseAiSettings.addEventListener('click', closeAiSettings);
  aiSettingsModal.addEventListener('click', e => {
    if (e.target === aiSettingsModal) closeAiSettings();
  });

  aiSettingsModal.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.stopPropagation(); closeAiSettings(); }
    if (event.key === 'Tab') {
      const controls = [...aiSettingsModal.querySelectorAll<HTMLElement>('input, select, button, a')];
      const first = controls[0], last = controls.at(-1)!;
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  });
  btnSaveAiSettings.addEventListener('click', () => {
    if (aiModelSelect) {
      setStoredModel(aiModelSelect.value);
    }
    closeAiSettings();
    showStatus('AI preferences saved.', 'success');
    if (statusTimeout) clearTimeout(statusTimeout);
    statusTimeout = setTimeout(() => aiStatus.classList.remove('visible'), 4000);
  });

  // Viewport HUD controls
  document.getElementById('hud-zoom-in')?.addEventListener('click', () => canvas2d.zoomIn());
  document.getElementById('hud-zoom-out')?.addEventListener('click', () => canvas2d.zoomOut());
  document.getElementById('hud-reset')?.addEventListener('click', () => {
    canvas2d.resetView();
    canvas3d?.resetCamera();
  });
  document.getElementById('hud-view-iso')?.addEventListener('click', () => { canvas3d?.setViewPreset('isometric'); architectureControls?.setView('isometric'); });
  document.getElementById('hud-view-top')?.addEventListener('click', () => { canvas3d?.setViewPreset('top'); architectureControls?.setView('top'); });
  document.getElementById('hud-view-cutaway')?.addEventListener('click', () => { canvas3d?.setViewPreset('cutaway'); architectureControls?.setView('cutaway'); });

  // Solar Study HUD Elements
  const solarPanel = document.getElementById('solar-study-panel') as HTMLElement | null;
  const btnSolar = document.getElementById('btn-solar') as HTMLButtonElement | null;
  const hudSolarToggle = document.getElementById('hud-solar-toggle') as HTMLButtonElement | null;
  const solarCloseBtn = document.getElementById('solar-close-btn') as HTMLButtonElement | null;
  const solarTimelapseBtn = document.getElementById('solar-timelapse-btn') as HTMLButtonElement | null;
  const solarTimeSlider = document.getElementById('solar-time-slider') as HTMLInputElement | null;
  const solarTimeLabel = document.getElementById('solar-time-label') as HTMLElement | null;
  const solarClockDisplay = document.getElementById('solar-clock-display') as HTMLElement | null;
  const solarPeriodBadge = document.getElementById('solar-period-badge') as HTMLElement | null;
  const solarDateSlider = document.getElementById('solar-date-slider') as HTMLInputElement | null;
  const solarDateLabel = document.getElementById('solar-date-label') as HTMLElement | null;
  const solarHeliodonCheck = document.getElementById('solar-heliodon-check') as HTMLInputElement | null;
  const solarElevationVal = document.getElementById('solar-elevation-val') as HTMLElement | null;
  const solarAzimuthVal = document.getElementById('solar-azimuth-val') as HTMLElement | null;
  const solarDaylightVal = document.getElementById('solar-daylight-val') as HTMLElement | null;
  const solarLocVal = document.getElementById('solar-loc-val') as HTMLElement | null;

  const sunMode = document.getElementById('sun-mode') as HTMLSelectElement;
  const sunAzimuth = document.getElementById('sun-azimuth') as HTMLInputElement;
  const sunElevation = document.getElementById('sun-elevation') as HTMLInputElement;
  const sunWarmth = document.getElementById('sun-warmth') as HTMLInputElement | null;
  const sunIntensity = document.getElementById('sun-intensity') as HTMLInputElement | null;
  const sunWarmthVal = document.getElementById('sun-warmth-value') as HTMLElement | null;
  const sunIntensityVal = document.getElementById('sun-intensity-value') as HTMLElement | null;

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
    document.getElementById('sun-azimuth-value')!.textContent = `${sun.azimuth}°`;
    document.getElementById('sun-elevation-value')!.textContent = `${sun.elevation}°`;
    if (sunWarmthVal) sunWarmthVal.textContent = `${warmthPercent}%`;
    if (sunIntensityVal) sunIntensityVal.textContent = `${intensityVal.toFixed(1)}`;
    const manual = sun.mode === 'manual';
    sunAzimuth.disabled = !manual;
    sunElevation.disabled = !manual;
    if (sunWarmth) sunWarmth.disabled = !manual;
    if (sunIntensity) sunIntensity.disabled = !manual;
    for (const el of [solarTimeSlider, solarDateSlider, solarTimelapseBtn, solarHeliodonCheck]) if (el) el.disabled = manual;
    document.querySelectorAll<HTMLButtonElement>('.solar-pill-btn').forEach(button => button.disabled = manual);
    document.querySelectorAll<HTMLElement>('.solar-readout-row, [data-solar-auto]').forEach(element => element.hidden = manual);
    updateSolarUI();
  }

  const sunSliders = [sunAzimuth, sunElevation];
  if (sunWarmth) sunSliders.push(sunWarmth);
  if (sunIntensity) sunSliders.push(sunIntensity);

  for (const slider of sunSliders) {
    slider.addEventListener('input', () => { const sun = readSun(); canvas3d?.previewSun(sun); syncSun(sun); });
    slider.addEventListener('change', () => engine.applyOperations({ operations: [{ type: 'update_sun', sun: readSun() }] }));
  }
  sunMode.addEventListener('change', () => {
    canvas3d?.stopTimelapse();
    if (solarTimelapseBtn) solarTimelapseBtn.textContent = '▶ Play';
    engine.applyOperations({ operations: [{ type: 'update_sun', sun: readSun() }] });
  });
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
        solarPeriodBadge.style.color = '#ffb366';
        solarPeriodBadge.style.background = 'rgba(255, 179, 102, 0.15)';
      } else if (metrics.isDaylight) {
        solarPeriodBadge.textContent = 'Daylight';
        solarPeriodBadge.style.color = 'var(--mint)';
        solarPeriodBadge.style.background = 'rgba(168, 232, 210, 0.15)';
      } else if (metrics.elevationDeg > -6) {
        solarPeriodBadge.textContent = 'Twilight';
        solarPeriodBadge.style.color = '#99b3ff';
        solarPeriodBadge.style.background = 'rgba(153, 179, 255, 0.15)';
      } else {
        solarPeriodBadge.textContent = 'Night';
        solarPeriodBadge.style.color = '#738a9c';
        solarPeriodBadge.style.background = 'rgba(115, 138, 156, 0.15)';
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
    if(!isSolarOpen){canvas3d?.stopTimelapse();isTimelapsePlaying=false;if(solarTimelapseBtn)solarTimelapseBtn.textContent='Play';}
    btnSolar?.setAttribute('aria-expanded',String(isSolarOpen));hudSolarToggle?.setAttribute('aria-expanded',String(isSolarOpen));
    btnSolar?.classList.toggle('active', isSolarOpen);
    hudSolarToggle?.classList.toggle('active', isSolarOpen);
  }

  btnSolar?.addEventListener('click', () => toggleSolarPanel());
  hudSolarToggle?.addEventListener('click', () => toggleSolarPanel());
  solarCloseBtn?.addEventListener('click', () => toggleSolarPanel(false));

  solarTimeSlider?.addEventListener('input', () => {
    if (!canvas3d) return;
    canvas3d.setSolarTime(parseFloat(solarTimeSlider.value));
    updateSolarUI();
  });

  solarDateSlider?.addEventListener('input', () => {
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
  });

  solarHeliodonCheck?.addEventListener('change', () => {
    canvas3d?.setHeliodonVisible(Boolean(solarHeliodonCheck?.checked));
  });

  document.querySelectorAll<HTMLButtonElement>('.solar-pill-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      if (!canvas3d) return;
      const t = parseFloat(btn.dataset.time || '12');
      canvas3d.setSolarTime(t);
      updateSolarUI();
    });
  });

  let isTimelapsePlaying = false;
  solarTimelapseBtn?.addEventListener('click', () => {
    if (!canvas3d) return;
    isTimelapsePlaying = canvas3d.toggleTimelapse(() => {
      updateSolarUI();
    });
    if (solarTimelapseBtn) {
      solarTimelapseBtn.textContent = isTimelapsePlaying ? 'Pause' : 'Play';
    }
  });

  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  function syncSolarMotion() {
    if(!solarTimelapseBtn)return;
    solarTimelapseBtn.disabled=reducedMotion.matches;
    solarTimelapseBtn.title=reducedMotion.matches?'Animated sun study is disabled by your reduced-motion setting. Use the time controls instead.':'Play a 24-hour sun study';
    if(reducedMotion.matches){canvas3d?.stopTimelapse();isTimelapsePlaying=false;solarTimelapseBtn.textContent='Play';}
  }
  syncSolarMotion();reducedMotion.addEventListener('change',syncSolarMotion,{signal:events.signal});
  document.addEventListener('visibilitychange',()=>{if(document.hidden){canvas3d?.stopTimelapse();isTimelapsePlaying=false;if(solarTimelapseBtn)solarTimelapseBtn.textContent='Play';}},{signal:events.signal});

  // Global Keyboard Shortcuts
  window.addEventListener('keydown', e => {
    const target = e.target as HTMLElement;
    if (aiSettingsModal.classList.contains('show') || document.querySelector('dialog[open]')) return;
    if(e.key==='Escape' && isSolarOpen){toggleSolarPanel(false);hudSolarToggle?.focus();return;}
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
      return;
    }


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

    // Undo: Cmd+Z or Ctrl+Z
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
      e.preventDefault();
      if (engine.undo()) handleSelect(null);
      return;
    }

    // Redo: Cmd+Shift+Z or Ctrl+Shift+Z or Ctrl+Y
    if (((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && e.shiftKey) || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y')) {
      e.preventDefault();
      if (engine.redo()) handleSelect(null);
      return;
    }

    // Delete / Backspace: Delete selected entity
    if (e.key === 'Backspace' || e.key === 'Delete') {
      if (selectedEntity) {
        e.preventDefault();
        handleDeleteSelected();
      }
      return;
    }

    // Escape: clear selection, popovers or measure tool
    if (e.key === 'Escape') {
      closeCadMenus();
      if (canvas2d.getToolMode() === 'measure') {
        setCadTool('select');
      } else {
        handleSelect(null);
      }
      return;
    }

    // View numbers: 1 = 2D, 2 = Split, 3 = 3D
    if (e.key === '1') setViewMode('2d');
    else if (e.key === '2') setViewMode('split');
    else if (e.key === '3') setViewMode('3d');
  }, { signal: events.signal });

  const floorPicker = document.getElementById('floor-picker') as HTMLSelectElement;
  function syncFloorPicker() {
    const floors = engine.getSnapshot().building.floors;
    const selected = floorPicker?.value;
    if (!floorPicker) return;
    floorPicker.replaceChildren(...floors.map(f => { const option = document.createElement('option'); option.value = f.id; option.textContent = f.name; return option; }));
    floorPicker.value = floors.some(f => f.id === selected) ? selected : floors[0]?.id ?? '';
    if (floorPicker.value) canvas2d.setFloor(floorPicker.value);
  }
  floorPicker.addEventListener('change', () => { canvas2d.setFloor(floorPicker.value); canvas3d?.setFloor(floorPicker.value); const picker = document.querySelector<HTMLSelectElement>('#architecture-floor'); if(picker)picker.value=floorPicker.value; }); syncFloorPicker();
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-panel]')) button.addEventListener('click', () => {
    const panel = button.dataset.panel!;
    document.querySelectorAll<HTMLElement>('.panel-sidebar, .panel-properties').forEach(p => p.classList.toggle('mobile-open', p.id === panel && !p.classList.contains('mobile-open')));
    document.querySelectorAll<HTMLButtonElement>('[data-panel]').forEach(b => b.setAttribute('aria-expanded', String(document.getElementById(b.dataset.panel!)!.classList.contains('mobile-open'))));
  });
  document.querySelector('.view-switcher')?.addEventListener('keydown', event => {
    const e = event as KeyboardEvent; if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    e.preventDefault(); const tabs = [...document.querySelectorAll<HTMLButtonElement>('.view-tab')];
    const i = tabs.indexOf(document.activeElement as HTMLButtonElement), next = tabs[(i + (e.key === 'ArrowRight' ? 1 : 2)) % 3];
    next.click(); next.focus();
  });
  labelControls(document.body);
  setViewMode(matchMedia('(max-width: 760px)').matches || !canvas3d ? '2d' : 'split');
  function dispose() { flushSave(); events.abort(); cleanups.forEach(stop => stop()); canvas2d.destroy(); canvas3d?.destroy(); layersPanel.destroy(); propertyPanel.destroy(); fileInput.remove(); }
  if (import.meta.hot) import.meta.hot.dispose(dispose);
  window.addEventListener('pagehide', e => { if (!e.persisted) dispose(); }, { signal: events.signal });
}

// Auto-run when loaded as module
if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => initEditor());
  } else {
    initEditor();
  }
}

initLanguage();

import "../reference-theme.css";
