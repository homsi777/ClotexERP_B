-- تغيير وحدة المخزون الأساسية للتوب (متر ↔ كيلوغرام): سجل عمليات قابل للتراجع + صلاحية مستقلة.
-- الطول التقني لتوب الكيلو يُحفظ في reference_length_m (معلومة فقط، لا يدخل في إجماليات المتر).
ALTER TABLE fabric_rolls ADD COLUMN IF NOT EXISTS reference_length_m numeric(14,3);

CREATE TABLE IF NOT EXISTS roll_unit_operations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  request_key text NOT NULL,
  target_unit text NOT NULL CHECK (target_unit IN ('KG','METER')),
  status text NOT NULL DEFAULT 'APPLIED' CHECK (status IN ('APPLIED','UNDONE')),
  reason text NOT NULL,
  user_id uuid,
  summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  undone_at timestamptz,
  undone_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, request_key)
);
CREATE INDEX IF NOT EXISTS idx_roll_unit_ops_company ON roll_unit_operations(company_id, created_at DESC);

CREATE TABLE IF NOT EXISTS roll_unit_operation_rolls (
  operation_id uuid NOT NULL REFERENCES roll_unit_operations(id) ON DELETE CASCADE,
  roll_id uuid NOT NULL,
  barcode text,
  before_data jsonb NOT NULL,
  after_data jsonb NOT NULL,
  PRIMARY KEY (operation_id, roll_id)
);
CREATE INDEX IF NOT EXISTS idx_roll_unit_op_rolls_roll ON roll_unit_operation_rolls(roll_id);

INSERT INTO permissions(code, name, category) VALUES
 ('inventory.change_roll_unit','تغيير وحدة قياس التوب (متر/كيلو)','inventory'),
 ('inventory.undo_roll_unit','التراجع عن تغيير وحدة التوب','inventory')
ON CONFLICT (code) DO NOTHING;
