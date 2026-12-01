-- مندوب المبيعات: حقل اختياري ببطاقة الزبون مرتبط بموظف من الموارد البشرية (لا منظومة مندوبين مستقلة).
-- الفاتورة والمرتجع يحملان «لقطة» المندوب وقت إنشائهما/تأكيدهما، فتغيير مندوب الزبون لاحقاً لا يغيّر مبيعاته السابقة.
-- إضافي بحت: أعمدة اختيارية بلا قيمة افتراضية، ولا يُعدَّل أي صف قائم (المبيعات السابقة تبقى بلا مندوب).
ALTER TABLE customers ADD COLUMN IF NOT EXISTS sales_rep_employee_id uuid REFERENCES payroll_employees(id) ON DELETE SET NULL;
ALTER TABLE sales_invoices ADD COLUMN IF NOT EXISTS sales_rep_employee_id uuid REFERENCES payroll_employees(id) ON DELETE SET NULL;
ALTER TABLE return_invoices ADD COLUMN IF NOT EXISTS sales_rep_employee_id uuid REFERENCES payroll_employees(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_customers_sales_rep ON customers(company_id, sales_rep_employee_id) WHERE sales_rep_employee_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_sales_invoices_sales_rep ON sales_invoices(company_id, sales_rep_employee_id) WHERE sales_rep_employee_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_return_invoices_sales_rep ON return_invoices(company_id, sales_rep_employee_id) WHERE sales_rep_employee_id IS NOT NULL;
