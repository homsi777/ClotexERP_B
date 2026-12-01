-- 225: نمط القماش (سادة / مقلم / كارو / منقوش …) — تصنيف داخلي مستقل عن الموسم، وقائمة قابلة للإدارة بلا تعديل برمجي.
-- إضافي بحت: جدول أنماط لكل شركة + عمود pattern_id على تعريف الخامة (NULL = غير مصنف). لا يمسّ أكواداً أو باركودات أو أرصدة.
CREATE TABLE IF NOT EXISTS fabric_patterns (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name       text NOT NULL,
  sort_order integer NOT NULL DEFAULT 100,
  is_active  boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_fabric_patterns_name ON fabric_patterns (company_id, lower(btrim(name)));

ALTER TABLE fabric_items ADD COLUMN IF NOT EXISTS pattern_id uuid REFERENCES fabric_patterns(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_fabric_items_pattern ON fabric_items (company_id, pattern_id);

-- الأنماط الافتراضية للشركات القائمة (الشركات الجديدة تُزرع عند أول استخدام)
INSERT INTO fabric_patterns (company_id, name, sort_order)
SELECT c.id, p.name, p.ord FROM companies c
CROSS JOIN (VALUES ('سادة', 10), ('مقلم', 20), ('كارو', 30), ('منقوش', 40)) AS p(name, ord)
ON CONFLICT DO NOTHING;
