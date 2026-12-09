import { BRAND } from '../../branding';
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
export function renderReservationsListHtml(items: ReservationRow[], summary: ReservationSummary, note: string, orientation: Orientation = 'landscape', branch?: string): string {
  // الطولي: أعمدة المستودع والخامات تُحذف وخط أصغر كي لا يقتطع الجدول من الحافة
  const compact = orientation === 'portrait';
  const rows = items.map((r, i) => `<tr><td class="c">${i + 1}</td><td>${esc(r.no)}${r.kind !== 'RESERVATION' ? ' <small>(قديم)</small>' : ''}</td><td>${esc(r.customerName)}</td><td>${esc(r.orderNo ?? '—')}</td>
    <td class="c">${esc(dt(r.createdAt))}</td><td>${esc(r.userName ?? '—')}</td>${compact ? '' : `<td>${esc(r.warehouseNames ?? '—')}</td><td class="c">${r.materials}</td>`}<td class="c">${r.rolls}</td>
    <td class="n">${n2(r.meters)}</td><td class="n">${n2(r.kg)}</td><td class="c">${r.ageDays}</td><td class="c">${esc(dmy(r.expiresOn))}</td>
    <td>${esc(STATUS_LABEL[r.status] ?? r.status)}${r.overdue ? ' ⚠' : ''}</td><td>${esc(r.invoiceNo ?? '—')}</td></tr>`).join('');
  const tot = items.reduce((a, r) => ({ rolls: a.rolls + r.rolls, m: a.m + r.meters, kg: a.kg + r.kg }), { rolls: 0, m: 0, kg: 0 });
  return shell('قائمة حجوزات البضاعة', `<div class="doc">${brand()}<div class="doc-title">قائمة حجوزات البضاعة</div>
    <div class="sub">${branch ? `${esc(branch)} — ` : ''}${esc(note)} — ${esc(dt(new Date().toISOString()))}</div>
    <table class="list${compact ? ' compact' : ''}"><thead><tr><th>#</th><th>رقم الحجز</th><th>العميل</th><th>الأوردر</th><th>التاريخ</th><th>الموظف</th>${compact ? '' : '<th>المستودع</th><th>الخامات</th>'}<th>الأتواب</th><th>الأمتار</th><th>الكيلو</th><th>العمر (يوم)</th><th>الانتهاء</th><th>الحالة</th><th>فاتورة البيع</th></tr></thead>
    <tbody>${rows || '<tr><td colspan="${compact ? 13 : 15}" class="c">لا حجوزات</td></tr>'}
    <tr class="tot"><td colspan="${compact ? 6 : 8}">الإجمالي العام — ${items.length} حجز / ${summary.customers} عميل</td><td class="c">${tot.rolls}</td><td class="n">${n2(tot.m)}</td><td class="n">${n2(tot.kg)}</td><td colspan="4"></td></tr></tbody></table></div>`, orientation, branch);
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

function groups(d: ReservationDetail) {
  const live = d.rolls.filter((r) => !r.removed);
  const map = new Map<string, { material: string; dsam: string; color: string; code: string; rolls: typeof live }>();
  for (const r of live) {
    const k = `${r.itemId}|${r.colorId ?? ''}`;
    if (!map.has(k)) map.set(k, { material: r.materialName ?? '—', dsam: r.dsam ?? '', color: r.colorName ?? '—', code: r.colorCode ?? '', rolls: [] });
    map.get(k)!.rolls.push(r);
  }
  return [...map.values()];
}

function docBody(d: ReservationDetail, mode: 'DETAILED' | 'SUMMARY' | 'DISPATCH', branch?: string): string {
  const title = mode === 'DISPATCH' ? 'إرسالية حجز بضاعة' : mode === 'SUMMARY' ? 'مستند حجز بضاعة — إجمالي' : 'مستند حجز بضاعة — تفصيلي';
  const gs = groups(d);
  const showBarcode = mode !== 'SUMMARY';
  let seq = 0;
  const body = gs.map((g) => {
    const sums = g.rolls.reduce((a, r) => ({ m: a.m + qty(r).m, kg: a.kg + qty(r).kg }), { m: 0, kg: 0 });
    const head = `<tr class="grp"><td colspan="${showBarcode ? 7 : 5}">${esc(g.material)}${g.dsam ? ` — دسان ${esc(g.dsam)}` : ''} — ${esc(g.color)}${g.code ? ` (${esc(g.code)})` : ''}</td></tr>`;
    const lines = showBarcode ? g.rolls.map((r) => { seq += 1; const q = qty(r); return `<tr><td class="c">${r.seq}</td><td class="n">${esc(r.barcode)}</td><td class="c">${esc(r.lot ?? '—')}</td><td class="c">${esc(r.rollNo ?? '—')}</td><td class="n">${q.m ? n2(q.m) : '—'}</td><td class="n">${q.kg ? n2(q.kg) : '—'}</td><td class="c">${r.sold ? 'مباع' : ''}</td></tr>`; }).join('') : '';
    const sub = showBarcode
      ? `<tr class="sub"><td colspan="4">إجمالي اللون — ${g.rolls.length} توب</td><td class="n">${n2(sums.m)}</td><td class="n">${n2(sums.kg)}</td><td></td></tr>`
      : `<tr><td>${esc(g.material)}</td><td>${esc(g.color)}</td><td class="c">${g.rolls.length}</td><td class="n">${n2(sums.m)}</td><td class="n">${n2(sums.kg)}</td></tr>`;
    return head + lines + sub;
  }).join('');
  const thead = showBarcode
    ? '<tr><th>#</th><th>الباركود</th><th>اللوط</th><th>رقم التوب</th><th>الطول (م)</th><th>الوزن (كجم)</th><th></th></tr>'
    : '<tr><th>الخامة</th><th>اللون</th><th>عدد الأتواب</th><th>الأمتار</th><th>الكيلو</th></tr>';
  return `<div class="doc">${brand()}<div class="doc-title">${title}</div>${metaBlock(d)}
    ${mode === 'DISPATCH' ? '<div class="warn">إرسالية حجز بضاعة — ليست إذن تسليم ولا فاتورة بيع</div>' : ''}
    <table><thead>${thead}</thead><tbody>${body || `<tr><td colspan="7" class="c">لا أتواب</td></tr>`}
    <tr class="tot"><td colspan="${showBarcode ? 4 : 2}">الإجمالي العام — ${d.totals.rolls} توب / ${gs.length} لون</td>${showBarcode ? '' : `<td class="c">${d.totals.rolls}</td>`}<td class="n">${n2(d.totals.meters)}</td><td class="n">${n2(d.totals.kg)}</td>${showBarcode ? '<td></td>' : ''}</tr></tbody></table>
    ${d.header.notes ? `<div class="note"><b>ملاحظات:</b> ${esc(d.header.notes)}</div>` : ''}
    ${mode === 'DISPATCH' ? '<div class="sign"><div>أمين المستودع</div><div>المستلم</div><div>المراجع</div></div>' : ''}
    <div class="foot">${branch ? esc(branch) + ' — ' : ''}${esc(BRAND.name)}</div></div>`;
}

export function renderReservationDocsHtml(details: ReservationDetail[], mode: 'DETAILED' | 'SUMMARY' | 'DISPATCH', orientation: Orientation = 'portrait', branch?: string): string {
  const title = mode === 'DISPATCH' ? 'إرساليات حجوزات البضاعة' : 'مستندات حجوزات البضاعة';
  return shell(title, details.map((d) => docBody(d, mode, branch)).join(''), orientation, branch);
}
