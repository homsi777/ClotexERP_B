import type { Pool, PoolClient } from 'pg';

type Db = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

/** قائمة المندوبين (مستقلة عن الموارد البشرية): النشطون افتراضياً، وكلهم عند includeInactive. */
export async function listSalesRepCandidates(db: Db, companyId: string, includeInactive = false) {
  const r = await db.query(
    `SELECT id, full_name, phone, notes, is_active FROM sales_reps
      WHERE company_id=$1 ${includeInactive ? '' : 'AND is_active = true'} ORDER BY full_name`,
    [companyId],
  );
  return r.rows;
}

/** يتحقق أن المندوب موجود بالشركة (ونشط عند التعيين الجديد). */
export async function assertSalesRep(db: Db, companyId: string, repId: string, opts: { requireActive: boolean }): Promise<void> {
  const r = await db.query<{ is_active: boolean }>(`SELECT is_active FROM sales_reps WHERE id=$1 AND company_id=$2`, [repId, companyId]);
  if (!r.rows.length) throw Object.assign(new Error('مندوب المبيعات المختار غير موجود'), { code: 'VALIDATION' });
  if (opts.requireActive && !r.rows[0].is_active) throw Object.assign(new Error('مندوب المبيعات المختار غير نشط'), { code: 'VALIDATION' });
}

export async function createSalesRep(db: Db, companyId: string, d: { fullName: string; phone?: string | null; notes?: string | null }) {
  const name = d.fullName.trim();
  if (!name) throw Object.assign(new Error('اسم المندوب مطلوب'), { code: 'VALIDATION' });
  const dup = await db.query(`SELECT 1 FROM sales_reps WHERE company_id=$1 AND lower(full_name)=lower($2)`, [companyId, name]);
  if (dup.rows.length) throw Object.assign(new Error('يوجد مندوب بنفس الاسم'), { code: 'VALIDATION' });
  try {
    const r = await db.query(
      `INSERT INTO sales_reps(company_id, full_name, phone, notes) VALUES ($1,$2,$3,$4) RETURNING id, full_name, phone, notes, is_active`,
      [companyId, name, d.phone?.trim() || null, d.notes?.trim() || null]);
    return r.rows[0];
  } catch (e) {
    if ((e as { code?: string }).code === '23505') throw Object.assign(new Error('يوجد مندوب بنفس الاسم'), { code: 'VALIDATION' });
    throw e;
  }
}

/** تعديل/تعطيل — لا حذف: المبيعات التاريخية تبقى منسوبة لاسمه. */
export async function updateSalesRep(db: Db, companyId: string, id: string, d: { fullName?: string; phone?: string | null; notes?: string | null; isActive?: boolean }) {
  try {
    const r = await db.query(
      `UPDATE sales_reps SET full_name=COALESCE($3::text, full_name), phone=CASE WHEN $4::boolean THEN $5::text ELSE phone END,
              notes=CASE WHEN $6::boolean THEN $7::text ELSE notes END, is_active=COALESCE($8::boolean, is_active), updated_at=now()
        WHERE id=$1 AND company_id=$2 RETURNING id, full_name, phone, notes, is_active`,
      [id, companyId, d.fullName?.trim() || null, d.phone !== undefined, d.phone?.trim() || null, d.notes !== undefined, d.notes?.trim() || null, d.isActive ?? null]);
    if (!r.rows.length) throw Object.assign(new Error('المندوب غير موجود'), { code: 'NOT_FOUND' });
    return r.rows[0];
  } catch (e) {
    if ((e as { code?: string }).code === '23505') throw Object.assign(new Error('يوجد مندوب بنفس الاسم'), { code: 'VALIDATION' });
    throw e;
  }
}

/**
 * لقطة مندوب مرتجع المبيعات: المرتبط بفاتورة أصلية يتبع مندوب تلك الفاتورة حصراً (فيُخصم من مبيعاته هو)،
 * وغير المرتبط يتبع مندوب الزبون الحالي وقت الإنشاء.
 */
export async function snapshotReturnSalesRep(db: Db, companyId: string, returnId: string): Promise<void> {
  await db.query(
    `UPDATE return_invoices ri SET sales_rep_id = CASE
        WHEN ri.original_sales_invoice_id IS NOT NULL
          THEN (SELECT si.sales_rep_id FROM sales_invoices si WHERE si.id = ri.original_sales_invoice_id AND si.company_id = ri.company_id)
        ELSE (SELECT c.sales_rep_id FROM customers c WHERE c.id = ri.customer_id AND c.company_id = ri.company_id)
      END
      WHERE ri.id=$1 AND ri.company_id=$2 AND ri.return_type='SALES_RETURN'`,
    [returnId, companyId],
  );
}
