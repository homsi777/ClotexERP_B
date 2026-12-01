import type { Pool, PoolClient } from 'pg';

type Db = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

/** موظفون يصلحون مندوبين: نشطون فقط، بلا أي بيانات أجور (قائمة اختيار لبطاقة الزبون وفلاتر التقارير). */
export async function listSalesRepCandidates(db: Db, companyId: string) {
  const r = await db.query(
    `SELECT id, employee_code, full_name, department FROM payroll_employees
      WHERE company_id=$1 AND is_active = true AND status = 'ACTIVE' ORDER BY full_name`,
    [companyId],
  );
  return r.rows;
}

/** يتحقق أن الموظف موجود بالشركة (ونشط عند التعيين الجديد). */
export async function assertSalesRep(db: Db, companyId: string, employeeId: string, opts: { requireActive: boolean }): Promise<void> {
  const r = await db.query<{ is_active: boolean; status: string }>(
    `SELECT is_active, status FROM payroll_employees WHERE id=$1 AND company_id=$2`,
    [employeeId, companyId],
  );
  if (!r.rows.length) throw Object.assign(new Error('مندوب المبيعات المختار غير موجود'), { code: 'VALIDATION' });
  if (opts.requireActive && (!r.rows[0].is_active || r.rows[0].status !== 'ACTIVE')) {
    throw Object.assign(new Error('مندوب المبيعات المختار غير نشط'), { code: 'VALIDATION' });
  }
}

/**
 * لقطة مندوب مرتجع المبيعات: المرتبط بفاتورة أصلية يتبع مندوب تلك الفاتورة حصراً (فيُخصم من مبيعاته هو)،
 * وغير المرتبط يتبع مندوب الزبون الحالي وقت الإنشاء.
 */
export async function snapshotReturnSalesRep(db: Db, companyId: string, returnId: string): Promise<void> {
  await db.query(
    `UPDATE return_invoices ri SET sales_rep_employee_id = CASE
        WHEN ri.original_sales_invoice_id IS NOT NULL
          THEN (SELECT si.sales_rep_employee_id FROM sales_invoices si WHERE si.id = ri.original_sales_invoice_id AND si.company_id = ri.company_id)
        ELSE (SELECT c.sales_rep_employee_id FROM customers c WHERE c.id = ri.customer_id AND c.company_id = ri.company_id)
      END
      WHERE ri.id=$1 AND ri.company_id=$2 AND ri.return_type='SALES_RETURN'`,
    [returnId, companyId],
  );
}
