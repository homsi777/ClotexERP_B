-- تصنيفات العملاء (حريمي / رجالي / أطفال …): جدول تعريف لكل شركة/فرع + ربط عميل بتصنيف واحد أو أكثر.
-- إضافي بحت: لا يُعدَّل أي صف قائم في العملاء ولا أي حساب. «غير مصنف» ليس صفاً مخزَّناً: هو كل عميل بلا ربط.
CREATE TABLE IF NOT EXISTS customer_categories (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name       text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  is_active  boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_customer_categories_name ON customer_categories (company_id, lower(name));

CREATE TABLE IF NOT EXISTS customer_category_links (
  company_id  uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  category_id uuid NOT NULL REFERENCES customer_categories(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (customer_id, category_id)
);
CREATE INDEX IF NOT EXISTS idx_customer_category_links_cat ON customer_category_links (company_id, category_id);

-- التصنيفات الافتراضية لكل شركة قائمة (الشركات الجديدة تُنشأ لها عند أول استعلام).
INSERT INTO customer_categories (company_id, name, sort_order)
SELECT c.id, v.name, v.ord FROM companies c
CROSS JOIN (VALUES ('حريمي', 1), ('رجالي', 2), ('أطفال', 3)) AS v(name, ord)
ON CONFLICT DO NOTHING;
