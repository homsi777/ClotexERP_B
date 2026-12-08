const esc = (v: unknown) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const num = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });

export interface TaxonomyPdfColor { name: string; code: string; rolls: number; meters: number; kg: number; reserved: number }
export interface TaxonomyPdfItem { name: string; code: string; stage: string; state: string; rolls: number; meters: number; kg: number; reserved: number; colors: TaxonomyPdfColor[] }

/** تقرير PDF لشجرة تصنيفات الخامات كما تظهر في الشاشة (حسب البحث والفلاتر الحالية). */
export function renderTaxonomyTreeA4Html(opts: { items: TaxonomyPdfItem[]; filterLabel: string; withColors: boolean; printedAt?: Date }): string {
  const at = (opts.printedAt ?? new Date()).toLocaleString('en-GB', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  const tot = opts.items.reduce((a, i) => ({ r: a.r + i.rolls, m: a.m + i.meters, k: a.k + i.kg }), { r: 0, m: 0, k: 0 });
  const rows = opts.items.map((i) => {
    const head = `<tr class="item"><td>${esc(i.name)}</td><td class="c mono">${esc(i.code)}</td><td class="c">${esc(i.stage)}</td><td class="c">${esc(i.state)}</td><td class="c mono">${i.rolls}</td><td class="c mono">${num(i.meters)}</td><td class="c mono">${num(i.kg)}</td><td class="c mono">${i.reserved}</td></tr>`;
    const cols = opts.withColors ? i.colors.map((c) => `<tr><td class="ind">${esc(c.name)}</td><td class="c mono">${esc(c.code)}</td><td></td><td></td><td class="c mono">${c.rolls}</td><td class="c mono">${num(c.meters)}</td><td class="c mono">${num(c.kg)}</td><td class="c mono">${c.reserved}</td></tr>`).join('') : '';
    return head + cols;
  }).join('') || '<tr><td colspan="8" class="c">لا توجد بيانات</td></tr>';
  return `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8" /><title>شجرة تصنيفات الخامات</title><style>
@page { size: A4 portrait; margin: 0; }
* { box-sizing: border-box; }
html, body { width: 210mm; margin: 0 auto; background: #fff; color: #111; direction: rtl; font-family: Tahoma, Arial, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.page { padding: 8mm; }
h1 { margin: 0; text-align: center; color: #4C3890; font-size: 17px; }
.meta { display: flex; justify-content: space-between; margin: 6px 0 8px; font-size: 10px; font-weight: 700; color: #475569; }
table { width: 100%; border-collapse: collapse; font-size: 9.5px; }
th { background: #4C3890; color: #fff; padding: 4px; text-align: center; }
td { border-bottom: 1px solid #e2e8f0; padding: 3px 4px; }
thead { display: table-header-group; } tr { page-break-inside: avoid; }
tr.item td { background: #f1f5f9; font-weight: 700; }
.c { text-align: center; } .mono { font-family: Consolas, monospace; direction: ltr; } .ind { padding-right: 18px; }
tfoot td { font-weight: 800; background: #ede9fe; }
</style></head><body><div class="page">
<h1>شجرة تصنيفات الخامات</h1>
<div class="meta"><span>${esc(opts.filterLabel)}</span><span>تاريخ الطباعة: ${at}</span></div>
<table><thead><tr><th>الخامة / اللون</th><th>الكود التجاري</th><th>النوع</th><th>الحالة</th><th>أتواب</th><th>متر</th><th>كغ</th><th>محجوز</th></tr></thead>
<tbody>${rows}</tbody>
<tfoot><tr><td colspan="4">الإجمالي (${opts.items.length} خامة)</td><td class="c mono">${tot.r}</td><td class="c mono">${num(tot.m)}</td><td class="c mono">${num(tot.k)}</td><td></td></tr></tfoot></table>
</div></body></html>`;
}
