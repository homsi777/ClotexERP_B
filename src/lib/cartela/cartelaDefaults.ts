import type { CartelaLabelPayload } from '../api/cartelaApi';
import { getStoredToken } from '../api/client';

/**
 * آخر مواصفات وإعدادات طباعة مستخدمة في الكارتيلات — تُحفظ تلقائياً بعد كل حفظ ناجح، لكل مستخدم على حدة،
 * وتُستعاد عند إنشاء كارتيلة جديدة بلا الحاجة لزر «حفظ كافتراضي». لا تشمل اسم الخامة ولا كود الدسان ولا اللون
 * ولا الرقم التسلسلي ولا ارتباطات المخزون. تغييرها لا يمسّ الكارتيلات المحفوظة سابقاً.
 */
const KEY_PREFIX = 'clotex.cartela.lastDefaults.v1:';

type Saved = Pick<CartelaLabelPayload,
  'widthValue' | 'widthUnit' | 'widthToleranceEnabled' | 'widthTolerancePercent' | 'weightValue' | 'weightUnit' | 'weightToleranceEnabled' | 'weightTolerancePercent'
  | 'compositionLines' | 'careSymbols' | 'showLogo' | 'fontSizePt'>;

function userKey(): string {
  try {
    const token = getStoredToken() ?? '';
    const part = token.split('.')[1];
    if (part) { const json = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/'))) as { sub?: string }; if (json.sub) return KEY_PREFIX + json.sub; }
  } catch { /* بلا مستخدم معروف */ }
  return KEY_PREFIX + 'anonymous';
}

export function saveLastCartelaDefaults(p: CartelaLabelPayload): void {
  try {
    const s: Saved = {
      widthValue: p.widthValue, widthUnit: p.widthUnit, widthToleranceEnabled: p.widthToleranceEnabled, widthTolerancePercent: p.widthTolerancePercent,
      weightValue: p.weightValue, weightUnit: p.weightUnit, weightToleranceEnabled: p.weightToleranceEnabled, weightTolerancePercent: p.weightTolerancePercent,
      compositionLines: p.compositionLines, careSymbols: p.careSymbols, showLogo: p.showLogo, fontSizePt: p.fontSizePt,
    };
    localStorage.setItem(userKey(), JSON.stringify(s));
  } catch { /* التخزين غير متاح */ }
}

export function loadLastCartelaDefaults(): Partial<Saved> {
  try {
    const v = JSON.parse(localStorage.getItem(userKey()) ?? 'null') as Partial<Saved> | null;
    return v && typeof v === 'object' ? v : {};
  } catch { return {}; }
}
