import { apiFetch } from './client';

const base = '/api/inventory/taxonomy';
const json = (body: unknown) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const reqKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `k-${Date.now()}-${Math.random()}`);
async function get<T>(path: string): Promise<T> { return (await apiFetch<{ ok: boolean; data: T }>(`${base}${path}`)).data; }
async function post<T>(path: string, body: unknown): Promise<T> { return (await apiFetch<{ ok: boolean; data: T }>(`${base}${path}`, { ...json(body), timeoutMs: 300_000 })).data; }

export interface TreeRow {
  item_id: string; item_name: string; internal_code: string; supplier_code: string | null; item_active: boolean;
  color_id: string | null; name_ar: string | null; name_tr: string | null; color_code: string | null; supplier_color_code: string | null;
  rolls: number; meters: number; kg: number; fabric_stage?: 'RAW' | 'FINISHED' | null;
}
export type StageFilter = 'ALL' | 'RAW' | 'FINISHED';
const stageQs = (s?: StageFilter) => (s && s !== 'ALL' ? `?stage=${s}` : '');
export interface ReclassItem { itemId: string; name: string; code: string; currentStage: string | null; rollsHere: number; metersHere: number; kgHere: number; rollsInOtherStage: number; plan: string; twinItemId: string | null }
export interface ReclassPreview {
  warehouse: { id: string; name: string }; applyEnabled: boolean; guarantees: string[];
  totals: { items: number; rolls: number; meters: number; kg: number };
  byPlan: Array<{ plan: string; items: number; rolls: number; meters: number; kg: number }>; items: ReclassItem[];
}
export interface Finding { kind: string; severity: 'info' | 'review' | 'conflict'; itemIds: string[]; colorIds: string[]; message: string; rolls: number }
export interface Operation { id: string; op_type: string; status: 'APPLIED' | 'UNDONE'; reason: string; summary: Record<string, unknown>; created_at: string; undone_at: string | null }
export interface PlanGroup { key: string; itemName: string; itemCode: string; colorName: string; colorCode: string; rollIds: string[]; barcodes: string[]; meters: number; fromItems: string[] }
export interface ExcludedRow { rollId: string | null; barcode: string; batchId: string; rowNo: number; reason: string; category: string; confidence: string }
export interface CorrectionPlan { groups: PlanGroup[]; excluded: ExcludedRow[]; eligibleRolls: number }
export interface RollRow { id: string; barcode: string; roll_no: string | null; length_m: number; actual_weight_kg: number | null; status: string; lot_no: string | null; color_id: string | null }

export interface ConflictOption { colorId: string; name: string; code: string; rolls: number; meters: number; kg: number; sourceRolls: number }
export interface ConflictGroup { id: string; kind: 'COLOR_MULTI_CODES' | 'CODE_MULTI_COLORS'; itemId: string; itemName: string; itemCode: string; label: string; options: ConflictOption[]; totalRolls: number; totalMeters: number }
export type DecisionTarget = { colorId: string } | { name: string; code: string };
export interface DecisionPreview { target: { name: string; code: string; willCreate: boolean }; rolls: number; alreadyOnTarget: number; meters: number; kg: number; conflict: string | null }

export const taxonomyApi = {
  conflicts: (stage?: StageFilter) => get<ConflictGroup[]>(`/conflicts${stageQs(stage)}`),
  applyReclass: (warehouseId: string, reason: string) => post<{ summary: { items: number; rolls: number; failed: Array<{ name: string; error: string }> } }>('/stage-reclass/apply', { warehouseId, reason, requestKey: reqKey() }),
  previewReclass: (warehouseId: string) => post<ReclassPreview>('/stage-reclass/preview', { warehouseId }),
  previewDecision: (itemId: string, colorIds: string[], target: DecisionTarget) => post<DecisionPreview>('/conflicts/preview', { itemId, colorIds, target }),
  applyDecision: (itemId: string, colorIds: string[], target: DecisionTarget, reason: string) =>
    post<{ summary: { rolls: number } }>('/conflicts/apply', { itemId, colorIds, target, reason, requestKey: reqKey() }),
  tree: (stage?: StageFilter) => get<TreeRow[]>(`/tree${stageQs(stage)}`),
  audit: () => get<{ findings: Finding[]; counts: Record<string, number>; items: number; colors: number }>('/audit'),
  rolls: (itemId: string, colorId?: string | null) => get<RollRow[]>(`/rolls?itemId=${itemId}${colorId ? `&colorId=${colorId}` : ''}`),
  operations: () => get<Operation[]>('/operations'),
  undo: (id: string) => post<{ rolls: number }>(`/operations/${id}/undo`, {}),
  edit: (entity: 'item' | 'color', id: string, patch: Record<string, unknown>, reason: string) =>
    post('/edit', { entity, id, patch, reason, requestKey: reqKey() }),
  previewMerge: (entity: 'item' | 'color', sourceId: string, targetId: string, withinItemId?: string) =>
    post<{ rolls: number; meters: number; kg: number; unifiedColors: string[]; addedColors: string[]; conflict: string | null }>('/preview-merge', { entity, sourceId, targetId, withinItemId }),
  merge: (entity: 'item' | 'color', sourceId: string, targetId: string, reason: string, withinItemId?: string) =>
    post<{ summary: { movedRolls: number; deactivatedSource: boolean } }>('/merge', { entity, sourceId, targetId, withinItemId, reason, requestKey: reqKey() }),
  previewRelink: (rollIds: string[], targetItemId: string, targetColorId?: string | null) =>
    post<{ rolls: number; meters: number; kg: number; alreadyCorrect: number }>('/preview-relink', { rollIds, targetItemId, targetColorId }),
  relink: (rollIds: string[], targetItemId: string, targetColorId: string | null, reason: string) =>
    post('/relink', { rollIds, targetItemId, targetColorId, reason, requestKey: reqKey() }),
  plan: (batchIds?: string[]) => post<CorrectionPlan>('/correction/plan', { batchIds }),
  applyCorrection: (reason: string, excludeRollIds: string[], batchIds?: string[]) =>
    post<{ operations: Array<{ operationId: string; rolls: number }>; skipped: Array<{ barcode: string; reason: string }>; excluded: ExcludedRow[] }>(
      '/correction/apply', { reason, excludeRollIds, batchIds, requestKey: reqKey() }),
};
