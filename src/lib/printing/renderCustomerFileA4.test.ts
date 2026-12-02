import assert from 'node:assert/strict';
import { appendDeliveryPageToDocument, renderCustomerFileA4Html } from './renderCustomerFileA4';
import { renderCustomersRegisterA4Html } from './renderCustomersRegisterA4';
import { DEFAULT_REGISTER_PRINT_SETTINGS } from '../customers/customerRegisterPrint';

const noImg = (h: string) => h.replace(/data:image[^"')]*/g, '');
const base = {
  id: '1', code: 'C1', name: 'مريم للأزياء', phone: '01012345678', address: 'القاهرة - مدينة نصر', notes: 'اتصل قبل الوصول', email: 'm@x.com',
  isActive: true, salesRepName: 'أحمد', categories: [{ id: 'c', name: 'حريمي' }],
};
const fin = [{ currency: 'EGP', previousBalance: 1500, ordersValue: 750, payments: 300, remaining: 1950 }];
const meta = { branchName: 'فرع القاهرة', dateText: '2026-12-02' };

// بيانات التسليم: بلا أي معلومة مالية ولا تصنيفات حتى لو أُعطيت بيانات مالية للصف
const delivery = noImg(renderCustomerFileA4Html('delivery', { customer: { ...base, finance: fin }, ...meta }));
for (const s of ['مريم للأزياء', '01012345678', 'القاهرة - مدينة نصر', 'اتصل قبل الوصول']) assert.ok(delivery.includes(s), `التسليم يضم ${s}`);
assert.ok(!/1,950|الرصيد|EGP|المعلومات المالية|حريمي/.test(delivery), 'التسليم بلا مالية ولا تصنيف');

// الملف الكامل: يضم المالية فقط إن وُجدت ضمن بيانات الصف (أي إن كان المستخدم مخوّلاً)
const fullFin = noImg(renderCustomerFileA4Html('full', { customer: { ...base, finance: fin }, ...meta }));
assert.ok(fullFin.includes('المعلومات المالية') && fullFin.includes('1,950.00') && fullFin.includes('حريمي') && fullFin.includes('EGP'));
const fullNoFin = noImg(renderCustomerFileA4Html('full', { customer: base, ...meta }));
assert.ok(!/المعلومات المالية|1,950|EGP/.test(fullNoFin), 'بلا finance لا يظهر أي قسم مالي');
assert.ok(fullNoFin.includes('حريمي') && fullNoFin.includes('أحمد'));

// صفحة التسليم كصفحة إضافية خلف مستند قائم: تُدرج قبل </body> بفاصل صفحة وتُقصر أنماطها
const dispatch = '<!doctype html><html><head><style>body{color:red}</style></head><body><main>إرسالية 123</main></body></html>';
const merged = noImg(appendDeliveryPageToDocument(dispatch, { customer: base, ...meta }));
assert.ok(merged.indexOf('إرسالية 123') < merged.indexOf('بيانات التسليم'), 'الصفحة الإضافية بعد الإرسالية');
assert.ok(merged.includes('break-before:page') && merged.endsWith('</body></html>'));
assert.ok(merged.includes('.delivery-page .grid'), 'الأنماط مقصورة على صفحة التسليم');
assert.ok(!/(^|[};])\s*\.grid\s*\{/.test(merged.replace(/\.delivery-page \.grid/g, '')), 'لا أنماط عامة تسرّب للإرسالية');

// سجل العملاء: الأعمدة المختارة فقط، رأس يتكرر، ترقيم الصفحات، فلاتر وعدد
const data = { rows: [{ ...base, finance: fin }, { ...base, id: '2', name: 'نور', categories: [] }], total: 2, branchName: 'فرع القاهرة', generatedAt: '2026-12-02T10:00:00Z', financeTotals: [{ ...fin[0], customers: 1 }] };
const reg = noImg(renderCustomersRegisterA4Html(data, DEFAULT_REGISTER_PRINT_SETTINGS, { scopeLabel: 'نتيجة التصفية الحالية', filterLabels: ['بحث: نور'] }));
assert.ok(reg.includes('فرع القاهرة') && reg.includes('إجمالي العملاء') && reg.includes('بحث: نور') && reg.includes('نتيجة التصفية الحالية'));
assert.ok(reg.includes('thead { display: table-header-group') && reg.includes('counter(page)') && reg.includes('counter(pages)'));
assert.ok(!/الرصيد|1,950|EGP|إجمالي EGP/.test(reg), 'الأرصدة مخفية افتراضياً');
assert.ok(reg.includes('غير مصنف'), 'عميل بلا تصنيف');
const regFin = noImg(renderCustomersRegisterA4Html(data, { columns: ['name', 'previousBalance', 'remaining'], orientation: 'landscape' }, { scopeLabel: 'كل العملاء', filterLabels: [] }));
assert.ok(regFin.includes('A4 landscape') && regFin.includes('الرصيد السابق') && regFin.includes('الرصيد المتبقي') && regFin.includes('1,500.00') && regFin.includes('1,950.00') && regFin.includes('إجمالي EGP'));
assert.ok(!regFin.includes('الهاتف'), 'عمود غير مختار لا يظهر');

console.log('renderCustomerFileA4 tests passed');
