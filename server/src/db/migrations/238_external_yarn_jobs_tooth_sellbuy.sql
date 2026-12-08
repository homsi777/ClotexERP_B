-- 238: مصنعية خارجية للنسيج/الدائري (خيوط → قماش)، التسعير بالسن، وربط بيع المواد بشراء الناتج.
-- إضافي فقط: لا يُعاد بناء مسار الخيوط ولا تُمسّ بيانات قائمة.

-- 1) نوع مهمة جديد: إرسال خيوط من لوتات قائمة واستلام قماش ناتج (يشبه الاستلام المرحّل: بلا أتواب مُرسَلة).
ALTER TABLE external_jobs DROP CONSTRAINT IF EXISTS external_jobs_kind_check;
ALTER TABLE external_jobs ADD CONSTRAINT external_jobs_kind_check CHECK (job_kind IN ('GENERAL', 'PROCESSING', 'LEGACY_RECEIPT', 'YARN_JOB'));
ALTER TABLE external_jobs DROP CONSTRAINT IF EXISTS external_jobs_processing_required_check;
ALTER TABLE external_jobs ADD CONSTRAINT external_jobs_processing_required_check CHECK (job_kind IN ('GENERAL', 'LEGACY_RECEIPT', 'YARN_JOB') OR (
  fabric_stage IS NOT NULL AND preparation_type_id IS NOT NULL AND source_warehouse_id IS NOT NULL AND supplier_order_no IS NOT NULL
));
ALTER TABLE external_jobs ADD COLUMN IF NOT EXISTS process_kind text;
ALTER TABLE external_jobs DROP CONSTRAINT IF EXISTS external_jobs_process_kind_chk;
ALTER TABLE external_jobs ADD CONSTRAINT external_jobs_process_kind_chk CHECK (process_kind IS NULL OR process_kind IN ('WEAVING','CIRCULAR','OTHER'));

-- 2) ربط إرساليات الخيط القائمة بمهمة خارجية + الكمية المستهلكة فعلاً (المرتجع والهدر يبقيان في الحقول الحالية)
ALTER TABLE yarn_external_dispatches ADD COLUMN IF NOT EXISTS external_job_id uuid REFERENCES external_jobs(id);
ALTER TABLE yarn_external_dispatches ADD COLUMN IF NOT EXISTS consumed_kg numeric(12,3) NOT NULL DEFAULT 0 CHECK (consumed_kg >= 0);
DO $$ DECLARE c text; BEGIN
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid='yarn_external_dispatches'::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%returned_kg + shortage_kg) <= dispatched_kg%' LOOP
    EXECUTE format('ALTER TABLE yarn_external_dispatches DROP CONSTRAINT %I', c);
  END LOOP;
END $$;
ALTER TABLE yarn_external_dispatches ADD CONSTRAINT yarn_ext_dispatch_balance_chk CHECK (returned_kg + shortage_kg + consumed_kg <= dispatched_kg);
CREATE INDEX IF NOT EXISTS yarn_external_job ON yarn_external_dispatches(company_id, external_job_id) WHERE external_job_id IS NOT NULL;

-- 3) سجل استلام الخيط لكل دفعة (استهلاك/راجع/هدر) وتكلفته؛ أساس تكلفة القماش الناتج
CREATE TABLE IF NOT EXISTS external_job_yarn_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  job_id uuid NOT NULL REFERENCES external_jobs(id),
  batch_id uuid NOT NULL REFERENCES external_job_return_batches(id),
  dispatch_id uuid NOT NULL REFERENCES yarn_external_dispatches(id),
  consumed_kg numeric(12,3) NOT NULL CHECK (consumed_kg >= 0),
  returned_kg numeric(12,3) NOT NULL CHECK (returned_kg >= 0),
  waste_kg numeric(12,3) NOT NULL CHECK (waste_kg >= 0),
  yarn_unit_cost numeric(14,4),
  yarn_cost_total numeric(18,4) NOT NULL DEFAULT 0,
  cost_currency text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ext_job_yarn_rcpt_job ON external_job_yarn_receipts(job_id);
CREATE TABLE IF NOT EXISTS external_yarn_job_requests (
  company_id uuid NOT NULL, request_key uuid NOT NULL, job_id uuid NOT NULL REFERENCES external_jobs(id),
  PRIMARY KEY (company_id, request_key)
);

-- 4) التسعير بالسن: سعر السن (لكل جهة وخامة) × عدد السن (لكل إرسالية وخامة) = مصنعية المتر
ALTER TABLE supplier_service_prices DROP CONSTRAINT IF EXISTS supplier_service_prices_pricing_unit_check;
ALTER TABLE supplier_service_prices ADD CONSTRAINT supplier_service_prices_pricing_unit_check CHECK (pricing_unit IN ('METER','KG','ROLL','FIXED','TOOTH'));
CREATE TABLE IF NOT EXISTS external_job_tooth_counts (
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  job_id uuid NOT NULL REFERENCES external_jobs(id),
  fabric_item_id uuid NOT NULL REFERENCES fabric_items(id),
  tooth_count numeric(10,2) NOT NULL CHECK (tooth_count > 0),
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (job_id, fabric_item_id)
);

-- 5) بيع المواد لجهة التصنيع ثم شراء الناتج: أمر ربط يجمع فواتير البيع والشراء (لا يولّد قيوداً ولا يعدّل تكلفة)
CREATE TABLE IF NOT EXISTS external_sell_buy_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  order_no text NOT NULL,
  supplier_id uuid NOT NULL REFERENCES suppliers(id),
  process_kind text CHECK (process_kind IS NULL OR process_kind IN ('WEAVING','CIRCULAR','DYEING','OTHER')),
  notes text,
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','CLOSED')),
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, order_no)
);
CREATE TABLE IF NOT EXISTS external_sell_buy_docs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  order_id uuid NOT NULL REFERENCES external_sell_buy_orders(id),
  doc_type text NOT NULL CHECK (doc_type IN ('SALES','PURCHASE')),
  invoice_id uuid NOT NULL,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, doc_type, invoice_id)
);

-- 6) ترحيل كلفة الخيط المستهلك للدفعات اللاحقة (استهلاك يُسجَّل قبل الناتج) + عرض السن في بنود الفوترة
ALTER TABLE external_job_return_batches ADD COLUMN IF NOT EXISTS yarn_cost_allocated numeric(18,4) NOT NULL DEFAULT 0;
ALTER TABLE external_job_return_batches ADD COLUMN IF NOT EXISTS yarn_cost_currency text;
ALTER TABLE external_service_billing_lines ADD COLUMN IF NOT EXISTS tooth_count numeric(10,2);
ALTER TABLE external_service_billing_lines ADD COLUMN IF NOT EXISTS tooth_unit_price numeric(14,4);
