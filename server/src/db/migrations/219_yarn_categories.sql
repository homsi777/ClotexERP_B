-- شجرة تصنيفات الخيط (مثل شجرة تصنيفات الأقمشة ومستقلة عنها): اسم الخيط ← كود الخيط ← اللون ← كود اللون.
-- إضافي بالكامل: لا تعديل لأي صنف أو لون قائم. الصنف المنشأ منها هو صنف خيط عادي (unit=kg) يرتبط بعقدة «كود الخيط».
CREATE TABLE IF NOT EXISTS yarn_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  parent_id uuid REFERENCES yarn_categories(id),
  code text NOT NULL DEFAULT '',
  name text NOT NULL DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT yarn_categories_name_or_code CHECK (length(trim(name)) > 0 OR length(trim(code)) > 0)
);
CREATE INDEX IF NOT EXISTS idx_yarn_categories_parent ON yarn_categories(company_id, parent_id);
ALTER TABLE fabric_items ADD COLUMN IF NOT EXISTS yarn_category_id uuid REFERENCES yarn_categories(id);
