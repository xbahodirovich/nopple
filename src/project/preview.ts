import { MoppleProjectEngine } from './engine.ts';
import type { MoppleProject } from './schema.ts';
import type { MoppleOperations } from './operations.ts';
import type { PatchOp } from './patch.ts';
import { recordAiPatchProposal } from './ai-patch-log.ts';
import {
  aiPatchModeClientEnabled,
  AiPatchValidationError,
  interpretPromptLocally,
  isHouseRequest,
  requestAiOperations,
  requestAiPatch,
} from '../editor/ai.ts';
import { AI_SELECTION_REQUIRED, type AiSelection } from './ai-context.ts';
import { LocalEditUnsupported } from './local-edit-error.ts';
import { previewSelectionEdit, previewSelectionOperations } from './selection-preview.ts';

export interface DesignPreview {
  project: MoppleProject;
  revision: number;
  title: string;
  changes: number;
  focusRoomId?: string;
  changeDescriptions?: string[];
  affectedIds?: string[];
  patchOps?: PatchOp[];
  notice?: string;
  contextSizeBytes?: number;
  contextMode?: 'full' | 'slice';
  patchLogId?: string;
  previousProject?: MoppleProject;
}

export function previewLocalEdit(engine: MoppleProjectEngine, prompt: string, selectedId?: string): DesignPreview {
  if (!prompt.trim()) throw new Error('Describe a change first.');
  if (isHouseRequest(prompt)) throw new Error('Use Your brief to create a home.');
  let operations: MoppleOperations['operations'];
  try {
    operations = interpretPromptLocally(prompt, engine.getSnapshot(), selectedId);
  } catch (error) {
    throw new LocalEditUnsupported(error instanceof Error ? error.message : 'The local interpreter could not handle this request.', { cause: error });
  }
  if (!operations.length) throw new LocalEditUnsupported('Try a room size, furniture move, floor material or lighting change.');
  if (operations.some(op => op.type === 'create_house' || op.type === 'update_design_brief')) throw new Error('Use Your brief to replace the home.');
  const draft = new MoppleProjectEngine(engine.getSnapshot());
  draft.applyOperations({ operations });
  return { project: draft.getSnapshot(), revision: engine.revision, title: prompt, changes: operations.length };
}

function resolveFallbackSelection(project: MoppleProject, focusIds: string[]): AiSelection | undefined {
  for (const id of focusIds) {
    if (project.interior.objects.some(o => o.id === id)) return { type: 'object', id };
    if (project.building.walls.some(w => w.id === id)) return { type: 'wall', id };
    if (project.building.rooms.some(r => r.id === id)) return { type: 'room', id };
  }
  return undefined;
}

/**
 * Tries the offline interpreter first. Only an unsupported local request
 * reaches the hosted service, and the result is always a scratch preview that
 * the user must apply.
 */
export async function previewEditWithAi(
  engine: MoppleProjectEngine,
  prompt: string,
  selection?: AiSelection,
  options: { signal?: AbortSignal } = {},
): Promise<DesignPreview> {
  try {
    return selection
      ? previewSelectionEdit(engine, selection, prompt)
      : previewLocalEdit(engine, prompt);
  } catch (error) {
    if (!(error instanceof LocalEditUnsupported)) throw error;
    const revision = engine.revision;
    const project = engine.getSnapshot();

    if (aiPatchModeClientEnabled()) {
      try {
        const patchResult = await requestAiPatch(prompt, project, selection, options);
        const patchLogId = recordAiPatchProposal({
          request: prompt,
          contextSizeBytes: patchResult.contextSizeBytes,
          contextMode: patchResult.context.mode,
          patch: patchResult.ops,
        }) ?? undefined;
        return {
          project: patchResult.nextScene,
          revision,
          title: prompt,
          changes: patchResult.ops.length,
          focusRoomId: patchResult.focusRoomId,
          changeDescriptions: patchResult.descriptions,
          affectedIds: patchResult.affectedIds,
          patchOps: patchResult.ops,
          contextSizeBytes: patchResult.contextSizeBytes,
          contextMode: patchResult.context.mode,
          ...(patchLogId ? { patchLogId } : {}),
          previousProject: project,
        };
      } catch (patchError) {
        if (!(patchError instanceof AiPatchValidationError)) throw patchError;
        const fallbackSelection = selection ?? resolveFallbackSelection(project, patchError.focusIds);
        if (!fallbackSelection) throw patchError;
        const operations = await requestAiOperations(prompt, project, fallbackSelection, options);
        const fallbackPreview = previewSelectionOperations(project, fallbackSelection, operations, revision, prompt);
        return {
          ...fallbackPreview,
          notice: 'Patch output failed validation; used standard edit fallback.',
          previousProject: project,
        };
      }
    }

    if (!selection) throw new Error(AI_SELECTION_REQUIRED);
    const operations = await requestAiOperations(prompt, project, selection, options);
    return previewSelectionOperations(project, selection, operations, revision, prompt);
  }
}

export function applyDesignPreview(engine: MoppleProjectEngine, preview: DesignPreview): void {
  if (engine.revision !== preview.revision) throw new Error('Your home changed after this preview. Preview the change again.');
  const project = structuredClone(preview.project);
  project.project.updatedAt = new Date(Math.max(Date.now(), Date.parse(project.project.updatedAt))).toISOString();
  engine.importProject(JSON.stringify(project));
}
