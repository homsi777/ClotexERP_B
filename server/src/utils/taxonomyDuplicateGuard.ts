import { normCode, normText } from '../services/fabricImportAuditCore.js';

type Db = { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> };

export const DUPLICATE_HINT = 'يوجد تعريف مطابق مسبقاً (نفس الاسم والكود) — لا تنشئ نسخة ثانية؛ استخدم «دمج» من شاشة إدارة التصنيفات';

/** خامة أخرى بنفس الاسم + الكود التجاري (بعد توحيد النص). الكود الفارغ لا يُعدّ تطابقاً. */
export async function findItemDuplicate(db: Db, companyId: string, excludeId: string | null, name: string, supplierCode: string, stage?: string | null) {
  if (!normCode(supplierCode)) return null;
  const r = await db.query(`SELECT id, name, supplier_code, fabric_stage FROM fabric_items WHERE company_id=$1 AND ($2::uuid IS NULL OR id<>$2)`, [companyId, excludeId]);
  return r.rows.find((x) => normText(x.name) === normText(name) && normCode(x.supplier_code) === normCode(supplierCode)
    && (stage === undefined || (x.fabric_stage ?? null) === stage)) ?? null;
}

/** لون آخر بنفس الاسم + الكود. */
export async function findColorDuplicate(db: Db, companyId: string, excludeId: string | null, nameAr: string, nameTr: string, code: string) {
  if (!normCode(code)) return null;
  const r = await db.query(
    `SELECT id, name_ar, name_tr, color_code FROM fabric_colors WHERE (company_id=$1 OR company_id IS NULL) AND ($2::uuid IS NULL OR id<>$2)`, [companyId, excludeId]);
  return r.rows.find((x) => normCode(x.color_code) === normCode(code)
    && ((normText(nameAr) && normText(x.name_ar) === normText(nameAr)) || (normText(nameTr) && normText(x.name_tr) === normText(nameTr)))) ?? null;
}
