import { apiFetch } from './client';

export interface YarnCategoryNode { id: string; parent_id: string | null; code: string; name: string; is_active: boolean; children?: YarnCategoryNode[] }
const B = '/api/yarn/categories';
const send = (method: 'POST' | 'PUT' | 'PATCH', body?: unknown) => ({ method, body: body === undefined ? undefined : JSON.stringify(body) });

export const getYarnTree = async (all = false) =>
  (await apiFetch<{ ok: boolean; data: YarnCategoryNode[]; levels: string[] }>(all ? `${B}` : `${B}/tree`)).data;
export const createYarnCategory = (b: { name?: string; code?: string; parent_id?: string | null }) => apiFetch<{ ok: boolean; data: YarnCategoryNode }>(B, send('POST', b));
export const updateYarnCategory = (id: string, b: { name?: string; code?: string }) => apiFetch<{ ok: boolean }>(`${B}/${id}`, send('PUT', b));
export const toggleYarnCategory = (id: string) => apiFetch<{ ok: boolean }>(`${B}/${id}/toggle-status`, send('PATCH'));
export const resolveYarnClassification = async (b: { level1CategoryId: string; level2CategoryId: string; level3CategoryId?: string; level4CategoryId?: string }) =>
  (await apiFetch<{ ok: boolean; data: { itemId: string; colorId: string | null; itemName: string; itemCode: string; created: { item: boolean; color: boolean } } }>(`${B}/resolve`, send('POST', b))).data;
