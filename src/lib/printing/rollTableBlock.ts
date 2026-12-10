/**
 * كتلة جدول الأتواب المشتركة للمستندات التي تحافظ على قالبها ولغتها الخاصة (إرساليات إدخال/قص/مصنعية…).
 * تُدرَج داخل أي قالب: الأعمدة بالترتيب المعتمد (الخامة، الدسان، كود اللون، اسم اللون، المتر، الكيلو، رقم التوب، الباركود، اللوط)
 * ثم أي أعمدة خاصة بالمستند، ترقيم 1..N، إجمالي لكل لون ولكل خامة والإجمالي العام، بأسماء إجماليات صحيحة غير مخلوطة.
 * (مستندات الحجز والفواتير تستعمل قالب الفاتورة نفسه؛ هذه الكتلة لباقي المستندات.)
 */
import { groupRollRows, type RollDisplayRow, type RollTotals } from '../rolls/rollDisplay';

export type RollBlockLang = 'ar' | 'tr';

const LABELS = {
  ar: {
    material: 'اسم الخامة', dsan: 'كود الدسان', colorCode: 'كود اللون', colorName: 'اسم اللون', meters: 'المتر', kg: 'الكيلو',
    seq: 'رقم التوب', barcode: 'الباركود', lot: 'رقم اللوط', colorTotal: 'إجمالي اللون', materialTotal: 'إجمالي الخامة', grand: 'الإجمالي العام',
    rolls: 'توب', totalMeters: 'إجمالي الأمتار', totalKg: 'إجمالي الوزن الفعلي', kgUnit: 'منها كمية معتمدة بالكيلو', none: 'لا أتواب',
  },
  tr: {
    material: 'Kumaş adı', dsan: 'Desen kodu', colorCode: 'Renk kodu', colorName: 'Renk adı', meters: 'Metre', kg: 'Kg',
    seq: 'Top no', barcode: 'Barkod', lot: 'Lot no', colorTotal: 'Renk toplamı', materialTotal: 'Kumaş toplamı', grand: 'Genel toplam',
    rolls: 'top', totalMeters: 'Toplam metre', totalKg: 'Toplam gerçek ağırlık', kgUnit: 'bunun kg birimli miktarı', none: 'Top yok',
  },
} as const;

export interface RollBlockExtraColumn {
  label: string;
  /** محتوى الخلية (نص عادي — يُهرَّب تلقائياً). */
  cell: (row: RollDisplayRow) => string;
  /** خلية الإجمالي العام اختيارية (مثل مجموع القيمة). */
  total?: (rows: RollDisplayRow[]) => string;
}

const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
export const fmt2 = (n: number) => (Number.isFinite(n) ? n : 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** سطر ملخص الإجماليات بأسمائها (للشاشة والطباعة وExcel بالنص نفسه). */
export function rollTotalsSummaryText(t: RollTotals, lang: RollBlockLang = 'ar'): string {
  const L = LABELS[lang];
  const parts = [`${t.rolls} ${L.rolls}`, `${L.totalMeters}: ${fmt2(t.meters)}`, `${L.totalKg}: ${fmt2(t.kg)}`];
  if (t.kgUnit > 0) parts.push(`${L.kgUnit}: ${fmt2(t.kgUnit)}`);
  return parts.join(' — ');
}

export function renderRollTableBlockHtml(rows: RollDisplayRow[], opts: { lang?: RollBlockLang; extraColumns?: RollBlockExtraColumn[] } = {}): string {
  const lang = opts.lang ?? 'ar';
  const L = LABELS[lang];
  const dir = lang === 'ar' ? 'rtl' : 'ltr';
  const extras = opts.extraColumns ?? [];
  const { materials, grand } = groupRollRows(rows);
  const baseCols = 9;
  const colCount = baseCols + extras.length;
  const metersCell = (r: RollDisplayRow) => (r.basis === 'WEIGHT' ? '—' : fmt2(r.meters));
  const kgCell = (r: RollDisplayRow) => (r.kg ? fmt2(r.kg) : '—');
  const head = [L.material, L.dsan, L.colorCode, L.colorName, L.meters, L.kg, L.seq, L.barcode, L.lot, ...extras.map((e) => e.label)];
  const body = materials.map((m) => m.colors.map((c) => c.rows.map((r) => `<tr>
      <td class="t">${esc(r.materialName)}</td><td class="c">${esc(r.dsan)}</td><td class="c">${esc(r.colorCode || '—')}</td><td class="c">${esc(r.colorName || '—')}</td>
      <td class="n">${metersCell(r)}</td><td class="n">${kgCell(r)}</td><td class="c">${r.seq}</td><td class="c mono">${esc(r.barcode || '—')}</td><td class="c">${esc(r.lot || '—')}</td>
      ${extras.map((e) => `<td class="c">${esc(e.cell(r))}</td>`).join('')}</tr>`).join('')
    + `<tr class="rtb-sub"><td colspan="4">${L.colorTotal} — ${esc(c.row.colorName || '—')}${c.row.colorCode ? ` (${esc(c.row.colorCode)})` : ''} — ${c.totals.rolls} ${L.rolls}</td><td class="n">${fmt2(c.totals.meters)}</td><td class="n">${fmt2(c.totals.kg)}</td><td colspan="${colCount - 6}"></td></tr>`).join('')
    + `<tr class="rtb-mat"><td colspan="4">${L.materialTotal} — ${esc(m.materialName)}${m.dsan ? ` (${esc(m.dsan)})` : ''} — ${m.totals.rolls} ${L.rolls}</td><td class="n">${fmt2(m.totals.meters)}</td><td class="n">${fmt2(m.totals.kg)}</td><td colspan="${colCount - 6}"></td></tr>`).join('');
  const extraTotals = extras.map((e) => `<td class="n">${e.total ? esc(e.total(rows)) : ''}</td>`).join('');
  return `<style>
    .rtb{width:100%;border-collapse:collapse;font-size:9pt;margin:2mm 0}
    .rtb thead{display:table-header-group}.rtb tr{break-inside:avoid;page-break-inside:avoid}
    .rtb th{background:#4C3890;color:#fff;padding:1.8mm;text-align:center;font-weight:700}
    .rtb td{border:.2mm solid #ccc;padding:1.5mm;font-size:9pt}
    .rtb .t{text-align:${dir === 'rtl' ? 'right' : 'left'}}.rtb .c{text-align:center}.rtb .n{text-align:center;font-family:monospace;direction:ltr}.rtb .mono{font-family:monospace}
    .rtb tr.rtb-sub td{background:#f1edfa;font-weight:700}.rtb tr.rtb-mat td{background:#e6e1f5;font-weight:700}.rtb tr.rtb-tot td{background:#d9d2f0;font-weight:900}
    .rtb-sum{font-size:9pt;font-weight:700;margin:1mm 0 3mm;color:#333}
  </style>
  <table class="rtb" dir="${dir}"><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>
    ${body || `<tr><td colspan="${colCount}" class="c">${L.none}</td></tr>`}
    <tr class="rtb-tot"><td colspan="4">${L.grand} — ${grand.rolls} ${L.rolls}</td><td class="n">${fmt2(grand.meters)}</td><td class="n">${fmt2(grand.kg)}</td><td colspan="3"></td>${extraTotals}</tr>
  </tbody></table>
  <div class="rtb-sum" dir="${dir}">${esc(rollTotalsSummaryText(grand, lang))}</div>`;
}
