import type { PoolClient } from 'pg';

type Db = Pick<PoolClient, 'query'>;

/**
 * مصدر واحد لألوان الكارتيلات (جلب/اقتراح/إضافة): شجرة التصنيفات = تعريف اللون (اسم + كود + فعّال/خامل).
 * المخزون مصدر الكميات فقط ولا يُعرِّف لوناً. لون خامل (أو متغيّر خامل) لا يُقترح ولا يُضاف.
 */
export type TaxonomyColor = { id: string; name_ar: string | null; name_tr: string | null; color_code: string | null; supplier_color_code: string | null; hex_color: string | null; variant_id: string };

export async function listTaxonomyColors(db: Db, companyId: string, itemId: string, search?: string | null, limit = 200): Promise<TaxonomyColor[]> {
  const params: unknown[] = [companyId, itemId];
  let searchClause = '';
  if (search?.trim()) { params.push(`%${search.trim()}%`); searchClause = ` AND (fc.name_ar ILIKE $3 OR fc.name_tr ILIKE $3 OR fc.color_code ILIKE $3)`; }
  const r = await db.query(
    `SELECT DISTINCT ON (fc.id) fc.id, fc.name_ar, fc.name_tr, fc.color_code, fc.supplier_color_code, fc.hex_color, v.id AS variant_id
       FROM fabric_item_variants v
       JOIN fabric_colors fc ON fc.id = v.color_id
       JOIN fabric_items fi ON fi.id = v.item_id AND fi.company_id = v.company_id
      WHERE v.company_id = $1 AND v.item_id = $2 AND v.is_active AND fc.is_active AND COALESCE(fi.is_active, true)${searchClause}
      ORDER BY fc.id, v.created_at
      LIMIT ${Math.max(1, Math.min(500, limit))}`, params);
  return (r.rows as TaxonomyColor[]).sort((a, b) => (a.name_ar ?? a.color_code ?? '').localeCompare(b.name_ar ?? b.color_code ?? '', 'ar'));
}

/**
 * عند إضافة/تعديل لون فرعي لكارتيلة مرتبطة بخامة: الاسم والكود يُؤخذان من شجرة التصنيفات (لا من الواجهة)،
 * واللون يجب أن يكون فعّالاً ضمن نفس الخامة. كارتيلة خارجية غير مرتبطة → null (تبقى بياناتها التجارية المحفوظة).
 */
export async function resolveTaxonomyColorForCartela(db: Db, companyId: string, cartelaId: string, fabricColorId: string | null | undefined):
  Promise<{ nameAr: string; nameTr: string; colorCode: string } | null> {
  if (!fabricColorId) return null;
  const c = (await db.query('SELECT fabric_item_id FROM cartela_labels WHERE id=$1 AND company_id=$2', [cartelaId, companyId])).rows[0];
  if (!c?.fabric_item_id) return null;
  const rows = await listTaxonomyColors(db, companyId, c.fabric_item_id, null, 500);
  const hit = rows.find((x) => x.id === fabricColorId);
  if (!hit) throw Object.assign(new Error('هذا اللون غير فعّال ضمن شجرة تصنيفات هذه الخامة — اختر لوناً من القائمة'), { code: 'VALIDATION' });
  return { nameAr: hit.name_ar ?? '', nameTr: hit.name_tr ?? '', colorCode: hit.color_code ?? '' };
}
