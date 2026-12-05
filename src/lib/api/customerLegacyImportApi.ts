import { apiFetch } from './client';
import type { LegacyStatementParsedRow } from '../customerLegacyStatementExcelParser';

export interface LegacyImportResult {
  invoicesCreated: number;
  journalEntriesCreated: number;
  openingBalancePosted: boolean;
  /** مصدر سعر الصرف المستخدم للمكافئ بالدولار فقط (الكشف والقيود بالعملة الأصلية). */
  rateSource?: 'PROVIDED' | 'STORED' | 'UNKNOWN';
  skipped: string[];
}

export async function importCustomerLegacyStatement(
  customerId: string,
  payload: {
    fileName: string;
    currencyCode: string;
    /** اختياري: بلا قيمة يُستخدم سعر الفرع المخزَّن. */
    exchangeRateToUsd?: number;
    openingBalanceDebit: number;
    openingBalanceCredit: number;
    /** استكمال الناقص من ملف مستورد سابقاً (لا يكرر الموجود). */
    completeMissing?: boolean;
    rows: LegacyStatementParsedRow[];
  },
): Promise<LegacyImportResult> {
  const res = await apiFetch<{ ok: boolean; data: LegacyImportResult }>(
    `/api/customers/${customerId}/legacy-statement-import`,
    { method: 'POST', body: JSON.stringify(payload) },
  );
  return res.data;
}
