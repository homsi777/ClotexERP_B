import type { PoolClient } from 'pg';

/** السماحية الفعالة للبند (%) والمُلغى منه بوحدة البند القانونية. الأولوية: بند > طلبية > عميل > 0. */
export async function lineToleranceInfo(db: PoolClient, company: string, lineId: string): Promise<{ tolerancePct: number; cancelledQty: number }> {
  const r = (await db.query(
    `SELECT COALESCE(t.tolerance_pct,o.tolerance_pct,cu.order_tolerance_pct,0)::float AS tol, COALESCE(t.cancelled_qty,0)::float AS cancelled
       FROM customer_order_lines l JOIN customer_orders o ON o.id=l.order_id AND o.company_id=l.company_id
       JOIN customers cu ON cu.id=o.customer_id
       LEFT JOIN customer_order_line_tracking t ON t.line_id=l.id
      WHERE l.company_id=$1 AND l.id=$2`, [company, lineId])).rows[0];
  return { tolerancePct: r?.tol ?? 0, cancelledQty: r?.cancelled ?? 0 };
}

/** الحد الأقصى المسموح به لكمية البند (بعد الإلغاء) مع السماحية. */
export const allowedQty = (ordered: number, cancelled: number, tolPct: number) => Math.max(0, ordered - cancelled) * (1 + tolPct / 100);
