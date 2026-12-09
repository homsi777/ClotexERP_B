-- أرشيف تنظيف شجرة التصنيفات: لقطة كاملة لكل صف يُحذف (خامة/متغيّر/لون/عقدة شجرة) مع العملية والسبب — للمراجعة والاسترجاع اليدوي.
CREATE TABLE IF NOT EXISTS taxonomy_cleanup_archive (
  id bigserial PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  operation_id uuid REFERENCES taxonomy_operations(id) ON DELETE SET NULL,
  entity_type text NOT NULL CHECK (entity_type IN ('item','variant','color','category')),
  entity_id uuid NOT NULL,
  rule text NOT NULL,
  reason text NOT NULL,
  snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_taxonomy_cleanup_archive_op ON taxonomy_cleanup_archive(operation_id);
CREATE INDEX IF NOT EXISTS idx_taxonomy_cleanup_archive_company ON taxonomy_cleanup_archive(company_id, created_at DESC);
