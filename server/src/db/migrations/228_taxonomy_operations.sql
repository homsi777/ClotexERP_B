-- سجل عمليات تصحيح تصنيف الخامات (إعادة ربط الأتواب فقط) + صلاحياتها.
CREATE TABLE IF NOT EXISTS taxonomy_operations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  op_type text NOT NULL,
  request_key text NOT NULL,
  status text NOT NULL DEFAULT 'APPLIED' CHECK (status IN ('APPLIED','UNDONE')),
  reason text,
  user_id uuid,
  summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  undo_of uuid REFERENCES taxonomy_operations(id),
  undone_at timestamptz,
  undone_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, request_key)
);
CREATE INDEX IF NOT EXISTS idx_taxonomy_ops_company ON taxonomy_operations(company_id, created_at DESC);

CREATE TABLE IF NOT EXISTS taxonomy_operation_rolls (
  operation_id uuid NOT NULL REFERENCES taxonomy_operations(id) ON DELETE CASCADE,
  roll_id uuid NOT NULL,
  barcode text,
  before_item_id uuid, before_color_id uuid, before_variant_id uuid,
  after_item_id uuid, after_color_id uuid, after_variant_id uuid,
  PRIMARY KEY (operation_id, roll_id)
);
CREATE INDEX IF NOT EXISTS idx_taxonomy_op_rolls_roll ON taxonomy_operation_rolls(roll_id);

INSERT INTO permissions(code, name, category) VALUES
 ('taxonomy.edit','تعديل تصنيفات الخامات','inventory'),
 ('taxonomy.merge','دمج تصنيفات الخامات','inventory'),
 ('taxonomy.move','نقل/فصل الأتواب بين التصنيفات','inventory'),
 ('taxonomy.delete','حذف تصنيفات الخامات غير المستخدمة','inventory'),
 ('taxonomy.audit','تدقيق شجرة التصنيفات','inventory'),
 ('taxonomy.audit_imports','تدقيق الاستيرادات السابقة','inventory'),
 ('taxonomy.approve_bulk','اعتماد التصحيح الجماعي','inventory'),
 ('taxonomy.view_log','عرض سجل عمليات التصنيف','inventory'),
 ('taxonomy.undo','التراجع عن عمليات التصنيف','inventory')
ON CONFLICT (code) DO NOTHING;

-- تغييرات التعريفات نفسها (خامة/لون/تصنيف): لقطة قبل/بعد لاستعادتها عند التراجع.
CREATE TABLE IF NOT EXISTS taxonomy_operation_changes (
  id bigserial PRIMARY KEY,
  operation_id uuid NOT NULL REFERENCES taxonomy_operations(id) ON DELETE CASCADE,
  entity_type text NOT NULL CHECK (entity_type IN ('item','color','category')),
  entity_id uuid NOT NULL,
  before_data jsonb NOT NULL,
  after_data jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_taxonomy_op_changes_op ON taxonomy_operation_changes(operation_id);
