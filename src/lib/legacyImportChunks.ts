import type { LegacyStatementParsedRow } from './customerLegacyStatementExcelParser';

/** حجم تقريبي لسطر عند إرساله (JSON). */
const rowBytes = (r: unknown) => JSON.stringify(r).length;

/** يزيل ما لا يلزم الخادم (الصف الخام والحقول الفارغة) لتصغير الطلب. */
export function slimRow(r: LegacyStatementParsedRow): LegacyStatementParsedRow {
  const { raw: _raw, ...rest } = r as LegacyStatementParsedRow & { raw?: unknown };
  void _raw;
  return Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== null && v !== undefined && v !== '')) as unknown as LegacyStatementParsedRow;
}

/** يقسّم الصفوف إلى أجزاء بحدود مجموعات المستند (رأس + تفاصيله) بحيث لا يتجاوز كل طلب ~maxBytes (حد nginx الافتراضي 1MB). */
export function chunkLegacyRows(rows: LegacyStatementParsedRow[], maxBytes = 600_000): LegacyStatementParsedRow[][] {
  const chunks: LegacyStatementParsedRow[][] = [];
  let cur: LegacyStatementParsedRow[] = [];
  let size = 0;
  for (const raw of rows) {
    const r = slimRow(raw);
    const isHeader = r.rowIndex === r.headerRowIndex;
    const b = rowBytes(r);
    if (isHeader && cur.length && size + b > maxBytes) { chunks.push(cur); cur = []; size = 0; }
    cur.push(r); size += b;
  }
  if (cur.length) chunks.push(cur);
  return chunks;
}

