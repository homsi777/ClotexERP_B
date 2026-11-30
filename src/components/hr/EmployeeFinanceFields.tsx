import React, { useEffect, useMemo, useState } from 'react';
import { listCashboxes } from '../../lib/api/cashboxesApi';

export type FinanceFormState = {
  nationalId: string;
  insuranceNo: string;
  nationality: string;
  payMode: 'CASH' | 'BANK' | 'SPLIT';
  bankCashboxId: string;
  bankAccountNo: string;
  splitBankAmount: string;
  wageMode: 'COMPREHENSIVE' | 'COMPONENTS';
  basicWage: string;
  transportAllowance: string;
  otherAllowances: string;
  regularityIncentive: string;
  qualityIncentive: string;
};

export const emptyFinance = (): FinanceFormState => ({
  nationalId: '', insuranceNo: '', nationality: '', payMode: 'CASH', bankCashboxId: '', bankAccountNo: '', splitBankAmount: '',
  wageMode: 'COMPREHENSIVE', basicWage: '', transportAllowance: '', otherAllowances: '', regularityIncentive: '', qualityIncentive: '',
});

const inputCls = 'w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500';
const n = (v: string) => (v.trim() === '' ? 0 : Number(v) || 0);
const r2 = (x: number) => Math.round(x * 100) / 100;

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-xs font-bold text-slate-600">{label}</label>
      <div className="mt-1">{children}</div>
    </div>
  );
}

/** عمر بالسنوات من تاريخ الميلاد (للعرض فقط؛ الخادم يحسبه أيضاً). */
export function ageFromBirth(birth: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}/.test(birth)) return null;
  const b = new Date(`${birth.slice(0, 10)}T00:00:00Z`);
  const now = new Date();
  let age = now.getUTCFullYear() - b.getUTCFullYear();
  if (now.getUTCMonth() < b.getUTCMonth() || (now.getUTCMonth() === b.getUTCMonth() && now.getUTCDate() < b.getUTCDate())) age--;
  return age >= 0 && age < 120 ? age : null;
}

/**
 * مكوّنات الهوية والقبض وبنية الأجر. الأجر الشامل إما يُدخَل كقيمة شاملة (والمكوّنات تُشتق منه بنسبة الأساسي)،
 * أو يُحسب من المكوّنات؛ الحوافز لا تُضاف فوق الشامل أبداً.
 */
export const EmployeeFinanceFields: React.FC<{
  value: FinanceFormState;
  onChange: (v: FinanceFormState) => void;
  baseSalary: string;
  onBaseSalary: (v: string) => void;
  baseSharePercent: string;
  birthDate: string;
  editing: boolean;
  currency: string;
}> = ({ value, onChange, baseSalary, onBaseSalary, baseSharePercent, birthDate, editing, currency }) => {
  const [banks, setBanks] = useState<Array<{ id: string; name: string }>>([]);
  useEffect(() => {
    void listCashboxes({ active: true })
      .then((r) => setBanks(r.data.filter((c) => c.account_kind === 'BANK').map((c) => ({ id: c.id, name: c.name }))))
      .catch(() => setBanks([]));
  }, []);
  const set = <K extends keyof FinanceFormState>(k: K, v: FinanceFormState[K]) => onChange({ ...value, [k]: v });

  const calc = useMemo(() => {
    if (value.wageMode === 'COMPONENTS') {
      const basic = n(value.basicWage), tr = n(value.transportAllowance), ot = n(value.otherAllowances), rg = n(value.regularityIncentive), q = n(value.qualityIncentive);
      return { comprehensive: r2(basic + tr + ot + rg + q), basic, transport: tr, other: ot, regularity: rg, quality: q };
    }
    const c = n(baseSalary), tr = n(value.transportAllowance), ot = n(value.otherAllowances);
    const rest = Math.max(0, r2(c - tr - ot));
    const pct = Number(baseSharePercent);
    if (!(pct > 0 && pct <= 100)) return { comprehensive: c, basic: rest, transport: tr, other: ot, regularity: 0, quality: 0 };
    const basic = r2(rest * (pct / 100));
    const inc = r2(rest - basic);
    const reg = r2(inc * 0.35);
    return { comprehensive: c, basic, transport: tr, other: ot, regularity: reg, quality: r2(inc - reg) };
  }, [value, baseSalary, baseSharePercent]);

  const age = ageFromBirth(birthDate);
  const lockWage = editing; // تغيير أجر موظف قائم يتم بسجل مؤرخ

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-slate-200 p-3">
        <h4 className="mb-2 text-sm font-black text-slate-800">الهوية والتأمين</h4>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <Field label="الرقم الوطني"><input value={value.nationalId} onChange={(e) => set('nationalId', e.target.value)} className={inputCls} dir="ltr" /></Field>
          <Field label="الرقم التأميني"><input value={value.insuranceNo} onChange={(e) => set('insuranceNo', e.target.value)} className={inputCls} dir="ltr" /></Field>
          <Field label="الجنسية"><input value={value.nationality} onChange={(e) => set('nationality', e.target.value)} className={inputCls} /></Field>
          <Field label="العمر (من تاريخ الميلاد)">
            <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm font-bold text-slate-700">{age == null ? '— أدخل تاريخ الميلاد' : `${age} سنة`}</div>
          </Field>
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 p-3">
        <h4 className="mb-2 text-sm font-black text-slate-800">طريقة القبض</h4>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <Field label="الطريقة">
            <select value={value.payMode} onChange={(e) => set('payMode', e.target.value as FinanceFormState['payMode'])} className={`${inputCls} bg-white`}>
              <option value="CASH">نقداً</option>
              <option value="BANK">تحويل بنكي</option>
              <option value="SPLIT">تقسيم بين النقد والتحويل</option>
            </select>
          </Field>
          {value.payMode !== 'CASH' && (
            <>
              <Field label="البنك (من الحسابات البنكية المعرّفة)">
                <select value={value.bankCashboxId} onChange={(e) => set('bankCashboxId', e.target.value)} className={`${inputCls} bg-white`}>
                  <option value="">— اختر البنك —</option>
                  {banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
                {!banks.length && <p className="mt-1 text-xs font-bold text-amber-700">لا توجد حسابات بنكية معرّفة؛ عرّفها من الخزينة (نوع الحساب: بنك).</p>}
              </Field>
              <Field label="رقم الحساب"><input value={value.bankAccountNo} onChange={(e) => set('bankAccountNo', e.target.value)} className={inputCls} dir="ltr" /></Field>
            </>
          )}
          {value.payMode === 'SPLIT' && (
            <Field label={`مبلغ التحويل البنكي الشهري (${currency}) — والباقي نقداً`}>
              <input type="number" min="0" value={value.splitBankAmount} onChange={(e) => set('splitBankAmount', e.target.value)} className={inputCls} dir="ltr" />
            </Field>
          )}
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 p-3">
        <h4 className="mb-1 text-sm font-black text-slate-800">بنية الأجر</h4>
        <p className="mb-2 text-xs text-slate-500">الأجر الشامل هو الأساس لأجر اليوم (÷ 30) والغياب والإضافي. الحوافز داخل الشامل ولا تُضاف فوقه.</p>
        <div className="mb-3 flex flex-wrap gap-4 text-sm font-bold">
          <label className="inline-flex items-center gap-2">
            <input type="radio" disabled={lockWage} checked={value.wageMode === 'COMPREHENSIVE'} onChange={() => set('wageMode', 'COMPREHENSIVE')} />
            أُدخل الأجر الشامل (تُشتق المكوّنات بنسبة الأساسي)
          </label>
          <label className="inline-flex items-center gap-2">
            <input type="radio" disabled={lockWage} checked={value.wageMode === 'COMPONENTS'} onChange={() => set('wageMode', 'COMPONENTS')} />
            أُدخل المكوّنات (يُحسب الشامل منها)
          </label>
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {value.wageMode === 'COMPREHENSIVE' ? (
            <Field label="الأجر الشامل">
              <input type="number" min="0" disabled={lockWage} value={baseSalary} onChange={(e) => onBaseSalary(e.target.value)} className={`${inputCls} disabled:bg-slate-100`} dir="ltr" />
            </Field>
          ) : (
            <>
              <Field label="الأجر الأساسي"><input type="number" min="0" disabled={lockWage} value={value.basicWage} onChange={(e) => set('basicWage', e.target.value)} className={`${inputCls} disabled:bg-slate-100`} dir="ltr" /></Field>
              <Field label="حافز الانتظام"><input type="number" min="0" disabled={lockWage} value={value.regularityIncentive} onChange={(e) => set('regularityIncentive', e.target.value)} className={`${inputCls} disabled:bg-slate-100`} dir="ltr" /></Field>
              <Field label="حافز الجودة"><input type="number" min="0" disabled={lockWage} value={value.qualityIncentive} onChange={(e) => set('qualityIncentive', e.target.value)} className={`${inputCls} disabled:bg-slate-100`} dir="ltr" /></Field>
            </>
          )}
          <Field label="بدل الانتقال"><input type="number" min="0" disabled={lockWage} value={value.transportAllowance} onChange={(e) => set('transportAllowance', e.target.value)} className={`${inputCls} disabled:bg-slate-100`} dir="ltr" /></Field>
          <Field label="البدلات الأخرى"><input type="number" min="0" disabled={lockWage} value={value.otherAllowances} onChange={(e) => set('otherAllowances', e.target.value)} className={`${inputCls} disabled:bg-slate-100`} dir="ltr" /></Field>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-3 text-xs md:grid-cols-6">
          <div><div className="text-slate-500">الأساسي</div><b>{calc.basic.toLocaleString()}</b></div>
          <div><div className="text-slate-500">بدل الانتقال</div><b>{calc.transport.toLocaleString()}</b></div>
          <div><div className="text-slate-500">بدلات أخرى</div><b>{calc.other.toLocaleString()}</b></div>
          <div><div className="text-slate-500">حافز الانتظام</div><b>{calc.regularity.toLocaleString()}</b></div>
          <div><div className="text-slate-500">حافز الجودة</div><b>{calc.quality.toLocaleString()}</b></div>
          <div><div className="text-slate-500">الأجر الشامل</div><b className="text-emerald-700">{calc.comprehensive.toLocaleString()} {currency}</b></div>
        </div>
        {lockWage && <p className="mt-2 text-xs font-bold text-indigo-700">لتغيير أجر موظف قائم استخدم «تسجيل تغيير أجر» (زيادة سنوية أو تعديل راتب بتاريخ سريان)؛ تبقى الفترات السابقة كما هي.</p>}
      </div>
    </div>
  );
};
