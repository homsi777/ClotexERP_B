import {
  distinctCustomerCount,
  summarizeDuesByCurrency,
  type DuesRow,
} from '../customers/customerDuesReport';

export interface CustomerDuesReportLabels {
  title: string;
  customerCount: string;
  lineCount: string;
  reportDate: string;
  colCode: string;
  colName: string;
  colCurrency: string;
  colDebit: string;
  colCredit: string;
  colBalance: string;
  colLastPayment: string;
  colLastPaymentDate: string;
  colNote: string;
  sumCurrency: string;
  sumCustomerCount: string;
  sumDebitBalances: string;
  sumCreditBalances: string;
  sumNet: string;
  debitSide: string;
  creditSide: string;
  noData: string;
  noTotals: string;
  fetchFailed: string;
  /** ملاحظة تفسيرية أسفل الملخص */
  legend: string;
  page: string;
  of: string;
}

export interface CustomerDuesReportBrand {
  name: string;
  description: string;
  logoSrc: string;
}

const esc = (value: unknown): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');

const money = (value: number): string =>
  value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * كشف ذمم العملاء (A4 عمودي): رأس مدمج بالصفحة الأولى، عناوين الأعمدة تتكرر بكل صفحة،
 * الصف لا ينقسم بين صفحتين، خط مقروء بلا فراغات (ارتفاع الصف بحسب محتواه).
 * ترقيم الصفحات والتاريخ يضيفهما الخادم (data-clotex-doc="party-dues-a4").
 */
export function renderCustomerDuesReportHtml(input: {
  rows: DuesRow[];
  reportDate: string;
  lang: 'ar' | 'tr';
  labels: CustomerDuesReportLabels;
  brand: CustomerDuesReportBrand;
  /** نص أسفل الصفحة (يستعمله الخادم): «صفحة x من y» */
  noteSanitizer: (notes?: string | null) => string;
}): string {
  const { rows, reportDate, labels: L, brand } = input;
  const summary = summarizeDuesByCurrency(rows);
  const customers = distinctCustomerCount(rows);

  const balanceCell = (row: DuesRow): string => {
    if (row.failed) return '—';
    if (Math.abs(row.balance) < 0.005) return money(0);
    return `${money(Math.abs(row.balance))} ${row.balance > 0 ? esc(L.debitSide) : esc(L.creditSide)}`;
  };

  const summaryRows = summary
    .map((s) => `
      <tr>
        <td>${esc(s.currency)}</td>
        <td class="num">${s.customerCount}</td>
        <td class="num">${money(s.debitBalances)}</td>
        <td class="num">${money(s.creditBalances)}</td>
        <td class="num">${money(Math.abs(s.net))} ${s.net >= 0 ? esc(L.debitSide) : esc(L.creditSide)}</td>
      </tr>`)
    .join('') || `<tr><td colspan="5" class="center">${esc(L.noTotals)}</td></tr>`;

  const bodyRows = rows
    .map((row) => `
      <tr>
        <td class="code">${esc(row.code)}</td>
        <td class="name">${esc(row.name)}</td>
        <td class="cur">${esc(row.currency)}</td>
        <td class="num">${row.failed ? '—' : money(row.debit)}</td>
        <td class="num">${row.failed ? '—' : money(row.credit)}</td>
        <td class="num bal">${balanceCell(row)}</td>
        <td class="num">${row.lastPaymentAmount > 0 ? money(row.lastPaymentAmount) : '—'}</td>
        <td class="date">${row.lastPaymentDate ? esc(row.lastPaymentDate) : '—'}</td>
        <td class="note">${row.failed ? `<b>${esc(L.fetchFailed)}</b> ` : ''}${esc(input.noteSanitizer(row.notes))}</td>
      </tr>`)
    .join('') || `<tr><td colspan="9" class="center">${esc(L.noData)}</td></tr>`;

  return `<!doctype html>
<html lang="${input.lang}" dir="rtl" data-clotex-doc="party-dues-a4" data-report-date="${esc(reportDate)}" data-page-label="${esc(L.page)}" data-of-label="${esc(L.of)}">
<head>
<meta charset="utf-8" />
<title>${esc(L.title)}</title>
<style>
  @page { size: A4 portrait; margin: 10mm 8mm 16mm 8mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: Tahoma, Arial, sans-serif; color: #0f172a; font-size: 12px; line-height: 1.35; }
  .head { display: flex; align-items: center; justify-content: space-between; gap: 12px; border-bottom: 2px solid #1e293b; padding-bottom: 6px; margin-bottom: 8px; }
  .head .brandbox { display: flex; align-items: center; gap: 10px; }
  .logo { height: 44px; width: auto; object-fit: contain; }
  .brand { font-weight: 800; font-size: 16px; color: #1e293b; }
  .desc { font-size: 11px; color: #475569; }
  .title { text-align: center; font-weight: 800; font-size: 18px; margin: 2px 0 6px; }
  .meta { display: flex; justify-content: space-between; color: #334155; font-size: 11px; margin-bottom: 6px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: 1px solid #cbd5e1; padding: 4px 5px; text-align: right; vertical-align: middle; }
  th { background: #e2e8f0 !important; font-size: 11px; font-weight: 700; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  td { font-size: 12px; font-weight: 600; }
  thead { display: table-header-group; }
  tfoot { display: table-footer-group; }
  tr { page-break-inside: avoid; break-inside: avoid; }
  tbody tr:nth-child(even) { background: #f8fafc; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .summary { margin-bottom: 4px; border: 1px solid #94a3b8; }
  .summary td, .summary th { font-size: 12px; }
  .legend { font-size: 10.5px; color: #475569; margin: 0 0 8px; }
  .num { direction: ltr; text-align: right; white-space: nowrap; }
  .center { text-align: center; }
  .code { white-space: nowrap; width: 9%; }
  .name { width: 22%; font-size: 12.5px; font-weight: 700; }
  .cur { width: 6%; text-align: center; font-weight: 700; }
  .date { white-space: nowrap; width: 9%; }
  .note { color: #334155; width: 14%; font-size: 11px; font-weight: 500; word-break: break-word; }
  .bal { font-weight: 800; }
</style>
</head>
<body>
  <div class="head">
    <div class="brandbox">
      ${brand.logoSrc ? `<img class="logo" src="${brand.logoSrc}" alt="${esc(brand.name)}" />` : ''}
      <div><div class="brand">${esc(brand.name)}</div><div class="desc">${esc(brand.description)}</div></div>
    </div>
  </div>
  <div class="title">${esc(L.title)}</div>
  <div class="meta">
    <div>${esc(L.customerCount)} ${customers} — ${esc(L.lineCount)} ${rows.length}</div>
    <div>${esc(L.reportDate)} ${esc(reportDate)}</div>
  </div>
  <table class="summary">
    <thead><tr>
      <th>${esc(L.sumCurrency)}</th><th>${esc(L.sumCustomerCount)}</th>
      <th>${esc(L.sumDebitBalances)}</th><th>${esc(L.sumCreditBalances)}</th><th>${esc(L.sumNet)}</th>
    </tr></thead>
    <tbody>${summaryRows}</tbody>
  </table>
  <p class="legend">${esc(L.legend)}</p>
  <table>
    <thead><tr>
      <th>${esc(L.colCode)}</th><th>${esc(L.colName)}</th><th>${esc(L.colCurrency)}</th>
      <th>${esc(L.colDebit)}</th><th>${esc(L.colCredit)}</th><th>${esc(L.colBalance)}</th>
      <th>${esc(L.colLastPayment)}</th><th>${esc(L.colLastPaymentDate)}</th><th>${esc(L.colNote)}</th>
    </tr></thead>
    <tbody>${bodyRows}</tbody>
  </table>
</body>
</html>`;
}
