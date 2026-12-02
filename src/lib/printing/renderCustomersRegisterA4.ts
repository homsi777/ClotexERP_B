import { BRAND } from '../../branding';
import type { RegisterPrintData, RegisterPrintRow } from '../api/customersApi';
import {
  REGISTER_COLUMNS, type RegisterColumnId, type RegisterPrintSettings,
} from '../customers/customerRegisterPrint';

const FONT = "Tahoma, Arial, 'Segoe UI', 'Arabic Typesetting', sans-serif";
const NAVY = '#4C3890';
const GOLD = '#B89854';

const esc = (v: unknown) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const money = (n: number) => (Math.round((Number(n) || 0) * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export interface RegisterPrintMeta {
  /** نص يصف نطاق الطباعة: «كل العملاء» / «نتيجة التصفية الحالية» / «العملاء المحدّدون». */
  scopeLabel: string;
  /** الفلاتر المستخدمة بنص مقروء (فارغة = بلا فلاتر). */
  filterLabels: string[];
}

function financeCell(r: RegisterPrintRow, col: RegisterColumnId): string {
  const f = r.finance ?? [];
  if (!f.length) return '<span class="muted">—</span>';
  const pick = (x: (typeof f)[number]) => (col === 'previousBalance' ? x.previousBalance : col === 'ordersValue' ? x.ordersValue : col === 'payments' ? x.payments : x.remaining);
  return f.map((x) => `<div class="ccy-line"><span class="ccy">${esc(x.currency)}</span> ${money(pick(x))}</div>`).join('');
}

function cell(r: RegisterPrintRow, col: RegisterColumnId): string {
  switch (col) {
    case 'name': return `<td class="text name">${esc(r.name)}${r.isActive ? '' : ' <span class="muted">(موقوف)</span>'}</td>`;
    case 'code': return `<td class="ltr">${esc(r.code)}</td>`;
    case 'phone': return `<td class="ltr">${esc(r.phone || '—')}</td>`;
    case 'address': return `<td class="text">${esc(r.address || '—')}</td>`;
    case 'categories': return `<td>${r.categories.length ? r.categories.map((c) => esc(c.name)).join('، ') : '<span class="muted">غير مصنف</span>'}</td>`;
    case 'rep': return `<td>${esc(r.salesRepName || '—')}</td>`;
    case 'notes': return `<td class="text">${esc(r.notes || '')}</td>`;
    default: return `<td class="num">${financeCell(r, col)}</td>`;
  }
}

/**
 * سجل العملاء A4 بهوية الشركة: ترويسة (الشعار + العنوان + الفرع + التاريخ + العدد + الفلاتر)، جدول يتكرر رأسه بكل صفحة،
 * ترقيم «صفحة س من ص» بهامش الصفحة، وإجماليات لكل عملة عند اختيار أعمدة الأرصدة (للمخوَّل فقط — تُمرَّر من الخادم).
 */
export function renderCustomersRegisterA4Html(data: RegisterPrintData, settings: RegisterPrintSettings, meta: RegisterPrintMeta): string {
  const cols = REGISTER_COLUMNS.filter((c) => settings.columns.includes(c.id));
  const totalPct = cols.reduce((a, c) => a + c.widthPct, 0) || 100;
  const landscape = settings.orientation === 'landscape';
  const date = new Date(data.generatedAt || Date.now());
  const dateText = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const hasFinance = cols.some((c) => c.finance);
  const head = cols.map((c) => `<th style="width:${(c.widthPct / totalPct * 100).toFixed(1)}%">${esc(c.label)}</th>`).join('');
  const body = data.rows.length
    ? data.rows.map((r, i) => `<tr><td class="idx">${i + 1}</td>${cols.map((c) => cell(r, c.id)).join('')}</tr>`).join('')
    : `<tr><td colspan="${cols.length + 1}" class="empty">لا يوجد عملاء مطابقون</td></tr>`;
  const totalsRows = hasFinance && data.financeTotals?.length
    ? `<tfoot>${data.financeTotals.map((t) => `<tr class="tot"><td class="idx"></td><td class="text" colspan="${Math.max(1, cols.filter((c) => !c.finance).length)}">إجمالي ${esc(t.currency)} (${t.customers} عميل)</td>${cols.filter((c) => c.finance).map((c) => `<td class="num">${money(c.id === 'previousBalance' ? t.previousBalance : c.id === 'ordersValue' ? t.ordersValue : c.id === 'payments' ? t.payments : t.remaining)}</td>`).join('')}</tr>`).join('')}</tfoot>`
    : '';
  const filters = meta.filterLabels.length ? meta.filterLabels.map(esc).join(' • ') : 'بلا فلاتر';
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl"><head><meta charset="UTF-8" /><title>سجل العملاء</title>
<style>
  @page { size: A4 ${landscape ? 'landscape' : 'portrait'}; margin: 9mm 9mm 14mm;
    @bottom-center { content: "صفحة " counter(page) " من " counter(pages); font: 9px ${FONT}; color: #444; } }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { font-family: ${FONT}; color: #1f1f1f; background: #fff; direction: rtl; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .doc-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px; gap: 10px; }
  .doc-title { font-size: 22px; font-weight: 900; color: ${NAVY}; line-height: 1.2; margin-bottom: 4px; }
  .doc-meta { font-size: 10.5px; color: #222; line-height: 1.55; }
  .doc-meta b { color: ${NAVY}; }
  .brand-logo { height: 62px; width: auto; object-fit: contain; }
  .gold-rule { height: 1.5px; background: ${GOLD}; margin: 4px 0 8px; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  thead { display: table-header-group; }
  tfoot { display: table-row-group; }
  tr { break-inside: avoid; page-break-inside: avoid; }
  thead th { background: ${NAVY}; color: #fff; font-size: 10px; font-weight: 900; padding: 6px 4px; text-align: center; border-left: 1px solid rgba(255,255,255,.22); }
  thead th:last-child { border-left: none; }
  tbody td, tfoot td { padding: 5px 4px; font-size: 9.6px; text-align: center; border-bottom: 1px solid #ece7f6; vertical-align: middle; word-break: break-word; }
  tbody tr:nth-child(even) td { background: #f7f4fc; }
  td.text { text-align: right; }
  td.name { font-weight: 700; }
  td.ltr { direction: ltr; unicode-bidi: embed; }
  td.num { direction: ltr; text-align: center; font-variant-numeric: tabular-nums; }
  td.idx { width: 4%; color: #666; }
  thead th.idx { width: 4%; }
  .ccy-line { white-space: nowrap; }
  .ccy { color: ${NAVY}; font-weight: 700; font-size: 8.5px; }
  .muted { color: #888; }
  .empty { padding: 22px; color: #777; }
  tr.tot td { background: #efeaf8 !important; font-weight: 900; border-top: 1.5px solid ${NAVY}; }
</style></head>
<body>
  <div class="doc-head">
    <div>
      <div class="doc-title">سجل العملاء</div>
      <div class="doc-meta"><b>الفرع:</b> ${esc(data.branchName || '—')} &nbsp;|&nbsp; <b>التاريخ:</b> ${esc(dateText)} &nbsp;|&nbsp; <b>إجمالي العملاء:</b> ${data.total}</div>
      <div class="doc-meta"><b>النطاق:</b> ${esc(meta.scopeLabel)} &nbsp;|&nbsp; <b>الفلاتر:</b> ${filters}</div>
    </div>
    <img class="brand-logo" src="${BRAND.logoInline}" alt="${esc(BRAND.name)}" />
  </div>
  <div class="gold-rule"></div>
  <table>
    <thead><tr><th class="idx">#</th>${head}</tr></thead>
    <tbody>${body}</tbody>
    ${totalsRows}
  </table>
</body></html>`;
}
