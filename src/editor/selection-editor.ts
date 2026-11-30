import { normalizeLocalPrompt } from '../i18n/index.ts';
import type { MoppleProjectEngine } from '../project/engine.ts';
import type { SelectedEntity, SelectionAnchor } from './canvas2d.ts';
import { previewSelectionEdit } from '../project/selection-preview.ts';
import { previewEditWithAi, type DesignPreview } from '../project/preview.ts';
import { aiFallbackClientEnabled } from './ai.ts';
import { aiStateMessage, aiThinkingLabel, aiCancelLabel } from './ai-status.ts';

export function createSelectionEditor(
  container: HTMLElement,
  engine: MoppleProjectEngine,
  onPreview: (preview: DesignPreview) => void,
) {
  const pin = document.createElement('span');
  pin.className = 'selection-pin';
  pin.hidden = true;
  pin.setAttribute('aria-hidden', 'true');

  const form = document.createElement('form');
  form.className = 'selection-editor';
  form.hidden = true;
  form.setAttribute('aria-label', 'Change selected room or item');
  form.innerHTML = `<header><div><span id="selection-kind"></span><strong id="selection-name"></strong></div><button class="btn btn-secondary btn-sm" type="button" id="selection-close" aria-label="Dismiss selection prompt">Close</button></header><div id="selection-progress" class="selection-progress" hidden role="status" aria-live="polite"><span class="progress-dots" aria-hidden="true"><span></span><span></span><span></span></span><span id="selection-progress-text">Thinking…</span></div><label for="selection-request">What would you like to change?</label><div class="selection-input"><textarea id="selection-request" rows="2" placeholder="Describe a change to this selection…"></textarea><button class="btn btn-primary" type="submit">Preview change</button></div><p id="selection-error" role="alert"></p>`;

  container.append(pin, form);

  const input = form.querySelector<HTMLTextAreaElement>('textarea')!;
  const error = form.querySelector<HTMLElement>('#selection-error')!;
  const progress = form.querySelector<HTMLElement>('#selection-progress')!;
  const progressText = form.querySelector<HTMLElement>('#selection-progress-text')!;
  const submitButton = form.querySelector<HTMLButtonElement>('button[type=submit]')!;

  let selected: SelectedEntity | null = null;
  let thinking = false;
  let abort: null | (() => void) = null;
  let anchored = false;

  const hidePrompt = () => {
    form.hidden = true;
    pin.hidden = true;
    anchored = false;
    delete form.dataset.anchored;
    delete form.dataset.placement;
    form.style.removeProperty('left');
    form.style.removeProperty('top');
  };

  const applyAnchorPosition = (anchor: SelectionAnchor) => {
    const rect = container.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const localX = Math.max(16, Math.min(rect.width - 16, anchor.clientX - rect.left));
    const localY = Math.max(16, Math.min(rect.height - 16, anchor.clientY - rect.top));

    pin.hidden = false;
    pin.style.left = `${localX}px`;
    pin.style.top = `${localY}px`;

    // Position the message card right at the pressed point (above if space allows, else below)
    const cardW = Math.min(360, Math.max(240, rect.width - 24));
    form.style.width = `${cardW}px`;
    const cardH = form.offsetHeight || 196;
    const left = Math.max(12, Math.min(rect.width - cardW - 12, localX - cardW / 2));
    const placeAbove = localY - cardH - 18 >= 12 || localY > rect.height - 180;
    const top = placeAbove
      ? Math.max(12, localY - cardH - 16)
      : Math.min(Math.max(12, rect.height - cardH - 12), localY + 18);

    anchored = true;
    form.dataset.anchored = 'true';
    form.dataset.placement = placeAbove ? 'above' : 'below';
    form.style.left = `${left}px`;
    form.style.top = `${top}px`;
    form.style.setProperty('--pin-offset-x', `${Math.max(18, Math.min(cardW - 18, localX - left))}px`);
  };

  function setSelection(selection: SelectedEntity | null, anchor?: SelectionAnchor) {
    const different = selected?.id !== selection?.id;
    selected = selection;
    if (!selection) {
      hidePrompt();
      return;
    }
    const project = engine.getSnapshot();
    const entity =
      selection.type === 'room'
        ? project.building.rooms.find(item => item.id === selection.id)
        : selection.type === 'object'
          ? project.interior.objects.find(item => item.id === selection.id)
          : project.building.walls.find(item => item.id === selection.id);
    if (!entity) {
      hidePrompt();
      return;
    }

    form.querySelector('#selection-kind')!.textContent =
      selection.type === 'object' ? 'Message · item' : `Message · ${selection.type}`;
    form.querySelector('#selection-name')!.textContent =
      'name' in entity
        ? String(entity.name)
        : 'kind' in entity
          ? entity.kind.replaceAll('_', ' ')
          : 'Wall';
    input.placeholder =
      selection.type === 'object'
        ? 'Try: make it blue, rotate 45 degrees, move 0.2m left'
        : selection.type === 'wall'
          ? 'Try: paint this wall white or use dark oak'
          : 'Try: add a chair here or change this floor to oak';
    if (different) {
      input.value = '';
      error.textContent = '';
    }

    if (anchor) {
      form.hidden = false;
      applyAnchorPosition(anchor);
      if (anchor.focusInput !== false) requestAnimationFrame(() => input.focus({ preventScroll: true }));
    } else if (!anchored) {
      form.style.removeProperty('width');
      form.hidden = false;
      pin.hidden = true;
    }
  }

  form.querySelector('#selection-close')!.addEventListener('click', hidePrompt);

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!selected) return;
    if (thinking && abort) {
      abort();
      return;
    }
    error.textContent = '';
    const requestText = input.value;
    const normalized = normalizeLocalPrompt(requestText);
    const restoreLabel = submitButton.textContent ?? 'Preview change';

    // Always surface immediate animated AI-in-progress feedback inside the message card
    thinking = true;
    form.classList.add('is-thinking');
    progress.hidden = false;
    progressText.textContent = aiThinkingLabel();
    input.setAttribute('aria-busy', 'true');
    input.disabled = true;

    if (!aiFallbackClientEnabled()) {
      submitButton.disabled = true;
      try {
        const preview = previewSelectionEdit(engine, selected, normalized);
        preview.title = requestText;
        onPreview(preview);
        hidePrompt();
      } catch (reason) {
        error.textContent = reason instanceof Error ? reason.message : String(reason);
        input.disabled = false;
        input.focus();
      } finally {
        thinking = false;
        form.classList.remove('is-thinking');
        progress.hidden = true;
        input.removeAttribute('aria-busy');
        input.disabled = false;
        submitButton.disabled = false;
        submitButton.textContent = restoreLabel;
      }
      return;
    }

    // Hosted fallback: local rules first, then AI service with cancel affordance
    const controller = new AbortController();
    abort = () => controller.abort();
    submitButton.textContent = aiCancelLabel();
    try {
      const preview = await previewEditWithAi(engine, normalized, selected, { signal: controller.signal });
      preview.title = requestText;
      onPreview(preview);
      hidePrompt();
    } catch (reason) {
      error.textContent = aiStateMessage(reason);
      input.disabled = false;
      input.focus();
    } finally {
      thinking = false;
      abort = null;
      form.classList.remove('is-thinking');
      progress.hidden = true;
      input.removeAttribute('aria-busy');
      input.disabled = false;
      submitButton.textContent = restoreLabel;
    }
  });

  input.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      hidePrompt();
    } else if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      form.requestSubmit();
    }
  });

  const unsubscribe = engine.subscribe(() => {
    if (selected && !form.hidden) setSelection(selected);
  });

  return {
    setSelection,
    destroy() {
      unsubscribe();
      pin.remove();
      form.remove();
    },
  };
}
