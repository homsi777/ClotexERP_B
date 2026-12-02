import assert from 'node:assert/strict';
import {
  DEFAULT_REGISTER_PRINT_SETTINGS, REGISTER_COLUMNS, registerNeedsFinance, sanitizeRegisterSettings, toWhatsAppNumber, whatsAppUrl,
} from './customerRegisterPrint';

// واتساب: الصيغة الدولية الصحيحة
assert.equal(toWhatsAppNumber('01012345678'), '201012345678', 'مصر 010');
assert.equal(toWhatsAppNumber('0112 345 6789'), '201123456789', 'مصر 011 بمسافات');
assert.equal(toWhatsAppNumber('0533 123 45 67'), '905331234567', 'تركيا');
assert.equal(toWhatsAppNumber('0933123456'), '963933123456', 'سوريا');
assert.equal(toWhatsAppNumber('+20 10 5556 6677'), '201055566677', '+ يبقى دولياً');
assert.equal(toWhatsAppNumber('00905321234567'), '905321234567', '00 يُحذف');
assert.equal(toWhatsAppNumber('966501234567'), '966501234567', 'دولي بلا + (≥11 رقماً)');
assert.equal(toWhatsAppNumber('0211234567'), null, 'محلي غير معروف بلا رمز افتراضي لا يُخمَّن');
assert.equal(toWhatsAppNumber('0211234567', '962'), '962211234567', 'محلي غير معروف مع رمز افتراضي محفوظ');
assert.equal(toWhatsAppNumber(''), null);
assert.equal(toWhatsAppNumber(null), null);
assert.equal(toWhatsAppNumber('abc'), null);
assert.equal(whatsAppUrl('01012345678'), 'https://wa.me/201012345678', 'رابط محادثة فقط — بلا نص يُرسَل تلقائياً');
assert.ok(!String(whatsAppUrl('01012345678')).includes('text='), 'لا رسالة مُعبّأة مسبقاً');

// أعمدة الطباعة: الأرصدة مخفية افتراضياً، ويُنزَع كل عمود مالي لغير المخوَّل حتى لو كان محفوظاً سابقاً
assert.equal(registerNeedsFinance(DEFAULT_REGISTER_PRINT_SETTINGS), false, 'الأرصدة مخفية افتراضياً');
const withFin = { columns: ['name', 'remaining', 'payments'] as typeof DEFAULT_REGISTER_PRINT_SETTINGS.columns, orientation: 'landscape' as const };
assert.deepEqual(sanitizeRegisterSettings(withFin, false).columns, ['name'], 'غير مخوَّل: تُنزَع الأعمدة المالية');
assert.deepEqual(sanitizeRegisterSettings(withFin, true).columns, ['name', 'remaining', 'payments']);
assert.equal(REGISTER_COLUMNS.filter((c) => c.finance).length, 4, 'أربعة أعمدة مالية: السابق/الطلبات/المدفوعات/المتبقي');

console.log('customerRegisterPrint tests passed');
