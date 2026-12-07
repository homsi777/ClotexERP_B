/**
 * تقرير شاشة المالك: كشوف العملاء التاريخية المستوردة (فواتير بيع + قيود مرتجع/مقبوض/مدفوع/شراء) بتاريخ المستند الأصلي
 * ولكل عملة على حدة. للقراءة فقط: لا يكتب شيئاً ولا يمسّ الصناديق أو البنوك أو المخزون أو الأرصدة،
 * ولا يحتسب الرصيد الافتتاحي (source_type='OPENING') مبيعاتٍ أو مقبوضات.
 *  scope: historical = المستورد من كشوف قديمة، new = حركات البرنامج، all = الاثنان.
 */
type Db = { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> };
export type HistoryScope = 'historical' | 'new' | 'all';
export type HistoryKind = 'sales' | 'salesReturns' | 'receipts' | 'payments' | 'purchases' | 'purchaseReturns' | 'otherJournals';
export interface HistoryRow { currency: string; kind: HistoryKind; source: 'historical' | 'new'; count: number; total: number }

const LEGACY_JE = `je.description LIKE '% — مستورد من %' AND je.source_type='MANUAL'`;
const LEGACY_INV = `(si.notes LIKE 'مستورد من كشف حساب قديم%')`;

/** تصنيف نوع المستند من وصف القيد المستورد: «<نوع المستند> <رقم> — مستورد من <ملف>». */
export function classifyLegacyDoc(description: string): HistoryKind {
  const d = description.trim();
  if (d.startsWith('سند قبض')) return 'receipts';
  if (d.startsWith('سند دفع')) return 'payments';
  if (d.startsWith('مرتجع بيع')) return 'salesReturns';
  if (d.startsWith('مرتجع شراء')) return 'purchaseReturns';
  if (d.startsWith('فاتورة شراء')) return 'purchases';
  if (d.startsWith('فاتورة بيع')) return 'sales';
  return 'otherJournals';
}

export async function getStatementHistory(db: Db, companyId: string, from: string, to: string, scope: HistoryScope): Promise<{ from: string; to: string; scope: HistoryScope; rows: HistoryRow[] }> {
  const out: HistoryRow[] = [];
  const add = (r: { currency: string; kind: HistoryKind; source: 'historical' | 'new'; n: string | number; total: string | number }) =>
    out.push({ currency: r.currency, kind: r.kind, source: r.source, count: Number(r.n), total: Math.round(Number(r.total) * 100) / 100 });

  if (scope !== 'new') {
    // فواتير البيع المستوردة (أُنشئت بتاريخها الأصلي)
    for (const r of (await db.query(
      `SELECT si.currency_code AS currency, count(*) AS n, COALESCE(sum(si.total_amount),0) AS total FROM sales_invoices si
        WHERE si.company_id=$1 AND si.document_status='CONFIRMED' AND ${LEGACY_INV} AND si.invoice_date BETWEEN $2::date AND $3::date GROUP BY 1`, [companyId, from, to])).rows)
      add({ ...r, kind: 'sales', source: 'historical' });
    // باقي المستندات: قيود يدوية على حساب العميل (مدين/دائن الملف)، دون الرصيد الافتتاحي
    const je = (await db.query(
      `SELECT je.description, jl.currency_code AS currency, COALESCE(sum(jl.credit),0) AS credit, COALESCE(sum(jl.debit),0) AS debit
         FROM journal_entries je JOIN journal_lines jl ON jl.entry_id=je.id
        WHERE je.company_id=$1 AND je.status='POSTED' AND ${LEGACY_JE} AND jl.party_type='CUSTOMER'
          AND je.entry_date BETWEEN $2::date AND $3::date GROUP BY je.id, je.description, jl.currency_code`, [companyId, from, to])).rows;
    const acc = new Map<string, { currency: string; kind: HistoryKind; n: number; total: number }>();
    for (const r of je) {
      const kind = classifyLegacyDoc(String(r.description));
      // مقبوضات/مرتجع بيع/فاتورة شراء تُسجَّل دائنة على العميل؛ المدفوعات/مرتجع الشراء/مبيعات بلا بنود مدينة
      const amount = ['receipts', 'salesReturns', 'purchases'].includes(kind) ? Number(r.credit) : ['payments', 'purchaseReturns', 'sales'].includes(kind) ? Number(r.debit) : Math.max(Number(r.credit), Number(r.debit));
      const k = `${r.currency}|${kind}`;
      const cur = acc.get(k) ?? { currency: r.currency, kind, n: 0, total: 0 };
      cur.n += 1; cur.total += amount; acc.set(k, cur);
    }
    for (const v of acc.values()) add({ ...v, source: 'historical' });
  }

  if (scope !== 'historical') {
    for (const r of (await db.query(
      `SELECT si.currency_code AS currency, count(*) AS n, COALESCE(sum(si.total_amount),0) AS total FROM sales_invoices si
        WHERE si.company_id=$1 AND si.document_status='CONFIRMED' AND NOT ${LEGACY_INV} AND si.invoice_date BETWEEN $2::date AND $3::date GROUP BY 1`, [companyId, from, to])).rows)
      add({ ...r, kind: 'sales', source: 'new' });
    for (const r of (await db.query(
      `SELECT v.currency_code AS currency, v.voucher_type AS t, count(*) AS n, COALESCE(sum(v.amount),0) AS total FROM vouchers v
        WHERE v.company_id=$1 AND v.status='CONFIRMED' AND v.voucher_date BETWEEN $2::date AND $3::date GROUP BY 1,2`, [companyId, from, to])).rows)
      add({ currency: r.currency, kind: r.t === 'RECEIPT' ? 'receipts' : 'payments', source: 'new', n: r.n, total: r.total });
    for (const r of (await db.query(
      `SELECT ri.currency_code AS currency, ri.return_type AS t, count(*) AS n, COALESCE(sum(ri.total_amount),0) AS total FROM return_invoices ri
        WHERE ri.company_id=$1 AND ri.status='CONFIRMED' AND ri.return_date BETWEEN $2::date AND $3::date GROUP BY 1,2`, [companyId, from, to])).rows)
      add({ currency: r.currency, kind: r.t === 'SALES_RETURN' ? 'salesReturns' : 'purchaseReturns', source: 'new', n: r.n, total: r.total });
    for (const r of (await db.query(
      `SELECT pi.currency_code AS currency, count(*) AS n, COALESCE(sum(pi.total_amount),0) AS total FROM purchase_invoices pi
        WHERE pi.company_id=$1 AND pi.document_status='CONFIRMED' AND pi.invoice_date BETWEEN $2::date AND $3::date GROUP BY 1`, [companyId, from, to])).rows)
      add({ ...r, kind: 'purchases', source: 'new' });
  }
  return { from, to, scope, rows: out.sort((a, b) => a.currency.localeCompare(b.currency) || a.kind.localeCompare(b.kind) || a.source.localeCompare(b.source)) };
}
