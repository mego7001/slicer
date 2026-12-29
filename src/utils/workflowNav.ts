import type { AppStage, ProcessMethod, StudioToolId } from '../types/slicer';

export const WORKFLOW_STAGES: readonly AppStage[] = [
  'model',
  'method',
  'nesting',
  'export',
];

export function getStageIndex(stage: AppStage): number {
  return WORKFLOW_STAGES.indexOf(stage);
}

export function getNextStage(stage: AppStage): AppStage | null {
  const idx = getStageIndex(stage);
  if (idx < 0 || idx >= WORKFLOW_STAGES.length - 1) return null;
  return WORKFLOW_STAGES[idx + 1];
}

export function getPrevStage(stage: AppStage): AppStage | null {
  const idx = getStageIndex(stage);
  if (idx <= 0) return null;
  return WORKFLOW_STAGES[idx - 1];
}

export function getAvailableToolsForContext(
  stage: AppStage,
  method: ProcessMethod
): StudioToolId[] {
  if (stage === 'model') {
    return ['upload', 'prep'];
  }
  if (stage === 'method' && method === 'slices') {
    return ['slicing', 'thermal', 'slices_table', 'upload'];
  }
  return [];
}

export function resolveActiveToolForStage(
  stage: AppStage,
  method: ProcessMethod,
  currentTool: StudioToolId | null
): StudioToolId | null {
  const available = getAvailableToolsForContext(stage, method);
  if (available.length === 0) return null;
  if (currentTool && available.includes(currentTool)) {
    return currentTool;
  }
  return available[0];
}
