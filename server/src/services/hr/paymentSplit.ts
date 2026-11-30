/**
 * تقسيم صافي راتب بين النقد والتحويل البنكي (دالة صِرفة).
 *  - إن حُدِّد مبلغا السطر (نقد وبنك) صراحةً في مسير مسودة يُعتمدان بشرط أن يطابق مجموعهما الصافي.
 *  - وإلا بحسب إعداد الموظف: نقداً ← كله نقد، بنكياً ← كله تحويل، تقسيم ← مبلغ تحويل ثابت (بحد الصافي) والباقي نقداً.
 */
const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

export type PayMode = 'CASH' | 'BANK' | 'SPLIT';

export function splitPayment(
  net: number,
  explicit: { cash: number | null; bank: number | null },
  mode: PayMode,
  splitBankAmount: number | null,
): { cash: number; bank: number } {
  const n = round2(net);
  if (!(n > 0)) return { cash: 0, bank: 0 };
  if (explicit.cash != null && explicit.bank != null) {
    const cash = round2(explicit.cash);
    const bank = round2(explicit.bank);
    if (cash >= 0 && bank >= 0 && Math.abs(cash + bank - n) <= 0.01) return { cash, bank: round2(n - cash) };
  }
  if (mode === 'BANK') return { cash: 0, bank: n };
  if (mode === 'SPLIT') {
    const bank = Math.min(n, Math.max(0, round2(Number(splitBankAmount) || 0)));
    return { cash: round2(n - bank), bank };
  }
  return { cash: n, bank: 0 };
}
