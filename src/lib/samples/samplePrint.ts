import QRCode from 'qrcode';
import { PURPOSE_LABELS, SOURCE_LABELS, STATUS_LABELS, type SampleDetail } from '../api/samplesApi';

export type SampleDoc = 'sticker' | 'card' | 'tech' | 'trial';
export const SAMPLE_DOC_LABELS: Record<SampleDoc, string> = {
  sticker: 'ستيكر تعريفي (بلا بيانات مالية أو فنية)', card: 'بطاقة العينة (للعميل — بلا أسعار)', tech: 'تقرير التحليل الفني (داخلي)', trial: 'طلب تنفيذ عينة (داخلي)',
};
const SPEC_LABELS: Record<string, string> = {
  fabric_type: 'نوع الخامة', composition: 'التركيبة', warp_yarn: 'خيوط السدى', weft_yarn: 'خيوط اللحمة', yarn_counts: 'نمر الخيوط', weave: 'الحياكة', density: 'الكثافة',
  width_raw: 'العرض الخام', width_final: 'العرض النهائي', gsm: 'GSM', finishing: 'التجهيز', pattern: 'الخطوط/الكارو', tech_notes: 'ملاحظات فنية',
};
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"]/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m] as string));

/** مستندات العينة. لا تتضمن التكلفة ولا سعر البيع في أي قالب، والمستندات الموجهة للعميل لا تتضمن المواصفات الفنية السرية. */
export async function printSampleDocument(d: SampleDetail, kind: SampleDoc): Promise<void> {
  const s = d.sample; const v = d.versions[d.versions.length - 1];
  const qr = await QRCode.toDataURL(s.barcode, { margin: 0, width: 160 });
  const colors = v.colors.map((c) => `<tr><td>${esc(c.name)}</td><td>${esc(c.code)}</td><td>${esc(c.qty)}</td></tr>`).join('');
  const spec = Object.entries(SPEC_LABELS).filter(([k]) => v.spec[k] != null && v.spec[k] !== '').map(([k, l]) => `<tr><td>${l}</td><td>${esc(v.spec[k])}</td></tr>`).join('');
  const head = `<div class="h"><div><b>${esc(s.sample_no)}</b> — إصدار V${v.version_no}<br/>${esc(s.party_name)}</div><img src="${qr}" width="70" height="70"/></div>`;
  let page = '';
  if (kind === 'sticker') {
    page = `<div class="st"><img src="${qr}" width="90" height="90"/><div><b>${esc(s.sample_no)}</b><div>${esc(s.barcode)}</div><div>${esc(s.material_name)}</div><div>${new Date(s.created_at).toLocaleDateString('ar')}</div></div></div>`;
  } else if (kind === 'card') {
    page = `${head}<h3>بطاقة عينة</h3><table><tr><td>الخامة</td><td>${esc(s.material_name)}</td></tr><tr><td>التاريخ</td><td>${new Date(s.created_at).toLocaleDateString('ar')}</td></tr><tr><td>الحالة</td><td>${esc(STATUS_LABELS[s.status])}</td></tr></table>${colors ? `<h4>الألوان</h4><table><tr><th>اللون</th><th>الكود</th><th>الكمية</th></tr>${colors}</table>` : ''}`;
  } else if (kind === 'tech') {
    page = `${head}<h3>تقرير التحليل الفني</h3><table><tr><td>المصدر</td><td>${esc(SOURCE_LABELS[s.source_kind])}</td></tr><tr><td>الأغراض</td><td>${esc(s.purposes.map((p: string) => PURPOSE_LABELS[p]).join('، '))}</td></tr><tr><td>الوصف</td><td>${esc(s.description)}</td></tr></table><h4>المواصفات</h4><table>${spec || '<tr><td>لا مواصفات</td></tr>'}</table>${v.qa_result ? `<p>نتيجة الفحص: ${esc(v.qa_result)} ${esc(v.qa_notes)}</p>` : ''}`;
  } else {
    page = `${head}<h3>طلب تنفيذ عينة</h3><table><tr><td>الخامة</td><td>${esc(s.material_name)}</td></tr><tr><td>الإنجاز المتوقع</td><td>${esc(s.expected_date)}</td></tr><tr><td>سبب هذا الإصدار</td><td>${esc(v.reason)}</td></tr></table><h4>المواصفات المطلوبة</h4><table>${spec || '<tr><td>—</td></tr>'}</table>${colors ? `<h4>الألوان والكميات</h4><table><tr><th>اللون</th><th>الكود</th><th>الكمية</th></tr>${colors}</table>` : ''}`;
  }
  const w = window.open('', '_blank'); if (!w) return;
  w.document.write(`<html dir="rtl"><head><title>${esc(s.sample_no)}</title><style>${kind === 'sticker' ? '@page{size:80mm 50mm;margin:2mm}' : '@page{size:A4;margin:12mm}'}body{font-family:Tahoma,sans-serif;font-size:12px}table{border-collapse:collapse;width:100%;margin:6px 0}td,th{border:1px solid #999;padding:4px;text-align:right}.h{display:flex;justify-content:space-between;align-items:center}.st{display:flex;gap:8px;align-items:center;font-size:11px}</style></head><body>${page}</body></html>`);
  w.document.close(); w.focus(); setTimeout(() => w.print(), 150);
}
