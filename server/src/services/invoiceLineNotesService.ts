import type { Pool } from 'pg';
import { z } from 'zod';

const bodySchema = z.object({
  notes: z.array(z.object({ lineId: z.string().uuid(), note: z.string().trim().max(300) }).strict()).min(1).max(500),
}).strict();

/**
 * ملاحظة يدوية لكل سطر فاتورة (مثل رقم موديل القص الذي يطلبه العميل): بيان وصفي فقط، لا يمسّ مبلغاً ولا مخزوناً ولا قيداً،
 * لذا يُسمح بها حتى بعد اعتماد الفاتورة (عدا الملغاة). تُخزَّن في metadata.note للسطر وتظهر بكشف الفاتورة وطباعتها.
 */
export async function updateInvoiceLineNotes(pool: Pool, companyId: string, kind: 'sales' | 'purchase', invoiceId: string, raw: unknown) {
  const d = bodySchema.parse(raw);
  const head = kind === 'sales' ? 'sales_invoices' : 'purchase_invoices';
  const lines = kind === 'sales' ? 'sales_invoice_lines' : 'purchase_invoice_lines';
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const inv = (await client.query(`SELECT document_status FROM ${head} WHERE id=$1 AND company_id=$2 FOR UPDATE`, [invoiceId, companyId])).rows[0];
    if (!inv) throw Object.assign(new Error('الفاتورة غير موجودة'), { code: 'NOT_FOUND' });
    if (inv.document_status === 'VOIDED') throw Object.assign(new Error('الفاتورة ملغاة'), { code: 'INVALID_STATE' });
    for (const n of d.notes) {
      const r = await client.query(
        `UPDATE ${lines} SET metadata = CASE WHEN $4 = '' THEN COALESCE(metadata,'{}'::jsonb) - 'note' ELSE COALESCE(metadata,'{}'::jsonb) || jsonb_build_object('note', $4::text) END
          WHERE id=$1 AND invoice_id=$2 AND company_id=$3`, [n.lineId, invoiceId, companyId, n.note]);
      if (!r.rowCount) throw Object.assign(new Error('سطر غير ضمن هذه الفاتورة'), { code: 'NOT_FOUND' });
    }
    await client.query('COMMIT');
    return { updated: d.notes.length };
  } catch (e) { await client.query('ROLLBACK').catch(() => undefined); throw e; } finally { client.release(); }
}
