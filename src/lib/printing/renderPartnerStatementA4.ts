import type { PartnerStatement } from '../api/partnerAccountsApi';
import { BRAND } from '../../branding';

function esc(s: unknown): string {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}
const num = (n: number) => (Number.isFinite(n) ? n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '0.00');
const dmy = (iso: string | null) => (iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '—');

const KIND_AR: Record<string, string> = { PARTNER: 'شريك', MANAGEMENT: 'إدارة', FINANCER: 'ممول' };
const CLASS_AR: Record<string, string> = { EQUITY_CURRENT: 'جاري حقوق ملكية', MANAGEMENT_CURRENT: 'جاري الإدارة', LOAN: 'تمويل / قرض' };

/** كشف حساب شريك/إدارة/ممول — A4 بنفس الهوية البصرية لبقية المستندات؛ كل عملة بجدول مستقل (لا جمع بين العملات). */
export function renderPartnerStatementA4Html(st: PartnerStatement): string {
  const sections = st.currencies.map((ccy) => {
    const rows = st.rows.filter((r) => r.currency === ccy);
    const opening = st.opening[ccy] ?? 0;
    const tot = st.totals[ccy] ?? { debit: 0, credit: 0, closing: opening };
    const body = rows.map((r) => `<tr>
      <td class="c">${dmy(r.date)}</td><td>${esc(r.description)}</td><td class="c mono">${esc(r.reference || r.entryNo)}</td>
      <td class="n">${r.debit ? num(r.debit) : ''}</td><td class="n">${r.credit ? num(r.credit) : ''}</td><td class="n b">${num(r.balance)}</td></tr>`).join('');
    return `<h3>العملة: ${esc(ccy)}</h3>
    <table><thead><tr><th>التاريخ</th><th>البيان</th><th>المرجع</th><th>مدين</th><th>دائن</th><th>الرصيد</th></tr></thead>
    <tbody><tr class="op"><td colspan="5">رصيد افتتاحي</td><td class="n b">${num(opening)}</td></tr>${body}</tbody>
    <tfoot><tr><td colspan="3">الإجمالي</td><td class="n">${num(tot.debit)}</td><td class="n">${num(tot.credit)}</td><td class="n">${num(tot.closing)}</td></tr></tfoot></table>
    <p class="note">${tot.closing > 0 ? 'الرصيد الختامي دائن: مستحق للحساب على الشركة' : tot.closing < 0 ? 'الرصيد الختامي مدين: مستحق على الحساب للشركة' : 'الرصيد صفر'}</p>`;
  }).join('') || '<p class="note">لا توجد حركات.</p>';

  return `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8" /><title>كشف حساب ${esc(st.partner.name)}</title><style>
  @page { size: A4 portrait; margin: 8mm 10mm; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { font-family: Tahoma, Arial, sans-serif; color: #111; background: #fff; direction: rtl; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .brand { text-align: center; padding-bottom: 4mm; border-bottom: 0.4mm solid #333; margin-bottom: 4mm; }
  .brand img { height: 22mm; object-fit: contain; }
  .doc-title { text-align: center; font-size: 14pt; font-weight: 700; margin: 2mm 0 4mm; }
  .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 2mm 6mm; margin-bottom: 4mm; font-size: 10pt; }
  .meta .lbl { color: #555; font-weight: 700; } .meta .val { font-weight: 700; }
  h3 { font-size: 11pt; margin: 5mm 0 2mm; }
  table { width: 100%; border-collapse: collapse; font-size: 9.5pt; }
  thead { display: table-header-group } tr { break-inside: avoid; page-break-inside: avoid }
  thead th { background: #4C3890; color: #fff; padding: 2mm; text-align: right; }
  td { border: 0.2mm solid #ccc; padding: 1.8mm; }
  .c { text-align: center; } .n { text-align: left; font-family: monospace; direction: ltr; } .b { font-weight: 700; } .mono { font-family: monospace; }
  tr.op td { background: #f7f5fc; font-weight: 700; }
  tfoot td { font-weight: 700; background: #f2f2f2; }
  .note { font-size: 9pt; color: #444; margin-top: 1.5mm; }
  </style></head><body>
  <div class="brand"><img src="${BRAND.logoInline}" alt="${esc(BRAND.name)}" /></div>
  <div class="doc-title">كشف حساب — الشركاء والتمويل</div>
  <div class="meta">
    <div><span class="lbl">الحساب: </span><span class="val">${esc(st.partner.name)} (${esc(st.partner.code)})</span></div>
    <div><span class="lbl">النوع: </span><span class="val">${esc(KIND_AR[st.partner.kind] ?? st.partner.kind)} — ${esc(CLASS_AR[st.partner.classification] ?? '')}</span></div>
    <div><span class="lbl">من: </span><span class="val">${dmy(st.from)}</span></div>
    <div><span class="lbl">إلى: </span><span class="val">${dmy(st.to)}</span></div>
  </div>
  ${sections}
  </body></html>`;
}
