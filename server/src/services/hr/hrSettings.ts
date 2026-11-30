import type { Pool, PoolClient } from 'pg';

type Db = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

/** هل المراجعة شرط قبل اعتماد الكشف الشهري وتأكيد المسير؟ (افتراضياً لا، حفاظاً على المسار الحالي حتى يفعّلها المالك) */
export async function isReviewRequired(db: Db, companyId: string): Promise<boolean> {
  const r = await db.query<{ require_review: boolean }>(`SELECT require_review FROM hr_settings WHERE company_id=$1`, [companyId]);
  return r.rows[0]?.require_review === true;
}

export async function setReviewRequired(db: Db, companyId: string, userId: string | null, value: boolean): Promise<void> {
  await db.query(
    `INSERT INTO hr_settings (company_id, require_review, updated_by_user_id, updated_at) VALUES ($1,$2,$3,now())
     ON CONFLICT (company_id) DO UPDATE SET require_review = EXCLUDED.require_review, updated_by_user_id = EXCLUDED.updated_by_user_id, updated_at = now()`,
    [companyId, value, userId],
  );
}
