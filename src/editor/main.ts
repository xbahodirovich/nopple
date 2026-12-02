import { initLanguage } from '../i18n/index.ts';
import { track } from '../alpha/telemetry.ts';
import '../design-v2-tokens.css';
import './editor.css';
import './studio.css';
import '../reference-theme.css';
import { createCourtyardResidence } from '../project/courtyard.ts';
import { MoppleProjectEngine } from '../project/engine.ts';
import { parseProject } from '../project/validation.ts';
import { mountCadWorkstation, type CadWorkstationHandle } from './cad-workstation.ts';

const routeParams = new URLSearchParams(location.search);
const homeParam = routeParams.get('home');
const AUTOSAVE_STORAGE_KEY = homeParam
  ? 'mopple_draft_' + homeParam
  : routeParams.get('source') === 'courtyard'
    ? 'mopple_courtyard_studio_v1'
    : 'mopple_editor_project';

function initializeEngine(): MoppleProjectEngine {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(AUTOSAVE_STORAGE_KEY);
  } catch {
    /* Private browsing may disable storage. */
  }
  if (saved) {
    try {
      return new MoppleProjectEngine(parseProject(saved));
    } catch (err) {
      console.warn('Failed to parse autosaved project, falling back to default example:', err);
    }
  }
  return new MoppleProjectEngine(createCourtyardResidence());
}

function simpleEditorHref(): string {
  if (homeParam) return `/editor?home=${encodeURIComponent(homeParam)}`;
  if (routeParams.get('source') === 'courtyard') return '/editor';
  return '/editor?source=editor';
}

export function initEditor() {
  track('editor_opened');
  const engine = initializeEngine();
  let handle: CadWorkstationHandle | null = null;
  handle = mountCadWorkstation({
    root: document.body,
    engine,
    storageKey: AUTOSAVE_STORAGE_KEY,
    ownAutosave: true,
    onSwitchToSimple: () => {
      handle?.flushSave();
      location.href = simpleEditorHref();
    },
  });

  if (import.meta.hot) import.meta.hot.dispose(() => handle?.destroy());
  window.addEventListener(
    'pagehide',
    e => {
      if (!e.persisted) handle?.destroy();
    },
    { once: true },
  );
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => initEditor());
  } else {
    initEditor();
  }
}

initLanguage();
