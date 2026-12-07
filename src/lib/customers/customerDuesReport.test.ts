import assert from 'node:assert/strict';
import {
  buildCustomerDuesRows,
  distinctCustomerCount,
  failedDuesRow,
  isNonZeroDuesRow,
  summarizeDuesByCurrency,
  type DuesStatementRow,
} from './customerDuesReport';
import { renderCustomerDuesReportHtml, type CustomerDuesReportLabels } from '../printing/renderCustomerDuesReport';

const row = (o: Partial<DuesStatementRow> & Pick<DuesStatementRow, 'type' | 'currency'>): DuesStatementRow => ({
  date: '2026-01-01', debit: 0, credit: 0, ...o,
});

// عميل بعملتين: سطر لكل عملة بقيمها الأصلية (لا قيم الدولار المحوّلة)
const multi = buildCustomerDuesRows({ code: 'C1', name: 'عميل أ' }, [
  row({ type: 'SALES_INVOICE', currency: 'EGP', debit: 20, debitOriginal: 1000, date: '2026-01-02' }),
  row({ type: 'RECEIPT_VOUCHER', currency: 'EGP', credit: 10, creditOriginal: 500, date: '2026-02-01' }),
  row({ type: 'CHECK_COLLECTION', currency: 'EGP', credit: 4, creditOriginal: 200, date: '2026-03-01' }),
  row({ type: 'SALES_INVOICE', currency: 'USD', debit: 300, debitOriginal: 300, date: '2026-01-05' }),
]);
assert.equal(multi.length, 2);
const egp = multi.find((r) => r.currency === 'EGP')!;
assert.equal(egp.debit, 1000);
assert.equal(egp.credit, 700);
assert.equal(egp.balance, 300);
assert.equal(egp.lastPaymentDate, '2026-03-01', 'آخر دفعة تشمل تحصيل الشيك وتؤخذ الأحدث');
assert.equal(egp.lastPaymentAmount, 200);
const usd = multi.find((r) => r.currency === 'USD')!;
assert.equal(usd.balance, 300);
assert.equal(usd.lastPaymentDate, null);

// دفعة بعملة لا تظهر على سطر عملة أخرى
assert.equal(usd.lastPaymentAmount, 0);

// سند قبض مستورد من كشف قديم (قيد دائن) يُحتسب آخر دفعة؛ قيد آخر مستورد (مرتجع) لا
const imp = buildCustomerDuesRows({ code: 'C9', name: 'مستورد' }, [
  row({ type: 'SALES_INVOICE', currency: 'EGP', debit: 1000, date: '2026-01-01' }),
  row({ type: 'CUSTOMER_JOURNAL', currency: 'EGP', credit: 300, date: '2026-02-10', description: 'سند قبض R1 — مستورد من بركات.xlsx' }),
  row({ type: 'CUSTOMER_JOURNAL', currency: 'EGP', credit: 50, date: '2026-03-10', description: 'مرتجع بيع M1 — مستورد من بركات.xlsx' }),
  row({ type: 'CUSTOMER_JOURNAL', currency: 'EGP', credit: 70, date: '2026-04-10', description: 'سند قبض يدوي بلا مصدر' }),
]);
assert.equal(imp[0].lastPaymentDate, '2026-02-10');
assert.equal(imp[0].lastPaymentAmount, 300);

// قيد/حسم لا يُحتسب «آخر دفعة»
const disc = buildCustomerDuesRows({ code: 'C2', name: 'ب' }, [
  row({ type: 'SALES_INVOICE', currency: 'EGP', debit: 100 }),
  row({ type: 'CUSTOMER_DISCOUNT', currency: 'EGP', credit: 30 }),
  row({ type: 'CUSTOMER_JOURNAL', currency: 'EGP', credit: 20 }),
]);
assert.equal(disc[0].credit, 50);
assert.equal(disc[0].lastPaymentDate, null);

// عميل بلا حركات: سطر واحد لا يسقط
const none = buildCustomerDuesRows({ code: 'C3', name: 'ج' }, []);
assert.equal(none.length, 1);
assert.equal(none[0].currency, '—');
assert.equal(isNonZeroDuesRow(none[0]), false);
// فشل الجلب يبقى ظاهراً حتى بوضع «غير الصفري»
assert.equal(isNonZeroDuesRow(failedDuesRow({ code: 'C4', name: 'د' })), true);

// الملخص: مدينة/دائنة/صافي لكل عملة
const rows = [
  ...multi,
  ...buildCustomerDuesRows({ code: 'C5', name: 'هـ' }, [
    row({ type: 'RECEIPT_VOUCHER', currency: 'EGP', credit: 1, creditOriginal: 150, date: '2026-04-01' }),
  ]),
  ...disc,
];
const sums = summarizeDuesByCurrency(rows);
const sEgp = sums.find((s) => s.currency === 'EGP')!;
assert.equal(sEgp.debitBalances, 300 + 50);
assert.equal(sEgp.creditBalances, 150);
assert.equal(sEgp.net, 350 - 150);
assert.equal(sEgp.customerCount, 3);
assert.equal(distinctCustomerCount(rows), 3);

const labels: CustomerDuesReportLabels = {
  title: 'كشف ذمم العملاء', customerCount: 'عدد العملاء:', lineCount: 'عدد الأسطر:', reportDate: 'التاريخ:',
  colCode: 'الكود', colName: 'اسم العميل', colCurrency: 'العملة', colDebit: 'مدين', colCredit: 'دائن', colBalance: 'الرصيد',
  colLastPayment: 'آخر دفعة', colLastPaymentDate: 'تاريخ آخر دفعة', colNote: 'ملاحظة',
  sumCurrency: 'العملة', sumCustomerCount: 'عدد العملاء', sumDebitBalances: 'الأرصدة المدينة', sumCreditBalances: 'الأرصدة الدائنة', sumNet: 'الصافي',
  debitSide: 'مدين', creditSide: 'دائن', noData: 'لا بيانات', noTotals: 'لا مجاميع', fetchFailed: 'تعذّر', page: 'صفحة', of: 'من',
};
const html = renderCustomerDuesReportHtml({
  rows, reportDate: '06-12-2026', lang: 'ar', labels,
  brand: { name: 'CLOTEX', logoSrc: 'data:image/png;base64,AA==' },
  noteSanitizer: (n) => String(n ?? ''),
});
const tbodies = html.split('<tbody>').slice(2).map((x) => x.split('</tbody>')[0]);
const bodyTrs = tbodies.reduce((n, t) => n + (t.match(/<tr>/g)?.length ?? 0), 0);
assert.equal(bodyTrs, rows.length, 'كل الأسطر تُطبع مرة واحدة فقط');
assert.ok(html.includes('data-clotex-doc="party-dues-a4"'));
assert.ok(html.includes('thead { display: table-header-group; }'), 'عناوين الأعمدة تتكرر بكل صفحة');
assert.ok(html.includes('page-break-inside: avoid'));
// عملة كل صف ظاهرة
assert.ok(html.includes('<td class="cur">EGP</td>') && html.includes('<td class="cur">USD</td>'));
// بلا عمود «مجموع» المكرر
assert.ok(!html.includes('مجموع'));

// تخطيط الأقسام: قسم المدين أولاً ثم فاصل «دائن» مظلّل ثم قسم الدائن؛ كل عميل بقسم واحد حسب صافي رصيده
const secs = html.split('<table class="sec ').slice(1);
const secDebit = secs.find((x) => x.startsWith('sec-debit'))!;
const secCredit = secs.find((x) => x.startsWith('sec-credit'))!;
assert.ok(html.indexOf('sec-debit') < html.indexOf('sec-credit'), 'المدين أعلى الدائن');
assert.ok(secDebit.includes('<tr class="band"><th colspan="9">مدين</th></tr>') && secCredit.includes('<tr class="band"><th colspan="9">دائن</th></tr>'));
assert.ok(secDebit.indexOf('class="band"') < secDebit.indexOf('<tbody>') && secCredit.indexOf('class="band"') < secCredit.indexOf('<tbody>'), 'الفاصل ورؤوس الأعمدة داخل thead فتتكرر');
const nameCur = (sec: string) => [...sec.split('<tbody>')[1].matchAll(/<td class="name">([^<]*)<\/td>\s*<td class="cur">([A-Z]+)/g)].map((m) => `${m[1]}|${m[2]}`);
const expDebit = rows.filter((r) => !r.failed && r.balance > -0.005).map((r) => `${r.name}|${r.currency}`).sort();
const expCredit = rows.filter((r) => !r.failed && r.balance <= -0.005).map((r) => `${r.name}|${r.currency}`).sort();
assert.deepEqual(nameCur(secDebit).sort(), expDebit, 'قسم المدين = الأرصدة المدينة فقط');
assert.deepEqual(nameCur(secCredit).sort(), expCredit, 'قسم الدائن = الأرصدة الدائنة فقط');
assert.ok(!html.includes('class="bh"') && !html.includes('class="bl"'), 'لا خلية رصيد مكدّسة');
assert.ok(!html.includes('class="legend"') && !html.includes('شرح'));
assert.ok(!html.includes('class="brand"') && !html.includes('>CLOTEX<'), 'اللوغو فقط بلا نص');
assert.ok(html.includes('<img class="logo"'));
for (const sec of [secDebit, secCredit]) {
  const names = [...sec.split('<tbody>')[1].matchAll(/<td class="name">([^<]*)<\/td>\s*<td class="cur">EGP/g)].map((m) => m[1]);
  const balOf = (n: string) => Math.abs(rows.find((r) => r.name === n && r.currency === 'EGP')!.balance);
  for (let i = 1; i < names.length; i += 1) assert.ok(balOf(names[i - 1]) >= balOf(names[i]), 'ترتيب تنازلي بالرصيد داخل القسم');
}

console.log('customerDuesReport tests passed');
