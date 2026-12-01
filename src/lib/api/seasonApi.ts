import { apiFetch } from './client';

/** التصنيف الموسمي للخامات — داخلي فقط (لا يظهر بأي مستند أو ستيكر أو رابط عام). */
export type FabricSeason = 'SUMMER' | 'WINTER' | 'UNCLASSIFIED';

export const SEASON_LABELS: Record<FabricSeason, string> = {
  SUMMER: 'صيفي',
  WINTER: 'شتوي',
  UNCLASSIFIED: 'غير مصنف',
};

export const SEASON_ORDER: FabricSeason[] = ['SUMMER', 'WINTER', 'UNCLASSIFIED'];

export interface SeasonSummaryRow {
  season: FabricSeason;
  items: number;
  rolls: number;
  meters: number;
  kg: number;
  /** القيمة بتكلفة الأتواب الرسمية — تصل فقط لمن يملك «عرض المالية». */
  value?: Array<{ currency: string; amount: number }>;
}

export async function getSeasonSummary(): Promise<SeasonSummaryRow[]> {
  const res = await apiFetch<{ ok: boolean; data: SeasonSummaryRow[] }>('/api/fabric/items/season-summary');
  return res.data;
}

/** تصنيف فردي (مصفوفة بعنصر واحد) أو جماعي. */
export async function setItemsSeason(ids: string[], season: FabricSeason): Promise<{ changed: number; requested: number }> {
  const res = await apiFetch<{ ok: boolean; data: { changed: number; requested: number } }>('/api/fabric/items/season', {
    method: 'PATCH',
    body: JSON.stringify({ ids, season }),
  });
  return res.data;
}

export async function lookupItemSeasons(items: Array<{ name: string; code: string }>): Promise<Array<{ name: string; code: string; season: FabricSeason | null; patternId: string | null }>> {
  const res = await apiFetch<{ ok: boolean; data: Array<{ name: string; code: string; season: FabricSeason | null; patternId: string | null }> }>('/api/fabric/items/season-lookup', {
    method: 'POST',
    body: JSON.stringify({ items }),
  });
  return res.data;
}

// ───── نمط القماش (محور مستقل عن الموسم، وقائمة قابلة للإدارة) ─────
export interface FabricPattern { id: string; name: string; sort_order: number; is_active: boolean; items?: number }

export async function listPatterns(all = false): Promise<FabricPattern[]> {
  const res = await apiFetch<{ ok: boolean; data: FabricPattern[] }>(`/api/fabric/patterns${all ? '?all=1' : ''}`);
  return res.data;
}
export async function createPattern(name: string): Promise<FabricPattern> {
  const res = await apiFetch<{ ok: boolean; data: FabricPattern }>('/api/fabric/patterns', { method: 'POST', body: JSON.stringify({ name }) });
  return res.data;
}
export async function updatePattern(id: string, patch: { name?: string; isActive?: boolean; sortOrder?: number }): Promise<FabricPattern> {
  const res = await apiFetch<{ ok: boolean; data: FabricPattern }>(`/api/fabric/patterns/${id}`, { method: 'PUT', body: JSON.stringify(patch) });
  return res.data;
}

/** تصنيف محورين مستقلين: الحقل غير المُرسَل لا يتغير، و patternId=null = غير مصنف. */
export async function classifyItems(ids: string[], patch: { season?: FabricSeason; patternId?: string | null }): Promise<{ changed: number; requested: number }> {
  const res = await apiFetch<{ ok: boolean; data: { changed: number; requested: number } }>('/api/fabric/items/classify', {
    method: 'PATCH', body: JSON.stringify({ ids, ...patch }),
  });
  return res.data;
}

export interface ClassificationFilter { season?: FabricSeason | ''; patternId?: string }
export interface ClassificationSummaryRow { key: string | null; name?: string; items: number; rolls: number; meters: number; kg: number; value?: Array<{ currency: string; amount: number }> }
export async function getClassificationSummary(f: ClassificationFilter = {}): Promise<{ bySeason: ClassificationSummaryRow[]; byPattern: ClassificationSummaryRow[] }> {
  const q = new URLSearchParams();
  if (f.season) q.set('season', f.season);
  if (f.patternId) q.set('patternId', f.patternId);
  const res = await apiFetch<{ ok: boolean; data: { bySeason: ClassificationSummaryRow[]; byPattern: ClassificationSummaryRow[] } }>(`/api/fabric/items/classification-summary${q.toString() ? `?${q}` : ''}`);
  return res.data;
}

export interface TreeClassification {
  info: Record<string, { itemIds: string[]; season: FabricSeason | 'MIXED'; patternId: string | null | 'MIXED' }>;
  matchedIds: string[] | null;
}
export async function getTreeClassification(f: ClassificationFilter = {}): Promise<TreeClassification> {
  const q = new URLSearchParams();
  if (f.season) q.set('season', f.season);
  if (f.patternId) q.set('patternId', f.patternId);
  const res = await apiFetch<{ ok: boolean; data: TreeClassification }>(`/api/fabric/categories/classification${q.toString() ? `?${q}` : ''}`);
  return res.data;
}
