import assert from 'node:assert/strict';
import { ageOpenInvoices } from './partyBalancesService';

const open = { d0_30: 200, d31_60: 300, d61_90: 0, d90plus: 500 };

// الرصيد = مجموع الفواتير المفتوحة → لا مقبوضات غير مخصصة: بلا تغيير
assert.deepEqual(ageOpenInvoices(open, 1000), { ...open, unallocated: 0 });

// مدين زائد بلا فاتورة (رصيد افتتاحي) يبقى «غير مخصص» ولا يمسّ الأعمار
assert.deepEqual(ageOpenInvoices(open, 1020), { ...open, unallocated: 20 });

// سند قبض مستورد 600 غير مربوط بفاتورة (الرصيد 400): يُخصم من الأقدم فالأحدث
//   90+: 500→0، ثم 100 من 31–60 (300→200)، والأحدث كما هو، والرصيد = مجموع الأعمار
assert.deepEqual(ageOpenInvoices(open, 400), { d0_30: 200, d31_60: 200, d61_90: 0, d90plus: 0, unallocated: 0 });

// دائن أكبر من كل الفواتير (العميل دفع زيادة): الأعمار أصفار والفرق دائن غير مخصص
assert.deepEqual(ageOpenInvoices(open, -500), { d0_30: 0, d31_60: 0, d61_90: 0, d90plus: 0, unallocated: -500 });

// بلا فواتير مفتوحة
assert.deepEqual(ageOpenInvoices({ d0_30: 0, d31_60: 0, d61_90: 0, d90plus: 0 }, 250), { d0_30: 0, d31_60: 0, d61_90: 0, d90plus: 0, unallocated: 250 });

// فرق صغير تحت الحد لا يُحسب دائناً
assert.deepEqual(ageOpenInvoices(open, 999.997), { ...open, unallocated: 999.997 - 1000 });

console.log('partyAging tests passed');
