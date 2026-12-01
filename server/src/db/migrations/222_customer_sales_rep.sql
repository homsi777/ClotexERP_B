-- مندوبو المبيعات: تعريف مستقل تماماً عن الموارد البشرية ومستخدمي النظام (قائمة خاصة بالشركة/الفرع).
-- بطاقة الزبون تحمل مندوباً اختيارياً، والفاتورة والمرتجع يحملان «لقطة» المندوب وقت إنشائهما/تأكيدهما،
-- فتغيير مندوب الزبون لاحقاً لا يغيّر مبيعاته السابقة.
-- إضافي بحت: جدول جديد وأعمدة اختيارية بلا قيمة افتراضية؛ لا يُعدَّل أي صف قائم (المبيعات التاريخية تبقى بلا مندوب).
CREATE TABLE IF NOT EXISTS sales_reps (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  full_name  text NOT NULL,
  phone      text,
  notes      text,
  is_active  boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_sales_reps_name ON sales_reps (company_id, lower(full_name));

ALTER TABLE customers ADD COLUMN IF NOT EXISTS sales_rep_id uuid REFERENCES sales_reps(id) ON DELETE SET NULL;
ALTER TABLE sales_invoices ADD COLUMN IF NOT EXISTS sales_rep_id uuid REFERENCES sales_reps(id) ON DELETE SET NULL;
ALTER TABLE return_invoices ADD COLUMN IF NOT EXISTS sales_rep_id uuid REFERENCES sales_reps(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_customers_sales_rep ON customers(company_id, sales_rep_id) WHERE sales_rep_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_sales_invoices_sales_rep ON sales_invoices(company_id, sales_rep_id) WHERE sales_rep_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_return_invoices_sales_rep ON return_invoices(company_id, sales_rep_id) WHERE sales_rep_id IS NOT NULL;
