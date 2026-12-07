import { buildAutoInternalCode } from './importItemCodes.js';
import {
  looksLikeUniqueDesignSku,
  reconcileImportMaterialAndColorCodes,
} from './importMaterialCodeResolver.js';
import { cleanString } from './importColumnDetector.js';

export type StockImportLayout =
  | 'aleppo_incoming_minimal'
  | 'aleppo_movement'
  | 'aleppo_balance'
  | 'supplier_invoice'
  | 'flat_item_color_qty'
  | 'unknown';

export { looksLikeUniqueDesignSku };

export interface ResolvedStockItemCodes {
  /** Safe DB lookup by internal/supplier code — empty for shared weave-type labels. */
  matchByCode: string;
  internalCode: string;
  supplierCode: string | null;
  designLabel: string | null;
}

/**
 * «رمز الصنف» in Aleppo workbooks is either:
 * - a real material code (5114, nw-48142) → inventory identity is THIS code
 *   (same name «asya» may appear with 5114, 5011, 5111 — each is a separate item)
 * - a shared weave label (Jakar, Düz) → identity is «اسم الصنف», not this column
 */
export function resolveStockImportItemCodes(
  materialName: string,
  rawItemCode: string,
  importLayout: StockImportLayout | string = 'unknown',
): ResolvedStockItemCodes {
  const name = materialName.trim();

  // شيتات بأعمدة صريحة (كود الخامة/الخامة/اللون كل بعموده الخاص، مثبَتة
  // بملف حقيقي) — كود الخامة يبقى كما هو بلا أي تخمين "هل هو كود لون
  // مموَّه بالخطأ" (الفرضية المصمَّمة لملفات حلب الفوضوية، غير مناسبة هنا).
  if (importLayout === 'flat_item_color_qty') {
    const code = cleanString(rawItemCode);
    if (!code) {
      return {
        matchByCode: '',
        internalCode: buildAutoInternalCode(name),
        supplierCode: null,
        designLabel: null,
      };
    }
    return { matchByCode: code, internalCode: code, supplierCode: code, designLabel: code };
  }

  // قرار المالك (2026-12-07): كل كود وارد في المصدر كود تجاري معتمد — كلمة أو أرقام أو حروف (PLAIN، Düz، سادة، 601…)
  // يُحفظ كما ورد ولا يُحذف ولا يُنقل إلى حقل آخر. الكود الفارغ يبقى فارغاً (معرّف تقني داخلي فقط، بلا كود تجاري).
  const code = cleanString(rawItemCode);
  if (!code) {
    return {
      matchByCode: '',
      internalCode: buildAutoInternalCode(name),
      supplierCode: null,
      designLabel: null,
    };
  }
  if (looksLikeUniqueDesignSku(code)) {
    return { matchByCode: code, internalCode: code, supplierCode: code, designLabel: code };
  }
  // كود غير فريد (Düz/PLAIN/سادة/رقم قصير…): قد يتشاركه أكثر من خامة ⇒ لا يُستعمل للمطابقة ولا يدمج خامات مختلفة؛
  // المعرّف الداخلي تقني فريد بالاسم، والكود يُحفظ كما ورد ككود تجاري (supplier_code) ولا يُنقل إلى حقل «النمط».
  return { matchByCode: '', internalCode: buildAutoInternalCode(name), supplierCode: code, designLabel: null };
}

export function fabricItemMatchesMaterialCode(
  item: { internal_code: string; supplier_code: string | null },
  materialCode: string,
): boolean {
  const target = materialCode.trim().toLowerCase();
  if (!target) return true;
  const internal = String(item.internal_code ?? '').trim().toLowerCase();
  const supplier = String(item.supplier_code ?? '').trim().toLowerCase();
  return internal === target || supplier === target;
}
