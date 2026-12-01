-- ربط موردي المصنعية الخارجية بالخدمات والتسعير والاستلام (ملاحظة بشير).
-- إضافي بالكامل: لا حذف ولا تغيير لبيانات قائمة. يبني على: suppliers (دليل الموردين)، external_job_preparation_types (أنواع التجهيز = دليل الخدمات)،
-- external_jobs / external_job_services / external_job_return_* (الإرسال والاستلام على دفعات)، وقيود GL الحالية للأجرة (EXTERNAL_JOB_FEE).

-- 1) تصنيفات الموردين (تصنيف واحد أو عدة، وقابلة للإضافة). العلم القديم suppliers.is_processing_party يبقى كما هو.
CREATE TABLE IF NOT EXISTS supplier_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(trim(name)) > 0),
  is_active boolean NOT NULL DEFAULT true,
  sort_order int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_supplier_categories_name ON supplier_categories(company_id, lower(name));
CREATE TABLE IF NOT EXISTS supplier_category_links (
  supplier_id uuid NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
  category_id uuid NOT NULL REFERENCES supplier_categories(id),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (supplier_id, category_id)
);
CREATE INDEX IF NOT EXISTS idx_supplier_category_links_cat ON supplier_category_links(company_id, category_id);

INSERT INTO supplier_categories (company_id, name, sort_order)
SELECT c.id, v.name, v.ord FROM companies c
  CROSS JOIN (VALUES ('مصبغة',1),('مصنع تطريز',2),('مصنع حلاقة',3),('مصنع طباعة',4),('مصنع ستراس',5),('مصنع تجهيز',6),('مصنع كسترة',7),('مصنع تنفيش',8),('مصنع لف وتغليف',9)) AS v(name, ord)
ON CONFLICT DO NOTHING;

-- 2) دليل الخدمات = أنواع التجهيز الحالية بعد تطويرها (لا جدول مكرر). الإيقاف is_active لا يحذف العمليات التاريخية.
ALTER TABLE external_job_preparation_types ADD COLUMN IF NOT EXISTS code text;
ALTER TABLE external_job_preparation_types ADD COLUMN IF NOT EXISTS description text;
ALTER TABLE external_job_preparation_types ADD COLUMN IF NOT EXISTS sort_order int NOT NULL DEFAULT 0;
INSERT INTO external_job_preparation_types (company_id, name, sort_order)
SELECT c.id, v.name, v.ord FROM companies c
  CROSS JOIN (VALUES ('الصباغة',1),('التحضير',2),('الغسيل',3),('التطريز',4),('الحلاقة',5),('الستراس',6),('الطباعة',7),('الكسترة',8),('التنفيش',9),('التثبيت الحراري',10),('اللف والتغليف',11)) AS v(name, ord)
WHERE NOT EXISTS (SELECT 1 FROM external_job_preparation_types p WHERE p.company_id = c.id AND lower(p.name) = lower(v.name));

-- 3) خدمات كل مورد (متعدد لمتعدد). لا تُحذف الأسطر: الإيقاف بـ is_active فتبقى العمليات التاريخية سليمة.
CREATE TABLE IF NOT EXISTS supplier_external_services (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  supplier_id uuid NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
  service_id uuid NOT NULL REFERENCES external_job_preparation_types(id),
  is_active boolean NOT NULL DEFAULT true,
  added_by uuid REFERENCES users(id) ON DELETE SET NULL,
  added_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (supplier_id, service_id)
);
CREATE INDEX IF NOT EXISTS idx_supplier_ext_services_company ON supplier_external_services(company_id, supplier_id);

-- 4) أسعار خدمات المورد: سجل append-only، السعر الساري = الأحدث بتاريخ سريان <= اليوم، والخاص بخامة يتقدّم على العام.
CREATE TABLE IF NOT EXISTS supplier_service_prices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  supplier_id uuid NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
  service_id uuid NOT NULL REFERENCES external_job_preparation_types(id),
  fabric_item_id uuid REFERENCES fabric_items(id),
  unit_price numeric(14,4) NOT NULL CHECK (unit_price >= 0),
  currency_code text NOT NULL REFERENCES currencies(code),
  pricing_unit text NOT NULL CHECK (pricing_unit IN ('METER','KG','ROLL','FIXED')),
  billing_basis text NOT NULL DEFAULT 'RECEIVED' CHECK (billing_basis IN ('SENT','RECEIVED','ACCEPTED','AGREED')),
  effective_from date NOT NULL DEFAULT current_date,
  notes text,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_supplier_service_prices_lookup ON supplier_service_prices(company_id, supplier_id, service_id, fabric_item_id, effective_from DESC);

-- 5) خدمات الإرسالية: ربطها بدليل الخدمات + نطاقها (الإرسالية/الخامة/أتواب محددة) + خدمة أضيفت عند الاستلام (موثّقة). توسيع وحدة التسعير بـ«توب».
ALTER TABLE external_job_services ADD COLUMN IF NOT EXISTS service_id uuid REFERENCES external_job_preparation_types(id);
ALTER TABLE external_job_services ADD COLUMN IF NOT EXISTS scope_type text NOT NULL DEFAULT 'JOB';
ALTER TABLE external_job_services ADD COLUMN IF NOT EXISTS scope_item_id uuid REFERENCES fabric_items(id);
ALTER TABLE external_job_services ADD COLUMN IF NOT EXISTS added_at_receipt boolean NOT NULL DEFAULT false;
ALTER TABLE external_job_services ADD COLUMN IF NOT EXISTS added_reason text;
ALTER TABLE external_job_services DROP CONSTRAINT IF EXISTS external_job_services_scope_chk;
ALTER TABLE external_job_services ADD CONSTRAINT external_job_services_scope_chk CHECK (scope_type IN ('JOB','ITEM','ROLLS'));
ALTER TABLE external_job_services DROP CONSTRAINT IF EXISTS external_job_services_basis_check;
ALTER TABLE external_job_services ADD CONSTRAINT external_job_services_basis_check CHECK (basis IN ('METER','KG','FIXED','ROLL'));
CREATE TABLE IF NOT EXISTS external_job_service_rolls (
  service_id uuid NOT NULL REFERENCES external_job_services(id) ON DELETE CASCADE,
  source_line_id uuid NOT NULL REFERENCES external_job_lines(id),
  PRIMARY KEY (service_id, source_line_id)
);

-- 6) الخدمات المنفذة فعلياً لكل توب راجع (بلا افتراض تنفيذ كل الخدمات على كل الأتواب).
CREATE TABLE IF NOT EXISTS external_job_return_line_services (
  return_line_id uuid NOT NULL REFERENCES external_job_return_lines(id) ON DELETE CASCADE,
  service_id uuid NOT NULL REFERENCES external_job_services(id),
  PRIMARY KEY (return_line_id, service_id)
);

-- 7) الإرسالية: موعد الاستلام المتوقع (للتأخير)، والاستلام المرحّل من البرنامج القديم بلا إرسالية.
ALTER TABLE external_jobs ADD COLUMN IF NOT EXISTS due_date date;
ALTER TABLE external_jobs ADD COLUMN IF NOT EXISTS legacy_dispatch_no text;
ALTER TABLE external_jobs ADD COLUMN IF NOT EXISTS legacy_billing_status text;
ALTER TABLE external_jobs ADD COLUMN IF NOT EXISTS legacy_billing_note text;
ALTER TABLE external_jobs DROP CONSTRAINT IF EXISTS external_jobs_legacy_billing_chk;
ALTER TABLE external_jobs ADD CONSTRAINT external_jobs_legacy_billing_chk CHECK (legacy_billing_status IS NULL OR legacy_billing_status IN ('UNBILLED','PARTIAL','FULL','UNKNOWN'));
ALTER TABLE external_jobs DROP CONSTRAINT IF EXISTS external_jobs_kind_check;
ALTER TABLE external_jobs ADD CONSTRAINT external_jobs_kind_check CHECK (job_kind IN ('GENERAL', 'PROCESSING', 'LEGACY_RECEIPT'));
ALTER TABLE external_jobs DROP CONSTRAINT IF EXISTS external_jobs_processing_required_check;
ALTER TABLE external_jobs ADD CONSTRAINT external_jobs_processing_required_check CHECK (job_kind IN ('GENERAL', 'LEGACY_RECEIPT') OR (
  fabric_stage IS NOT NULL AND preparation_type_id IS NOT NULL AND source_warehouse_id IS NOT NULL AND supplier_order_no IS NOT NULL
));

-- 8) الاستلام المرحّل لا يملك سطر إرسال أصل: يصبح ربط الأصل اختيارياً في سجلات الراجع. التوزيع الافتراضي يُتخطّى بلا أصل.
ALTER TABLE external_job_return_lines ALTER COLUMN source_line_id DROP NOT NULL;
ALTER TABLE external_job_return_lines ALTER COLUMN source_roll_id DROP NOT NULL;
ALTER TABLE external_job_return_lines ALTER COLUMN original_barcode DROP NOT NULL;
CREATE OR REPLACE FUNCTION external_return_default_allocation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.source_line_id IS NULL THEN RETURN NEW; END IF;
  INSERT INTO external_job_return_allocations (company_id, job_id, return_line_id, source_line_id, length_m)
  VALUES (NEW.company_id, NEW.job_id, NEW.id, NEW.source_line_id, NEW.length_m)
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END $$;

-- 9) فواتير خدمات المصنعية (بوثيقة المورد) وبنود التسعير/الفوترة. القيد المحاسبي عبر قيود GL الحالية (EXTERNAL_JOB_FEE بمعرّف الفاتورة).
CREATE TABLE IF NOT EXISTS external_service_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  invoice_no text NOT NULL,
  supplier_id uuid NOT NULL REFERENCES suppliers(id),
  supplier_invoice_no text NOT NULL CHECK (length(trim(supplier_invoice_no)) > 0),
  supplier_invoice_date date NOT NULL,
  currency_code text NOT NULL REFERENCES currencies(code),
  total numeric(18,2) NOT NULL CHECK (total > 0),
  attachments jsonb NOT NULL DEFAULT '[]',
  notes text,
  status text NOT NULL DEFAULT 'POSTED' CHECK (status IN ('POSTED','VOIDED')),
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  voided_by uuid REFERENCES users(id) ON DELETE SET NULL,
  voided_at timestamptz,
  UNIQUE (company_id, invoice_no)
);
-- لا مديونية مكررة لنفس فاتورة المورد وعملتها.
CREATE UNIQUE INDEX IF NOT EXISTS uq_ext_service_invoice_supplier_doc ON external_service_invoices(company_id, supplier_id, lower(supplier_invoice_no), currency_code) WHERE status = 'POSTED';

CREATE TABLE IF NOT EXISTS external_service_billing_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  supplier_id uuid NOT NULL REFERENCES suppliers(id),
  job_id uuid NOT NULL REFERENCES external_jobs(id),
  job_service_id uuid NOT NULL REFERENCES external_job_services(id),
  fabric_item_id uuid REFERENCES fabric_items(id),
  batch_id uuid REFERENCES external_job_return_batches(id),
  pricing_unit text NOT NULL CHECK (pricing_unit IN ('METER','KG','ROLL','FIXED')),
  billing_basis text NOT NULL DEFAULT 'RECEIVED' CHECK (billing_basis IN ('SENT','RECEIVED','ACCEPTED','AGREED')),
  rolls int NOT NULL DEFAULT 0,
  sent_qty numeric(14,3),
  received_qty numeric(14,3) NOT NULL DEFAULT 0,
  accepted_qty numeric(14,3) NOT NULL DEFAULT 0,
  defective_qty numeric(14,3) NOT NULL DEFAULT 0,
  billable_qty numeric(14,3) NOT NULL DEFAULT 0,
  override_reason text,
  suggested_price numeric(14,4),
  suggested_currency text,
  unit_price numeric(14,4) CHECK (unit_price IS NULL OR unit_price >= 0),
  currency_code text REFERENCES currencies(code),
  total numeric(18,2),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','PRICED','INVOICED','EXCLUDED')),
  exclude_note text,
  invoice_id uuid REFERENCES external_service_invoices(id),
  priced_by uuid REFERENCES users(id) ON DELETE SET NULL,
  priced_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- بند فوترة واحد لكل (خدمة، خامة، دفعة استلام): يمنع تكرار الفوترة للخدمة والكمية نفسها.
CREATE UNIQUE INDEX IF NOT EXISTS uq_ext_billing_line ON external_service_billing_lines(company_id, job_service_id, COALESCE(fabric_item_id, '00000000-0000-0000-0000-000000000000'::uuid), COALESCE(batch_id, '00000000-0000-0000-0000-000000000000'::uuid));
CREATE INDEX IF NOT EXISTS idx_ext_billing_supplier ON external_service_billing_lines(company_id, supplier_id, status);
CREATE INDEX IF NOT EXISTS idx_ext_billing_invoice ON external_service_billing_lines(invoice_id) WHERE invoice_id IS NOT NULL;

-- 10) إعداد الفرع: تفعيل «استلام مصنعية من البرنامج القديم» خلال مرحلة الانتقال (مُعطَّل افتراضياً).
CREATE TABLE IF NOT EXISTS external_mfg_settings (
  company_id uuid PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  legacy_receipt_enabled boolean NOT NULL DEFAULT false,
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 11) نطاق المادة للخدمات والتصنيفات (قابلية التوسع للغزل والخيوط دون منظومة موازية): FABRIC افتراضي للبيانات الحالية.
ALTER TABLE external_job_preparation_types ADD COLUMN IF NOT EXISTS domain text NOT NULL DEFAULT 'FABRIC';
ALTER TABLE external_job_preparation_types DROP CONSTRAINT IF EXISTS external_job_prep_types_domain_chk;
ALTER TABLE external_job_preparation_types ADD CONSTRAINT external_job_prep_types_domain_chk CHECK (domain IN ('FABRIC','YARN','BOTH'));
ALTER TABLE supplier_categories ADD COLUMN IF NOT EXISTS domain text NOT NULL DEFAULT 'FABRIC';
ALTER TABLE supplier_categories DROP CONSTRAINT IF EXISTS supplier_categories_domain_chk;
ALTER TABLE supplier_categories ADD CONSTRAINT supplier_categories_domain_chk CHECK (domain IN ('FABRIC','YARN','BOTH'));
INSERT INTO supplier_categories (company_id, name, sort_order, domain)
SELECT c.id, v.name, v.ord, 'YARN' FROM companies c CROSS JOIN (VALUES ('مغزل',20),('مصبغة خيوط',21),('مصنع فتل',22)) AS v(name, ord) ON CONFLICT DO NOTHING;
INSERT INTO external_job_preparation_types (company_id, name, sort_order, domain)
SELECT c.id, v.name, v.ord, 'YARN' FROM companies c CROSS JOIN (VALUES ('الغزل',30),('الفتل',31),('صباغة الخيوط',32)) AS v(name, ord)
WHERE NOT EXISTS (SELECT 1 FROM external_job_preparation_types p WHERE p.company_id = c.id AND lower(p.name) = lower(v.name));

-- 12) فاتورة خدمات مصنعية مستقلة من المحاسب (بلا إرسالية أو استلام): لا حركة مخزنية ولا صنف وهمي.
ALTER TABLE external_service_invoices ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'BILLING';
ALTER TABLE external_service_invoices DROP CONSTRAINT IF EXISTS external_service_invoices_source_chk;
ALTER TABLE external_service_invoices ADD CONSTRAINT external_service_invoices_source_chk CHECK (source IN ('BILLING','DIRECT'));
ALTER TABLE external_service_invoices ADD COLUMN IF NOT EXISTS unlinked_reason text;
CREATE TABLE IF NOT EXISTS external_service_direct_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  invoice_id uuid NOT NULL REFERENCES external_service_invoices(id),
  service_id uuid NOT NULL REFERENCES external_job_preparation_types(id),
  description text,
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  pricing_unit text NOT NULL CHECK (pricing_unit IN ('METER','KG','ROLL','FIXED')),
  unit_price numeric(14,4) NOT NULL CHECK (unit_price >= 0),
  total numeric(18,2) NOT NULL
);

-- 13) تحميل تكلفة الخدمات المفوترة على الأتواب المستفيدة (التكلفة الرسمية). سجل لا يتكرر: بند فوترة × توب مرة واحدة ما لم يُعكس.
CREATE TABLE IF NOT EXISTS external_service_cost_loads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  invoice_id uuid NOT NULL REFERENCES external_service_invoices(id),
  billing_line_id uuid NOT NULL REFERENCES external_service_billing_lines(id),
  roll_id uuid NOT NULL REFERENCES fabric_rolls(id),
  share_amount numeric(18,4) NOT NULL,
  invoice_currency text NOT NULL,
  capitalized_amount numeric(18,4) NOT NULL DEFAULT 0,
  expensed_amount numeric(18,4) NOT NULL DEFAULT 0,
  expense_reason text CHECK (expense_reason IS NULL OR expense_reason IN ('SOLD','NO_BASE_COST','NO_RATE','WRITTEN_OFF','NO_BENEFICIARY','PARTIAL_SOLD')),
  roll_currency text,
  rate_used numeric(18,8),
  remaining_len_m numeric(14,3),
  unit_cost_before numeric(14,4),
  unit_cost_after numeric(14,4),
  delta_per_m numeric(18,6) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  reversed_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ext_cost_load ON external_service_cost_loads(billing_line_id, roll_id) WHERE reversed_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_ext_cost_load_invoice ON external_service_cost_loads(invoice_id);
