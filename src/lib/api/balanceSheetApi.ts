import { apiFetch } from './client';

export interface BalanceSheetLine { code: string; name: string; amount: number; note?: string }
export interface BalanceSheetSection { lines: BalanceSheetLine[]; total: number }
export interface BalanceSheetCurrency {
  currency: string; assets: BalanceSheetSection; liabilities: BalanceSheetSection; equity: BalanceSheetSection; difference: number; balanced: boolean;
}
export interface BalanceSheetData { asOf: string; currencies: BalanceSheetCurrency[] }

export const getBalanceSheet = (f: { asOf?: string; currency?: string } = {}, mode: '' | '/print' | '/export' = '') => {
  const p = new URLSearchParams();
  if (f.asOf) p.set('asOf', f.asOf);
  if (f.currency) p.set('currency', f.currency);
  const qs = p.toString();
  return apiFetch<{ ok: boolean; data: BalanceSheetData }>(`/api/finance/balance-sheet${mode}${qs ? `?${qs}` : ''}`);
};
