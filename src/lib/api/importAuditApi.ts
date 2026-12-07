import { apiFetch } from './client';

export type AuditCategory = 'MATCH' | 'WRONG_ITEM_NAME' | 'WRONG_ITEM_CODE' | 'WRONG_COLOR_NAME' | 'WRONG_COLOR_CODE' | 'MULTI' | 'FORMAT_ONLY' | 'UNDETERMINED';

export interface AuditBatch {
  id: string; file_name: string; sheet_name: string | null; status: string; created_at: string;
  row_count: number; created_roll_count: number; source_type: string; warehouse_name: string | null;
}
export interface AuditRow {
  fileName: string; batchId: string; rowNo: number; barcode: string; rollId: string | null;
  current: { itemName: string; itemCode: string; colorName: string; colorCode: string; lotNo: string };
  expected: { itemName: string; itemCode: string; colorName: string; colorCode: string; lotNo: string; quantity: number; unit: string };
  qtyOriginal: number; qtyCurrent: number | null; qtyChanged: boolean; rollStatus: string | null; warehouse: string | null;
  laterMovements: number; category: AuditCategory; issues: string[]; lotMismatch: boolean; reason: string;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW'; source: 'DB' | 'FILE';
}
export interface AuditReport {
  generatedAt: string; readOnly: true;
  batches: Array<{ batchId: string; fileName: string; createdAt: string; status: string; rowCount: number; matchedUploadedFile: string | null }>;
  coverage: Array<{
    batchId: string; fileName: string; createdAt: string; status: string; shape: 'STOCK' | 'PURCHASE' | 'NONE';
    rows: number; rowsWithSource: number; rowsLinkedToRoll: number; rollsReferencingBatch: number; rollsWithoutSourceRow: number;
    level: 'FULL' | 'PARTIAL' | 'NONE'; needsUpload: boolean; note: string;
  }>;
  conflictingClassifications: Array<{ kind: 'COLOR_MULTI_CODE' | 'CODE_MULTI_COLOR'; itemName: string; itemCode: string; subject: string; values: string[]; rolls: number }>;
  duplicateItems: Array<{ name: string; code: string; itemIds: string[]; rolls: number }>;
  summary: Record<'totalRows' | 'matched' | 'wrongItemName' | 'wrongItemCode' | 'wrongColorName' | 'wrongColorCode' | 'multiIssue' | 'formatOnly' | 'undetermined' | 'lotMismatch' | 'qtyChangedSinceImport' | 'withLaterMovements' | 'uploadedFileMismatch' | 'auditedRolls' | 'affectedRolls' | 'duplicateRollLinks', number> & {
    exclusive: { itemNameOnly: number; itemCodeOnly: number; colorNameOnly: number; colorCodeOnly: number; multiIssue: number };
  };
  mergedItems: Array<{ itemId: string; itemName: string; itemCode: string; correctRolls: number; foreignRolls: number;
    foreign: Array<{ expectedItemName: string; expectedItemCode: string; rolls: number; meters: number; kg: number; targetItemId: string | null }> }>;
  mergedColors: Array<{ colorId: string | null; colorName: string; colorCode: string; correctRolls: number; foreignRolls: number;
    foreign: Array<{ expectedColorName: string; expectedColorCode: string; rolls: number }> }>;
  rows: AuditRow[]; notes: string[];
}
export interface UploadedFileRows {
  fileName: string; batchId?: string | null;
  rows: Array<{ seq: number; itemName: string; itemCode: string; colorName: string; colorNameTr?: string; colorCode: string; lotNo: string; quantity: number; unit: string; barcode?: string }>;
}

export async function listAuditBatches(): Promise<AuditBatch[]> {
  const res = await apiFetch<{ ok: boolean; data: AuditBatch[] }>('/api/inventory/import-audit/batches');
  return res.data;
}
export async function runImportAudit(body: { batchIds: string[]; files: UploadedFileRows[] }): Promise<AuditReport> {
  const res = await apiFetch<{ ok: boolean; data: AuditReport }>('/api/inventory/import-audit/run', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), timeoutMs: 180_000,
  });
  return res.data;
}
