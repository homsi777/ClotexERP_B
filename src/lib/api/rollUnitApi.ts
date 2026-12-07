import { apiFetch } from './client';

const base = '/api/inventory/roll-unit';
const post = async <T,>(path: string, body: unknown): Promise<T> =>
  (await apiFetch<{ ok: boolean; data: T }>(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), timeoutMs: 300_000 })).data;
const reqKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `k-${Date.now()}-${Math.random()}`);

export type TargetUnit = 'KG' | 'METER';
export interface UnitChangeRow {
  rollId: string; barcode: string; itemName: string; colorName: string | null; status: string;
  currentUnit: 'METER' | 'KG'; currentQty: number; newQty: number | null; suggestedQty: number | null;
  recordedWeightKg: number | null; recordedLengthM: number | null;
  currentUnitCost: number | null; newUnitCost: number | null; currency: string | null;
  totalValue: number | null; currentSalePrice: number | null; newSalePrice: number | null;
  blockers: string[]; warnings: string[]; skipped?: string;
}
export interface UnitChangePreview { targetUnit: TargetUnit; rows: UnitChangeRow[]; blocked: number; ready: number; skipped: number }
export type UnitSelection = { barcodes?: string[]; rollIds?: string[]; itemId?: string; colorId?: string | null };
export interface UnitOperation { id: string; target_unit: TargetUnit; status: 'APPLIED' | 'UNDONE'; reason: string; summary: Record<string, unknown>; created_at: string; undone_at: string | null; user_name: string | null }

export const rollUnitApi = {
  preview: (sel: UnitSelection, targetUnit: TargetUnit, overrides?: Record<string, number>) => post<UnitChangePreview>('/preview', { ...sel, targetUnit, overrides }),
  apply: (sel: UnitSelection, targetUnit: TargetUnit, overrides: Record<string, number> | undefined, reason: string, requestKey = reqKey()) =>
    post<{ operationId: string; summary: Record<string, unknown> }>('/apply', { ...sel, targetUnit, overrides, reason, requestKey }),
  undo: (operationId: string) => post<{ restored: number }>('/undo', { operationId }),
  operations: async () => (await apiFetch<{ ok: boolean; data: UnitOperation[] }>(`${base}/operations`)).data,
};
