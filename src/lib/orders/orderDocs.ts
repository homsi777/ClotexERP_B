import { PRIORITY_LABELS, STAGE_LABELS, type TrackingRow } from '../api/orderTrackingApi';

/** مستندات الطلبيات للعميل/الإدارة (بلا أي أسعار أو تكاليف). */
export type OrderDocKind = 'confirmation' | 'status';
export const ORDER_DOC_LABELS: Record<OrderDocKind, string> = { confirmation: 'تأكيد طلبية', status: 'تقرير حالة الطلبيات' };

const n = (v: number) => (Math.round(v * 100) / 100).toLocaleString('en-US');
const u = (r: TrackingRow) => (r.unit === 'kg' ? 'كغ' : 'م');
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"]/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m] as string));

export function groupByOrder(rows: TrackingRow[]): Array<{ orderNo: string; customer: string; date: string; rows: TrackingRow[] }> {
  const m = new Map<string, { orderNo: string; customer: string; date: string; rows: TrackingRow[] }>();
  for (const r of rows) {
    const g = m.get(r.orderId) ?? { orderNo: r.orderNo, customer: r.customerName, date: r.orderDate, rows: [] };
    g.rows.push(r); m.set(r.orderId, g);
  }
  return [...m.values()];
}

/** نص مختصر للمشاركة (واتساب/بريد/نسخ). */
export function orderStatusText(rows: TrackingRow[]): string {
  const lines: string[] = [];
  for (const g of groupByOrder(rows)) {
    lines.push(`📋 طلبية ${g.orderNo} — ${g.customer} (${g.date})`);
    for (const r of g.rows) {
      const bits = [`${r.materialName}${r.designCode ? ` / ${r.designCode}` : ''}${r.colorName ? ` / ${r.colorName}` : ''}`, `المطلوب ${n(r.ordered)} ${u(r)}`, `المسلّم ${n(r.delivered)}`, `المتبقي ${n(r.remainingDelivery)}`];
      if (r.stage !== 'NONE') bits.push(`المرحلة: ${STAGE_LABELS[r.stage]}`);
      if (r.agreedDeliveryDate) bits.push(`التسليم: ${r.agreedDeliveryDate}`);
      if (r.expectedReadyDate) bits.push(`الجاهزية المتوقعة: ${r.expectedReadyDate}`);
      lines.push(`• ${bits.join(' — ')}`);
    }
    lines.push('');
  }
  return lines.join('\n').trim();
}

export const whatsappUrl = (text: string) => `https://wa.me/?text=${encodeURIComponent(text)}`;
export const mailtoUrl = (text: string) => `mailto:?subject=${encodeURIComponent('حالة الطلبيات')}&body=${encodeURIComponent(text)}`;

export function orderDocHtml(kind: OrderDocKind, rows: TrackingRow[]): string {
  const groups = groupByOrder(rows);
  const body = groups.map((g) => {
    const head = kind === 'confirmation'
      ? `<th>الخامة</th><th>الدسان</th><th>اللون</th><th>الكمية المطلوبة</th><th>موعد التسليم المتفق</th><th>ملاحظات</th>`
      : `<th>الخامة</th><th>اللون</th><th>المطلوب</th><th>المحجوز</th><th>المسلّم</th><th>المتبقي</th><th>المرحلة</th><th>الأولوية</th><th>التسليم</th><th>الجاهزية المتوقعة</th>`;
    const trs = g.rows.map((r) => (kind === 'confirmation'
      ? `<tr><td>${esc(r.materialName)}</td><td>${esc(r.designCode)}</td><td>${esc(r.colorName)}${r.colorCode ? ` (${esc(r.colorCode)})` : ''}</td><td>${n(r.ordered)} ${u(r)}</td><td>${esc(r.agreedDeliveryDate ?? '—')}</td><td>${esc(r.note ?? '')}</td></tr>`
      : `<tr><td>${esc(r.materialName)}</td><td>${esc(r.colorName)}</td><td>${n(r.ordered)} ${u(r)}</td><td>${n(r.reserved)}</td><td>${n(r.delivered)}</td><td>${n(r.remainingDelivery)}</td><td>${esc(STAGE_LABELS[r.stage])}</td><td>${esc(PRIORITY_LABELS[r.priority])}</td><td>${esc(r.agreedDeliveryDate ?? '—')}${r.overdue ? ' (متأخر)' : ''}</td><td>${esc(r.expectedReadyDate ?? '—')}</td></tr>`)).join('');
    return `<h3>طلبية ${esc(g.orderNo)} — ${esc(g.customer)} <small>(${esc(g.date)})</small></h3><table><tr>${head}</tr>${trs}</table>`;
  }).join('');
  const foot = kind === 'confirmation'
    ? '<p class="f">نؤكد استلام طلبيتكم بالمواصفات والكميات أعلاه. تقديرات المواعيد قابلة للتغيّر بحسب الجاهزية وسنُعلمكم بأي تعديل.</p>'
    : '<p class="f">المسلّم محسوب من الفواتير المؤكدة. المراحل المعروضة متابعة يدوية وليست أمر تشغيل.</p>';
  return `<html dir="rtl"><head><meta charset="utf-8"><title>${ORDER_DOC_LABELS[kind]}</title><style>body{font-family:Tahoma,sans-serif;font-size:12px;margin:18px}h2{margin:0 0 4px}h3{margin:14px 0 4px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #999;padding:4px 6px;text-align:right}th{background:#eee}.f{margin-top:12px;color:#444}@media print{@page{size:A4 landscape}}</style></head><body><h2>${ORDER_DOC_LABELS[kind]}</h2><div>التاريخ: ${new Date().toLocaleDateString('ar')}</div>${body}${foot}</body></html>`;
}
