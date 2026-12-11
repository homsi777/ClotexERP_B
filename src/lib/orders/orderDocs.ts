import { PRIORITY_LABELS, STAGE_LABELS, type TrackingRow } from '../api/orderTrackingApi';
import { fmtDate } from '../dateFormat';
import { isTr, lazyLabels, tx } from './orderI18n';

/** مستندات الطلبيات للعميل/الإدارة (بلا أي أسعار أو تكاليف). */
export type OrderDocKind = 'confirmation' | 'status';
const ORDER_DOC_LABELS_AR: Record<OrderDocKind, string> = { confirmation: 'تأكيد طلبية', status: 'تقرير حالة الطلبيات' };
export const ORDER_DOC_LABELS: Record<OrderDocKind, string> = lazyLabels(ORDER_DOC_LABELS_AR);

const n = (v: number) => (Math.round(v * 100) / 100).toLocaleString('en-US');
const u = (r: TrackingRow) => (r.unit === 'kg' ? tx('كغ') : tx('م'));
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"]/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m] as string));

export function groupByOrder(rows: TrackingRow[]): Array<{ orderNo: string; customer: string; date: string; rows: TrackingRow[] }> {
  const m = new Map<string, { orderNo: string; customer: string; date: string; rows: TrackingRow[] }>();
  for (const r of rows) {
    const g = m.get(r.orderId) ?? { orderNo: r.orderNo, customer: r.customerName, date: fmtDate(r.orderDate), rows: [] };
    g.rows.push(r); m.set(r.orderId, g);
  }
  return [...m.values()];
}

/** نص مختصر للمشاركة (واتساب/بريد/نسخ). */
export function orderStatusText(rows: TrackingRow[]): string {
  const lines: string[] = [];
  for (const g of groupByOrder(rows)) {
    lines.push(`📋 ${tx('طلبية')} ${g.orderNo} — ${g.customer} (${g.date})`);
    for (const r of g.rows) {
      const bits = [`${r.materialName}${r.designCode ? ` / ${r.designCode}` : ''}${r.colorName ? ` / ${r.colorName}` : ''}`, `${tx('المطلوب')} ${n(r.ordered)} ${u(r)}`, `${tx('المسلّم')} ${n(r.delivered)}`, `${tx('المتبقي')} ${n(r.remainingDelivery)}`];
      if (r.stage !== 'NONE') bits.push(`${tx('المرحلة')}: ${STAGE_LABELS[r.stage]}`);
      if (r.agreedDeliveryDate) bits.push(`${tx('التسليم')}: ${fmtDate(r.agreedDeliveryDate)}`);
      if (r.expectedReadyDate) bits.push(`${tx('الجاهزية المتوقعة')}: ${fmtDate(r.expectedReadyDate)}`);
      lines.push(`• ${bits.join(' — ')}`);
    }
    lines.push('');
  }
  return lines.join('\n').trim();
}

export const whatsappUrl = (text: string) => `https://wa.me/?text=${encodeURIComponent(text)}`;
export const mailtoUrl = (text: string) => `mailto:?subject=${encodeURIComponent(tx('حالة الطلبيات'))}&body=${encodeURIComponent(text)}`;

export function orderDocHtml(kind: OrderDocKind, rows: TrackingRow[]): string {
  const groups = groupByOrder(rows);
  const body = groups.map((g) => {
    const head = kind === 'confirmation'
      ? `<th>${tx('الخامة')}</th><th>${tx('الدسان')}</th><th>${tx('اللون')}</th><th>${tx('الكمية المطلوبة')}</th><th>${tx('موعد التسليم المتفق')}</th><th>${tx('ملاحظات')}</th>`
      : `<th>${tx('الخامة')}</th><th>${tx('اللون')}</th><th>${tx('المطلوب')}</th><th>${tx('المحجوز')}</th><th>${tx('المسلّم')}</th><th>${tx('المتبقي')}</th><th>${tx('المرحلة')}</th><th>${tx('الأولوية')}</th><th>${tx('التسليم')}</th><th>${tx('الجاهزية المتوقعة')}</th>`;
    const trs = g.rows.map((r) => (kind === 'confirmation'
      ? `<tr><td>${esc(r.materialName)}</td><td>${esc(r.designCode)}</td><td>${esc(r.colorName)}${r.colorCode ? ` (${esc(r.colorCode)})` : ''}</td><td>${n(r.ordered)} ${u(r)}</td><td>${esc(r.agreedDeliveryDate ? fmtDate(r.agreedDeliveryDate) : '—')}</td><td>${esc(r.note ?? '')}</td></tr>`
      : `<tr><td>${esc(r.materialName)}</td><td>${esc(r.colorName)}</td><td>${n(r.ordered)} ${u(r)}</td><td>${n(r.reserved)}</td><td>${n(r.delivered)}</td><td>${n(r.remainingDelivery)}</td><td>${esc(STAGE_LABELS[r.stage])}</td><td>${esc(PRIORITY_LABELS[r.priority])}</td><td>${esc(r.agreedDeliveryDate ? fmtDate(r.agreedDeliveryDate) : '—')}${r.overdue ? tx(' (متأخر)') : ''}</td><td>${esc(r.expectedReadyDate ?? '—')}</td></tr>`)).join('');
    return `<h3>${tx('طلبية')} ${esc(g.orderNo)} — ${esc(g.customer)} <small>(${esc(g.date)})</small></h3><table><tr>${head}</tr>${trs}</table>`;
  }).join('');
  const foot = kind === 'confirmation'
    ? `<p class="f">${tx('نؤكد استلام طلبيتكم بالمواصفات والكميات أعلاه. تقديرات المواعيد قابلة للتغيّر بحسب الجاهزية وسنُعلمكم بأي تعديل.')}</p>`
    : `<p class="f">${tx('المسلّم محسوب من الفواتير المؤكدة. المراحل المعروضة متابعة يدوية وليست أمر تشغيل.')}</p>`;
  return `<html dir="${isTr() ? 'ltr' : 'rtl'}"><head><meta charset="utf-8"><title>${ORDER_DOC_LABELS[kind]}</title><style>body{font-family:Tahoma,sans-serif;font-size:12px;margin:18px}h2{margin:0 0 4px}h3{margin:14px 0 4px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #999;padding:4px 6px;text-align:right}th{background:#eee}.f{margin-top:12px;color:#444}@media print{@page{size:A4 landscape}}</style></head><body><h2>${ORDER_DOC_LABELS[kind]}</h2><div>${tx('التاريخ')}: ${fmtDate(new Date())}</div>${body}${foot}</body></html>`;
}
