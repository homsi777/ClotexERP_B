/** أعمدة طباعة/تصدير سجل العملاء + حفظ آخر إعدادات لكل مستخدم + تنسيق رقم واتساب الدولي. */

export type RegisterColumnId =
  | 'name' | 'code' | 'phone' | 'address' | 'categories' | 'rep' | 'notes'
  | 'previousBalance' | 'ordersValue' | 'payments' | 'remaining';

export interface RegisterColumnDef { id: RegisterColumnId; label: string; finance?: boolean; widthPct: number }

export const REGISTER_COLUMNS: RegisterColumnDef[] = [
  { id: 'name', label: 'الاسم', widthPct: 17 },
  { id: 'code', label: 'الكود', widthPct: 8 },
  { id: 'phone', label: 'الهاتف', widthPct: 11 },
  { id: 'address', label: 'العنوان', widthPct: 18 },
  { id: 'categories', label: 'التصنيف', widthPct: 10 },
  { id: 'rep', label: 'المندوب', widthPct: 10 },
  { id: 'notes', label: 'ملاحظات', widthPct: 14 },
  { id: 'previousBalance', label: 'الرصيد السابق', finance: true, widthPct: 11 },
  { id: 'ordersValue', label: 'قيمة الطلبات', finance: true, widthPct: 11 },
  { id: 'payments', label: 'المدفوعات', finance: true, widthPct: 11 },
  { id: 'remaining', label: 'الرصيد المتبقي', finance: true, widthPct: 11 },
];

export interface RegisterPrintSettings {
  columns: RegisterColumnId[];
  orientation: 'portrait' | 'landscape';
}

/** الأرصدة مخفية افتراضياً. */
export const DEFAULT_REGISTER_PRINT_SETTINGS: RegisterPrintSettings = {
  columns: ['name', 'code', 'phone', 'address', 'categories', 'rep'],
  orientation: 'portrait',
};

const keyFor = (userId: string | null | undefined) => `clotex.customersRegisterPrint.v1.${userId || 'anon'}`;

export function loadRegisterPrintSettings(userId: string | null | undefined, canSeeFinance: boolean): RegisterPrintSettings {
  try {
    const raw = localStorage.getItem(keyFor(userId));
    if (raw) {
      const j = JSON.parse(raw) as Partial<RegisterPrintSettings>;
      const valid = new Set(REGISTER_COLUMNS.map((c) => c.id));
      const cols = (Array.isArray(j.columns) ? j.columns : []).filter((c): c is RegisterColumnId => valid.has(c as RegisterColumnId));
      return sanitizeRegisterSettings({ columns: cols.length ? cols : DEFAULT_REGISTER_PRINT_SETTINGS.columns, orientation: j.orientation === 'landscape' ? 'landscape' : 'portrait' }, canSeeFinance);
    }
  } catch { /* ignore */ }
  return { ...DEFAULT_REGISTER_PRINT_SETTINGS, columns: [...DEFAULT_REGISTER_PRINT_SETTINGS.columns] };
}

export function saveRegisterPrintSettings(userId: string | null | undefined, s: RegisterPrintSettings): void {
  try { localStorage.setItem(keyFor(userId), JSON.stringify(s)); } catch { /* ignore */ }
}

/** غير المخوَّل مالياً لا يمكنه تضمين أعمدة الأرصدة أبداً (حتى لو حُفظت سابقاً). */
export function sanitizeRegisterSettings(s: RegisterPrintSettings, canSeeFinance: boolean): RegisterPrintSettings {
  const fin = new Set(REGISTER_COLUMNS.filter((c) => c.finance).map((c) => c.id));
  return { ...s, columns: canSeeFinance ? s.columns : s.columns.filter((c) => !fin.has(c)) };
}

export function registerNeedsFinance(s: RegisterPrintSettings): boolean {
  const fin = new Set(REGISTER_COLUMNS.filter((c) => c.finance).map((c) => c.id));
  return s.columns.some((c) => fin.has(c));
}

// ───── واتساب ─────

/** رمز الدولة الافتراضي المحفوظ (لأرقام محلية تبدأ بصفر ولا يمكن استنتاج دولتها). */
const CC_KEY = 'clotex.customersWhatsappDefaultCc.v1';
export function loadDefaultCountryCode(): string {
  try { return (localStorage.getItem(CC_KEY) || '').replace(/\D/g, ''); } catch { return ''; }
}
export function saveDefaultCountryCode(cc: string): void {
  try { localStorage.setItem(CC_KEY, cc.replace(/\D/g, '')); } catch { /* ignore */ }
}

/**
 * يحوّل الرقم المخزَّن إلى الصيغة الدولية (أرقام فقط بلا + أو 00) لرابط wa.me، أو null إن تعذّر الجزم.
 * +XX… و 00XX… ← كما هي. الأرقام المحلية بصفر بادئ: تُستنتج الدولة من النمط المعروف (مصر 01x، تركيا 05x، سوريا 09x)
 * وإلا من رمز الدولة الافتراضي المحفوظ. لا يُرسل شيء تلقائياً — يفتح محادثة فقط.
 */
export function toWhatsAppNumber(phone: string | null | undefined, defaultCc = ''): string | null {
  const raw = String(phone ?? '').trim();
  if (!raw) return null;
  const digitsOnly = raw.replace(/[^\d+]/g, '');
  let d = digitsOnly.replace(/\+/g, '');
  if (!d) return null;
  if (digitsOnly.startsWith('+')) return d.length >= 8 ? d : null;
  if (d.startsWith('00')) { d = d.slice(2); return d.length >= 8 ? d : null; }
  if (d.startsWith('0')) {
    const local = d.slice(1);
    if (/^1[0125]\d{8}$/.test(local)) return `20${local}`; // مصر: 010/011/012/015
    if (/^5\d{9}$/.test(local)) return `90${local}`; // تركيا: 05xx
    if (/^9\d{8}$/.test(local)) return `963${local}`; // سوريا: 09xx
    const cc = defaultCc.replace(/\D/g, '');
    return cc && local.length >= 6 ? `${cc}${local}` : null;
  }
  // بلا صفر بادئ ولا +: إن كان طويلاً (≥ 11 رقماً) فيُفترض أنه دولي أصلاً
  if (d.length >= 11) return d;
  const cc = defaultCc.replace(/\D/g, '');
  return cc && d.length >= 6 ? `${cc}${d}` : null;
}

export function whatsAppUrl(phone: string | null | undefined, defaultCc = ''): string | null {
  const n = toWhatsAppNumber(phone, defaultCc);
  return n ? `https://wa.me/${n}` : null;
}
