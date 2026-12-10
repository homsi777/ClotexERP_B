import { BRAND } from '../../branding';
import { groupRollRows, rollDisplayRowsFromReservation, ROLL_COLUMNS } from '../rolls/rollDisplay';
import { STATUS_LABEL, type ReservationDetail, type ReservationRow, type ReservationSummary } from '../api/stockReservationsApi';

/**
 * مستندات حجوزات البضاعة بالهوية البصرية الحالية. لا أسعار ولا مبالغ في أي منها
 * (الحجز لا يحمل أسعاراً أصلاً؛ والإرسالية لا تُعامل كإذن تسليم أو فاتورة).
 */
const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
const n2 = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dt = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('en-GB', { hour12: false }).replace(',', '') : '—');
const dmy = (iso: string | null | undefined) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '—');

export type Orientation = 'portrait' | 'landscape';

function shell(title: string, body: string, orientation: Orientation, branch?: string) {
  return `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8" /><title>${esc(title)}</title><style>
  @page { size: A4 ${orientation}; margin: 8mm 10mm; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { font-family: Tahoma, Arial, sans-serif; color: #111; background: #fff; direction: rtl; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .doc { page-break-after: always; } .doc:last-child { page-break-after: auto; }
  .brand { text-align: center; padding-bottom: 3mm; border-bottom: 0.4mm solid #333; margin-bottom: 3mm; }
  .brand img { height: 20mm; object-fit: contain; }
  .doc-title { text-align: center; font-size: 14pt; font-weight: 700; margin: 1mm 0 2mm; }
  .sub { text-align: center; font-size: 9.5pt; color: #444; margin-bottom: 3mm; }
  .meta { display: grid; grid-template-columns: repeat(3, 1fr); gap: 1.5mm 4mm; font-size: 9.5pt; margin-bottom: 3mm; }
  .meta b { color: #4C3890; }
  table { width: 100%; border-collapse: collapse; font-size: 9pt; margin-bottom: 3mm; }
  thead { display: table-header-group } tr { break-inside: avoid; page-break-inside: avoid }
  thead th { background: #4C3890; color: #fff; padding: 1.6mm; text-align: right; }
  td { border: 0.2mm solid #ccc; padding: 1.4mm; }
  table.compact { font-size: 7pt; } table.compact td, table.compact th { padding: 0.9mm; word-break: break-word; }
  .c { text-align: center; } .n { text-align: left; font-family: monospace; direction: ltr; }
  tr.grp td { background: #f0edf9; font-weight: 700; } tr.sub td { background: #f2f2f2; font-weight: 700; } tr.tot td { background: #e6e1f5; font-weight: 700; }
  .note { font-size: 9pt; color: #444; margin: 1.5mm 0; } .warn { border: 0.3mm dashed #b00020; color: #b00020; text-align: center; padding: 1.5mm; font-size: 9pt; margin-bottom: 3mm; }
  .sign { display: flex; justify-content: space-between; margin-top: 10mm; font-size: 9.5pt; } .sign div { width: 30%; border-top: 0.3mm solid #333; padding-top: 1.5mm; text-align: center; }
  .foot { text-align: center; font-size: 8pt; color: #666; margin-top: 4mm; }
  </style></head><body>${body}</body></html>`.replace('</body>', `<!-- ${esc(branch ?? '')} --></body>`);
}
const brand = () => `<div class="brand"><img src="${BRAND.logoInline}" alt="${esc(BRAND.name)}" /></div>`;

// ─────────────── قائمة الحجوزات (تقرير جدولي) ───────────────
/** أعمدة قائمة الحجوزات القابلة للاختيار (رقم الحجز والعميل ثابتان دائماً). */
export const LIST_COLUMNS = [
  { key: 'order', label: 'الأوردر' }, { key: 'date', label: 'التاريخ' }, { key: 'user', label: 'الموظف' },
  { key: 'warehouse', label: 'المستودع' }, { key: 'materials', label: 'الخامات' }, { key: 'rolls', label: 'الأتواب' },
  { key: 'meters', label: 'الأمتار' }, { key: 'kg', label: 'الكيلو' }, { key: 'age', label: 'العمر (يوم)' },
  { key: 'expiry', label: 'الانتهاء' }, { key: 'status', label: 'الحالة' }, { key: 'invoice', label: 'فاتورة البيع' },
] as const;
export type ListColKey = (typeof LIST_COLUMNS)[number]['key'];
export const ALL_LIST_COLS: ListColKey[] = LIST_COLUMNS.map((c) => c.key);

export function renderReservationsListHtml(items: ReservationRow[], summary: ReservationSummary, note: string, orientation: Orientation = 'landscape', branch?: string, cols: ListColKey[] = ALL_LIST_COLS): string {
  // الطولي: خط أصغر فقط — لا تُحذف أعمدة قسراً؛ المستخدم يختار الأعمدة.
  const compact = orientation === 'portrait';
  const on = new Set<string>(cols);
  const colDefs: Array<{ key: string; head: string; cell: (r: ReservationRow, i: number) => string }> = [
    { key: 'idx', head: '#', cell: (_r, i) => `<td class="c">${i + 1}</td>` },
    { key: 'no', head: 'رقم الحجز', cell: (r) => `<td>${esc(r.no)}${r.kind !== 'RESERVATION' ? ' <small>(قديم)</small>' : ''}</td>` },
    { key: 'customer', head: 'العميل', cell: (r) => `<td>${esc(r.customerName)}</td>` },
    { key: 'order', head: 'الأوردر', cell: (r) => `<td>${esc(r.orderNo ?? '—')}</td>` },
    { key: 'date', head: 'التاريخ', cell: (r) => `<td class="c">${esc(dt(r.createdAt))}</td>` },
    { key: 'user', head: 'الموظف', cell: (r) => `<td>${esc(r.userName ?? '—')}</td>` },
    { key: 'warehouse', head: 'المستودع', cell: (r) => `<td>${esc(r.warehouseNames ?? '—')}</td>` },
    { key: 'materials', head: 'الخامات', cell: (r) => `<td class="c">${r.materials}</td>` },
    { key: 'rolls', head: 'الأتواب', cell: (r) => `<td class="c">${r.rolls}</td>` },
    { key: 'meters', head: 'الأمتار', cell: (r) => `<td class="n">${n2(r.meters)}</td>` },
    { key: 'kg', head: 'الكيلو', cell: (r) => `<td class="n">${n2(r.kg)}</td>` },
    { key: 'age', head: 'العمر (يوم)', cell: (r) => `<td class="c">${r.ageDays}</td>` },
    { key: 'expiry', head: 'الانتهاء', cell: (r) => `<td class="c">${esc(dmy(r.expiresOn))}</td>` },
    { key: 'status', head: 'الحالة', cell: (r) => `<td>${esc(STATUS_LABEL[r.status] ?? r.status)}${r.overdue ? ' ⚠' : ''}</td>` },
    { key: 'invoice', head: 'فاتورة البيع', cell: (r) => `<td>${esc(r.invoiceNo ?? '—')}</td>` },
  ].filter((c) => ['idx', 'no', 'customer'].includes(c.key) || on.has(c.key));
  const rows = items.map((r, i) => `<tr>${colDefs.map((c) => c.cell(r, i)).join('')}</tr>`).join('');
  const tot = items.reduce((a, r) => ({ rolls: a.rolls + r.rolls, m: a.m + r.meters, kg: a.kg + r.kg }), { rolls: 0, m: 0, kg: 0 });
  const totals: Record<string, string> = { rolls: `<td class="c">${tot.rolls}</td>`, meters: `<td class="n">${n2(tot.m)}</td>`, kg: `<td class="n">${n2(tot.kg)}</td>` };
  const label = `الإجمالي العام — ${items.length} حجز / ${summary.customers} عميل`;
  let totRow = ''; let pending = 0; let labelDone = false;
  for (const c of colDefs) {
    if (totals[c.key]) { if (!labelDone) { totRow += `<td colspan="${pending}">${label}</td>`; labelDone = true; } else if (pending) totRow += `<td colspan="${pending}"></td>`; pending = 0; totRow += totals[c.key]; } else pending++;
  }
  if (!labelDone) totRow = `<td colspan="${colDefs.length}">${label}</td>`; else if (pending) totRow += `<td colspan="${pending}"></td>`;
  return shell('قائمة حجوزات البضاعة', `<div class="doc">${brand()}<div class="doc-title">قائمة حجوزات البضاعة</div>
    <div class="sub">${branch ? `${esc(branch)} — ` : ''}${esc(note)} — ${esc(dt(new Date().toISOString()))}</div>
    <table class="list${compact ? ' compact' : ''}"><thead><tr>${colDefs.map((c) => `<th>${c.head}</th>`).join('')}</tr></thead>
    <tbody>${rows || `<tr><td colspan="${colDefs.length}" class="c">لا حجوزات</td></tr>`}
    <tr class="tot">${totRow}</tr></tbody></table></div>`, orientation, branch);
}

// ─────────────── مستند حجز (تفصيلي / إجمالي) ───────────────
function metaBlock(d: ReservationDetail) {
  const h = d.header;
  return `<div class="meta"><div><b>رقم الحجز:</b> ${esc(h.reservationNo)}</div><div><b>التاريخ:</b> ${esc(dt(h.createdAt))}</div><div><b>الحالة:</b> ${esc(STATUS_LABEL[h.status])}</div>
    <div><b>العميل:</b> ${esc(h.customerName)}</div><div><b>الأوردر:</b> ${esc(h.orderNo ?? '—')}</div><div><b>المرجع الخارجي:</b> ${esc(h.externalRef ?? '—')}</div>
    <div><b>الموظف:</b> ${esc(h.userName ?? '—')}</div><div><b>المستودع:</b> ${esc(h.warehouseName ?? '—')}</div><div><b>ينتهي في:</b> ${esc(dmy(h.expiresOn))}</div>
    ${h.invoiceNo ? `<div><b>فاتورة البيع:</b> ${esc(h.invoiceNo)}</div>` : ''}</div>`;
}
const qty = (r: { entryBasis: string | null; lengthM: number; weightKg: number | null }) => (r.entryBasis === 'WEIGHT' ? { m: 0, kg: Number(r.weightKg ?? r.lengthM) } : { m: Number(r.lengthM), kg: 0 });

/** جدول الأتواب الموحّد (نفس تعريف التوب وترتيب الأعمدة بكل الشاشات): الخامة، الدسان، كود اللون، اسم اللون، المتر، الكيلو، رقم التوب، الباركود، اللوط. */
function rollsTableHtml(d: ReservationDetail, mode: 'DETAILED' | 'SUMMARY' | 'DISPATCH'): { table: string; materials: number; colors: number } {
  const rows = rollDisplayRowsFromReservation(d.rolls);
  const { materials, grand } = groupRollRows(rows);
  const colorsCount = materials.reduce((a, m) => a + m.colors.length, 0);
  if (mode === 'SUMMARY') {
    const body = materials.map((m) => m.colors.map((c) => `<tr><td>${esc(m.materialName)}</td><td class="c">${esc(m.dsan)}</td><td class="c">${esc(c.row.colorCode)}</td><td>${esc(c.row.colorName)}</td><td class="c">${c.totals.rolls}</td><td class="n">${n2(c.totals.meters)}</td><td class="n">${n2(c.totals.kg)}</td></tr>`).join('')
      + `<tr class="sub"><td colspan="4">إجمالي الخامة — ${esc(m.materialName)}${m.dsan ? ` (${esc(m.dsan)})` : ''}</td><td class="c">${m.totals.rolls}</td><td class="n">${n2(m.totals.meters)}</td><td class="n">${n2(m.totals.kg)}</td></tr>`).join('');
    return {
      table: `<table><thead><tr><th>اسم الخامة</th><th>كود الدسان</th><th>كود اللون</th><th>اسم اللون</th><th>عدد الأتواب</th><th>المتر</th><th>الكيلو</th></tr></thead><tbody>${body || '<tr><td colspan="7" class="c">لا أتواب</td></tr>'}
      <tr class="tot"><td colspan="4">الإجمالي العام — ${grand.rolls} توب / ${colorsCount} لون</td><td class="c">${grand.rolls}</td><td class="n">${n2(grand.meters)}</td><td class="n">${n2(grand.kg)}</td></tr></tbody></table>`,
      materials: materials.length, colors: colorsCount,
    };
  }
  const body = materials.map((m) => m.colors.map((c) => c.rows.map((r) => `<tr><td>${esc(r.materialName)}</td><td class="c">${esc(r.dsan)}</td><td class="c">${esc(r.colorCode)}</td><td>${esc(r.colorName)}</td><td class="n">${r.meters ? n2(r.meters) : '—'}</td><td class="n">${r.kg ? n2(r.kg) : '—'}</td><td class="c">${r.seq}</td><td class="n">${esc(r.barcode)}</td><td class="c">${esc(r.lot || '—')}</td></tr>`).join('')
      + `<tr class="sub"><td colspan="4">إجمالي اللون — ${esc(c.row.colorName)}${c.row.colorCode ? ` (${esc(c.row.colorCode)})` : ''} — ${c.totals.rolls} توب</td><td class="n">${n2(c.totals.meters)}</td><td class="n">${n2(c.totals.kg)}</td><td colspan="3"></td></tr>`).join('')
      + `<tr class="grp"><td colspan="4">إجمالي الخامة — ${esc(m.materialName)}${m.dsan ? ` (${esc(m.dsan)})` : ''} — ${m.totals.rolls} توب</td><td class="n">${n2(m.totals.meters)}</td><td class="n">${n2(m.totals.kg)}</td><td colspan="3"></td></tr>`).join('');
  return {
    table: `<table><thead><tr>${ROLL_COLUMNS.map((c) => `<th>${c.label}</th>`).join('')}</tr></thead><tbody>${body || '<tr><td colspan="9" class="c">لا أتواب</td></tr>'}
    <tr class="tot"><td colspan="4">الإجمالي العام — ${grand.rolls} توب / ${colorsCount} لون</td><td class="n">${n2(grand.meters)}</td><td class="n">${n2(grand.kg)}</td><td colspan="3"></td></tr></tbody></table>`,
    materials: materials.length, colors: colorsCount,
  };
}

function docBody(d: ReservationDetail, mode: 'DETAILED' | 'SUMMARY' | 'DISPATCH', branch?: string): string {
  const title = mode === 'DISPATCH' ? 'إرسالية حجز بضاعة' : mode === 'SUMMARY' ? 'مستند حجز بضاعة — إجمالي' : 'مستند حجز بضاعة — تفصيلي';
  return `<div class="doc">${brand()}<div class="doc-title">${title}</div>${metaBlock(d)}
    ${mode === 'DISPATCH' ? '<div class="warn">إرسالية حجز بضاعة — ليست إذن تسليم ولا فاتورة بيع</div>' : ''}
    ${rollsTableHtml(d, mode).table}
    ${d.header.notes ? `<div class="note"><b>ملاحظات:</b> ${esc(d.header.notes)}</div>` : ''}
    ${mode === 'DISPATCH' ? '<div class="sign"><div>أمين المستودع</div><div>المستلم</div><div>المراجع</div></div>' : ''}
    <div class="foot">${branch ? esc(branch) + ' — ' : ''}${esc(BRAND.name)}</div></div>`;
}

export function renderReservationDocsHtml(details: ReservationDetail[], mode: 'DETAILED' | 'SUMMARY' | 'DISPATCH', orientation: Orientation = 'portrait', branch?: string): string {
  const title = mode === 'DISPATCH' ? 'إرساليات حجوزات البضاعة' : 'مستندات حجوزات البضاعة';
  return shell(title, details.map((d) => docBody(d, mode, branch)).join(''), orientation, branch);
}
