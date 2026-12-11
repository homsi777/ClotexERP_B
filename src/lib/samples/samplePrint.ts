import QRCode from 'qrcode';
import { fmtDate } from '../dateFormat';
import { lazyLabels, tx } from '../orders/orderI18n';
import { PURPOSE_LABELS, SOURCE_LABELS, STATUS_LABELS, type SampleDetail } from '../api/samplesApi';

export type SampleDoc = 'sticker' | 'card' | 'tech' | 'trial' | 'quote';
const SAMPLE_DOC_LABELS_AR: Record<SampleDoc, string> = {
  sticker: 'ستيكر تعريفي (بلا بيانات مالية أو فنية)', card: 'بطاقة العينة (للعميل — بلا أسعار)', tech: 'تقرير التحليل الفني (داخلي)', trial: 'طلب تنفيذ عينة (داخلي)', quote: 'عرض سعر العينة (للعميل — السعر فقط بلا تكلفة)',
};
export const SAMPLE_DOC_LABELS: Record<SampleDoc, string> = lazyLabels(SAMPLE_DOC_LABELS_AR);
const SPEC_LABELS_AR: Record<string, string> = {
  fabric_type: 'نوع الخامة', composition: 'التركيبة', warp_yarn: 'خيوط السدى', weft_yarn: 'خيوط اللحمة', yarn_counts: 'نمر الخيوط', weave: 'الحياكة', density: 'الكثافة',
  width_raw: 'العرض الخام', width_final: 'العرض النهائي', gsm: 'GSM', finishing: 'التجهيز', pattern: 'الخطوط/الكارو', tech_notes: 'ملاحظات فنية',
};
const SPEC_LABELS: Record<string, string> = lazyLabels(SPEC_LABELS_AR);
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"]/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m] as string));

/** مستندات العينة. لا تتضمن التكلفة ولا سعر البيع في أي قالب، والمستندات الموجهة للعميل لا تتضمن المواصفات الفنية السرية. */
export async function printSampleDocument(d: SampleDetail, kind: SampleDoc): Promise<void> {
  const s = d.sample; const v = d.versions[d.versions.length - 1];
  const qr = await QRCode.toDataURL(s.barcode, { margin: 0, width: 160 });
  const colors = v.colors.map((c) => `<tr><td>${esc(c.name)}</td><td>${esc(c.code)}</td><td>${esc(c.qty)}</td></tr>`).join('');
  const spec = Object.entries(SPEC_LABELS).filter(([k]) => v.spec[k] != null && v.spec[k] !== '').map(([k, l]) => `<tr><td>${l}</td><td>${esc(v.spec[k])}</td></tr>`).join('');
  const head = `<div class="h"><div><b>${esc(s.sample_no)}</b> — ${tx('إصدار')} V${v.version_no}<br/>${esc(s.party_name)}</div><img src="${qr}" width="70" height="70"/></div>`;
  let page = '';
  if (kind === 'sticker') {
    page = `<div class="st"><img src="${qr}" width="90" height="90"/><div><b>${esc(s.sample_no)}</b><div>${esc(s.barcode)}</div><div>${esc(s.material_name)}</div><div>${fmtDate(new Date(s.created_at))}</div></div></div>`;
  } else if (kind === 'card') {
    page = `${head}<h3>${tx('بطاقة عينة')}</h3><table><tr><td>${tx('الخامة')}</td><td>${esc(s.material_name)}</td></tr><tr><td>${tx('التاريخ')}</td><td>${fmtDate(new Date(s.created_at))}</td></tr><tr><td>${tx('الحالة')}</td><td>${esc(STATUS_LABELS[s.status])}</td></tr></table>${colors ? `<h4>${tx('الألوان')}</h4><table><tr><th>${tx('اللون')}</th><th>${tx('الكود')}</th><th>${tx('الكمية')}</th></tr>${colors}</table>` : ''}`;
  } else if (kind === 'tech') {
    page = `${head}<h3>${tx('تقرير التحليل الفني')}</h3><table><tr><td>${tx('المصدر')}</td><td>${esc(SOURCE_LABELS[s.source_kind])}</td></tr><tr><td>${tx('الأغراض')}</td><td>${esc(s.purposes.map((p: string) => PURPOSE_LABELS[p]).join('، '))}</td></tr><tr><td>${tx('الوصف')}</td><td>${esc(s.description)}</td></tr></table><h4>${tx('المواصفات')}</h4><table>${spec || `<tr><td>${tx('لا مواصفات')}</td></tr>`}</table>${v.qa_result ? `<p>${tx('نتيجة الفحص')}: ${esc(v.qa_result)} ${esc(v.qa_notes)}</p>` : ''}`;
  } else if (kind === 'quote') {
    if (v.price_amount == null || v.price_amount === '') { window.alert(tx('لا يوجد سعر مسجّل لهذا الإصدار أو لا تملك صلاحية التسعير')); return; }
    const valid = fmtDate(new Date(Date.now() + 14 * 86400000));
    page = `${head}<h3>${tx('عرض سعر عينة')}</h3><table><tr><td>${tx('الخامة')}</td><td>${esc(s.material_name)}</td></tr><tr><td>${tx('السعر')}</td><td><b>${esc(v.price_amount)} ${esc(v.price_currency ?? '')}</b></td></tr><tr><td>${tx('التاريخ')}</td><td>${fmtDate(new Date())}</td></tr><tr><td>${tx('صالح حتى')}</td><td>${valid}</td></tr></table>${colors ? `<h4>${tx('الألوان والكميات')}</h4><table><tr><th>${tx('اللون')}</th><th>${tx('الكود')}</th><th>${tx('الكمية')}</th></tr>${colors}</table>` : ''}<p>${tx('السعر لا يشمل الضرائب والشحن ما لم يُذكر خلاف ذلك.')}</p>`;
  } else {
    page = `${head}<h3>${tx('طلب تنفيذ عينة')}</h3><table><tr><td>${tx('الخامة')}</td><td>${esc(s.material_name)}</td></tr><tr><td>${tx('الإنجاز المتوقع')}</td><td>${esc(fmtDate(s.expected_date))}</td></tr><tr><td>${tx('سبب هذا الإصدار')}</td><td>${esc(v.reason)}</td></tr></table><h4>${tx('المواصفات المطلوبة')}</h4><table>${spec || '<tr><td>—</td></tr>'}</table>${colors ? `<h4>${tx('الألوان والكميات')}</h4><table><tr><th>${tx('اللون')}</th><th>${tx('الكود')}</th><th>${tx('الكمية')}</th></tr>${colors}</table>` : ''}`;
  }
  const w = window.open('', '_blank'); if (!w) return;
  w.document.write(`<html dir="rtl"><head><title>${esc(s.sample_no)}</title><style>${kind === 'sticker' ? '@page{size:80mm 50mm;margin:2mm}' : '@page{size:A4;margin:12mm}'}body{font-family:Tahoma,sans-serif;font-size:12px}table{border-collapse:collapse;width:100%;margin:6px 0}td,th{border:1px solid #999;padding:4px;text-align:right}.h{display:flex;justify-content:space-between;align-items:center}.st{display:flex;gap:8px;align-items:center;font-size:11px}</style></head><body>${page}</body></html>`);
  w.document.close(); w.focus(); setTimeout(() => w.print(), 150);
}

/** نص مشاركة للعميل (واتساب/بريد): بيانات العينة والسعر إن وُجد وسُمح به؛ لا تكلفة ولا هامش أبداً. */
export function sampleShareText(d: SampleDetail): string {
  const s = d.sample; const v = d.versions.find((x) => x.id === s.approved_version_id) ?? d.versions[d.versions.length - 1];
  const lines = [`${tx('عينة')} ${s.sample_no}`, `${tx('الخامة')}: ${s.material_name || '—'}`];
  const colors = (v.colors ?? []).map((c) => [c.name, c.code].filter(Boolean).join(' ')).filter(Boolean);
  if (colors.length) lines.push(`${tx('الألوان')}: ${colors.join('، ')}`);
  if (d.canSeePrice && v.price_amount) lines.push(`${tx('السعر')}: ${v.price_amount} ${v.price_currency ?? ''}`.trim());
  return lines.join('\n');
}
export const whatsappShareUrl = (text: string) => `https://wa.me/?text=${encodeURIComponent(text)}`;
export const emailShareUrl = (subject: string, text: string) => `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`;
