-- تسعير إداري جماعي للمالك: سجل دفعات التكلفة الإدارية وأسعار البيع الافتراضية، وحفظ التكلفة السابقة مع كل سعر جديد.
-- كل شيء هنا إداري سرّي: لا قيود محاسبية، ولا تغيير على unit_cost الرسمي للأتواب ولا كمياتها ولا حالتها.
CREATE TABLE IF NOT EXISTS admin_cost_rates_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('COST', 'SELLING_PRICE', 'DEFAULT', 'IMPORT')),
  mode text,
  basis text CHECK (basis IS NULL OR basis IN ('METER', 'KG')),
  currency_code text,
  unit_value numeric(18,4),
  rolls_count int NOT NULL DEFAULT 0,
  items_count int NOT NULL DEFAULT 0,
  quantity_m numeric(18,3),
  quantity_kg numeric(18,3),
  total_value numeric(18,2),
  summary jsonb,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_admin_cost_batches_company ON admin_cost_rates_batches(company_id, created_at DESC);

ALTER TABLE admin_cost_rates ADD COLUMN IF NOT EXISTS previous_cost numeric(18,4);
ALTER TABLE admin_cost_rates ADD COLUMN IF NOT EXISTS previous_currency text;
ALTER TABLE admin_cost_rates ADD COLUMN IF NOT EXISTS previous_basis text;
ALTER TABLE admin_cost_rates ADD COLUMN IF NOT EXISTS batch_id uuid REFERENCES admin_cost_rates_batches(id);
