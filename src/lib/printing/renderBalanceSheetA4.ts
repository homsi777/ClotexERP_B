import type { BalanceSheetData, BalanceSheetSection } from '../api/balanceSheetApi';
import { BRAND } from '../../branding';

const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
const num = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

function section(title: string, s: BalanceSheetSection): string {
  const rows = s.lines.map((l) => `<tr><td class="mono c">${esc(l.code)}</td><td>${esc(l.name)}</td><td class="n">${num(l.amount)}</td></tr>`).join('');
  return `<tr class="sec"><td colspan="3">${title}</td></tr>${rows || '<tr><td colspan="3" class="note">لا أرصدة</td></tr>'}
    <tr class="tot"><td colspan="2">إجمالي ${title}</td><td class="n">${num(s.total)}</td></tr>`;
}

/** الميزانية العمومية A4 بهوية المستندات الحالية — قسم مستقل لكل عملة (بلا تحويل بين العملات). */
export function renderBalanceSheetA4Html(d: BalanceSheetData, branchName?: string): string {
  const blocks = d.currencies.map((c) => `
    <h3>العملة: ${esc(c.currency)}</h3>
    <table><thead><tr><th style="width:18mm">الرمز</th><th>البند</th><th style="width:40mm">المبلغ (${esc(c.currency)})</th></tr></thead><tbody>
      ${section('الأصول', c.assets)}
      ${section('الالتزامات', c.liabilities)}
      ${section('حقوق الملكية', c.equity)}
      <tr class="tot"><td colspan="2">إجمالي الالتزامات وحقوق الملكية</td><td class="n">${num(c.liabilities.total + c.equity.total)}</td></tr>
    </tbody></table>
    <p class="note ${c.balanced ? '' : 'bad'}">${c.balanced ? 'الميزانية متوازنة.' : `تنبيه: فرق غير متوازن ${num(c.difference)} — راجع القيود.`}</p>`).join('') || '<p class="note">لا توجد أرصدة حتى هذا التاريخ.</p>';
  return `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8" /><title>الميزانية العمومية</title><style>
  @page { size: A4 portrait; margin: 8mm 10mm; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { font-family: Tahoma, Arial, sans-serif; color: #111; background: #fff; direction: rtl; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .brand { text-align: center; padding-bottom: 4mm; border-bottom: 0.4mm solid #333; margin-bottom: 4mm; }
  .brand img { height: 22mm; object-fit: contain; }
  .doc-title { text-align: center; font-size: 14pt; font-weight: 700; margin: 2mm 0 2mm; }
  .sub { text-align: center; font-size: 10pt; color: #444; margin-bottom: 4mm; }
  h3 { font-size: 11pt; margin: 5mm 0 2mm; }
  table { width: 100%; border-collapse: collapse; font-size: 9.5pt; }
  thead { display: table-header-group } tr { break-inside: avoid; page-break-inside: avoid }
  thead th { background: #4C3890; color: #fff; padding: 2mm; text-align: right; }
  td { border: 0.2mm solid #ccc; padding: 1.8mm; }
  .c { text-align: center; } .n { text-align: left; font-family: monospace; direction: ltr; } .mono { font-family: monospace; }
  tr.sec td { background: #f0edf9; font-weight: 700; }
  tr.tot td { background: #f2f2f2; font-weight: 700; }
  .note { font-size: 9pt; color: #444; margin-top: 1.5mm; } .bad { color: #b00020; font-weight: 700; }
  </style></head><body>
  <div class="brand"><img src="${BRAND.logoInline}" alt="${esc(BRAND.name)}" /></div>
  <div class="doc-title">الميزانية العمومية</div>
  <div class="sub">${branchName ? `${esc(branchName)} — ` : ''}كما في ${dmy(d.asOf)} — من القيود المرحَّلة فقط</div>
  ${blocks}
  </body></html>`;
}
