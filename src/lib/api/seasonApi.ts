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

export async function lookupItemSeasons(items: Array<{ name: string; code: string }>): Promise<Array<{ name: string; code: string; season: FabricSeason | null }>> {
  const res = await apiFetch<{ ok: boolean; data: Array<{ name: string; code: string; season: FabricSeason | null }> }>('/api/fabric/items/season-lookup', {
    method: 'POST',
    body: JSON.stringify({ items }),
  });
  return res.data;
}
