import type { PoolClient } from 'pg';

/**
 * خطّافات فاتورة البيع ← الحجز (ملف مستقل كي لا تتشابك الاستيرادات مع salesInvoiceService).
 * - اعتماد الفاتورة: الأتواب المباعة تُوسَم مباعة بالحجز، ويصير «محولاً جزئياً/كلياً»، ويصل إشعار لموظف المخزن. لا خصم مخزون هنا: الخصم من آلية البيع نفسها.
 * - حذف مسودة الفاتورة: يُفك الارتباط ويعود الحجز «معاد للمخزن» وتبقى الأتواب محجوزة.
 */
export async function notifyReservation(db: PoolClient, company: string, reservationId: string, kind: string, audience: 'ACCOUNTING' | 'USER', targetUserId: string | null, title: string, detail: string | null) {
  await db.query(`INSERT INTO stock_reservation_notifications(company_id,reservation_id,kind,audience,target_user_id,title,detail) VALUES($1,$2,$3,$4,$5,$6,$7)`,
    [company, reservationId, kind, audience, targetUserId, title, detail]);
}

export async function onSalesInvoiceConfirmedForReservation(db: PoolClient, company: string, user: string | null, invoiceId: string): Promise<void> {
  const inv = (await db.query('SELECT stock_reservation_id,invoice_no FROM sales_invoices WHERE company_id=$1 AND id=$2', [company, invoiceId])).rows[0];
  if (!inv?.stock_reservation_id) return;
  const res = (await db.query('SELECT * FROM stock_reservations WHERE company_id=$1 AND id=$2 FOR UPDATE', [company, inv.stock_reservation_id])).rows[0];
  if (!res) return;
  const sold = await db.query(
    `UPDATE stock_reservation_rolls rr SET sold_at=clock_timestamp()
      WHERE rr.company_id=$1 AND rr.reservation_id=$2 AND rr.removed_at IS NULL AND rr.sold_at IS NULL
        AND EXISTS(SELECT 1 FROM sales_invoice_lines l WHERE l.company_id=rr.company_id AND l.invoice_id=$3 AND l.fabric_roll_id=rr.roll_id)`, [company, res.id, invoiceId]);
  const left = Number((await db.query('SELECT count(*)::int n FROM stock_reservation_rolls WHERE reservation_id=$1 AND removed_at IS NULL AND sold_at IS NULL', [res.id])).rows[0].n);
  const status = left === 0 ? 'SOLD' : 'PARTIALLY_SOLD';
  await db.query(`UPDATE stock_reservations SET status=$3,updated_at=clock_timestamp(),updated_by_user_id=$4 WHERE company_id=$1 AND id=$2`, [company, res.id, status, user]);
  await db.query(`INSERT INTO stock_reservation_events(company_id,reservation_id,event_type,details,user_id) VALUES($1,$2,'INVOICE_APPROVED',$3::jsonb,$4)`,
    [company, res.id, JSON.stringify({ invoiceId, invoiceNo: inv.invoice_no, rolls: sold.rowCount, status }), user]);
  await notifyReservation(db, company, res.id, 'SOLD', 'USER', res.created_by_user_id,
    `تم اعتماد فاتورة البيع ${inv.invoice_no} — الحجز ${res.reservation_no}`,
    left === 0 ? 'تحوّل الحجز بالكامل إلى بيع وأصبح جاهزاً للتسليم' : `تحوّل جزء من الحجز إلى بيع وبقي ${left} توب محجوزاً`);
}

export async function onSalesInvoiceDraftDeletedForReservation(db: PoolClient, company: string, invoiceId: string): Promise<void> {
  const inv = (await db.query('SELECT stock_reservation_id,invoice_no FROM sales_invoices WHERE company_id=$1 AND id=$2', [company, invoiceId])).rows[0];
  if (!inv?.stock_reservation_id) return;
  await db.query(`UPDATE stock_reservations SET sales_invoice_id=NULL,
      status=CASE WHEN status IN ('PENDING_PRICING','IN_PROCESS') THEN 'RETURNED' ELSE status END, updated_at=clock_timestamp()
    WHERE company_id=$1 AND id=$2 AND sales_invoice_id=$3`, [company, inv.stock_reservation_id, invoiceId]);
  await db.query(`INSERT INTO stock_reservation_events(company_id,reservation_id,event_type,details) VALUES($1,$2,'INVOICE_DRAFT_DELETED',$3::jsonb)`,
    [company, inv.stock_reservation_id, JSON.stringify({ invoiceNo: inv.invoice_no })]);
  await db.query('UPDATE sales_invoices SET stock_reservation_id=NULL WHERE company_id=$1 AND id=$2', [company, invoiceId]);
}
