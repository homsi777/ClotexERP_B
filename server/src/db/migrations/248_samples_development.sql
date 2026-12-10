-- إدارة العينات والتطوير: قسم مستقل مرتبط بالطلبيات. إضافي فقط؛ لا يمس الطلبيات القائمة.
-- لا ينشئ خامات ولا كارتيلات ولا حجوزات. الباركود ثابت من التسجيل ولا يتغير مهما تغيّرت الخامة لاحقاً.
CREATE TABLE sample_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  seq integer NOT NULL,
  sample_no text NOT NULL,
  barcode text NOT NULL,
  source_kind text NOT NULL CHECK (source_kind IN ('CUSTOMER_PHYSICAL','VERBAL','INTERNAL','MODIFY_EXISTING','TRIAL_FOR_ORDER')),
  customer_id uuid REFERENCES customers(id),
  prospect_name text,
  sales_user_id uuid REFERENCES users(id),
  follow_up_user_id uuid REFERENCES users(id),
  purposes text[] NOT NULL DEFAULT '{}',
  purpose_note text,
  material_name text NOT NULL DEFAULT '',
  fabric_item_id uuid REFERENCES fabric_items(id),
  cartela_id uuid REFERENCES cartela_labels(id),
  description text,
  expected_date date,
  storage_location text,
  status text NOT NULL DEFAULT 'REGISTERED' CHECK (status IN ('REGISTERED','TECH_REVIEW','COSTING','QUOTED','TRIAL','QC',
    'AWAITING_DECISION','APPROVED','REVISION_REQUESTED','REJECTED','NO_RESPONSE','CONVERTED','ARCHIVED')),
  required_stages text[] NOT NULL DEFAULT '{}',
  done_stages text[] NOT NULL DEFAULT '{}',
  skipped_stages text[] NOT NULL DEFAULT '{}',
  approved_version_id uuid,
  reject_reason text,
  follow_up_date date,
  -- العهدة: مالك العينة الفعلية ومكانها ومستلمها الحالي
  owner_name text,
  holder_user_id uuid REFERENCES users(id),
  holder_department text,
  received_at timestamptz,
  must_return boolean NOT NULL DEFAULT false,
  return_status text NOT NULL DEFAULT 'NA' CHECK (return_status IN ('NA','PENDING','RETURNED')),
  -- مصدر العينة التجريبية من بند طلبية
  origin_order_id uuid REFERENCES customer_orders(id),
  origin_order_line_id uuid REFERENCES customer_order_lines(id),
  converted_order_id uuid REFERENCES customer_orders(id),
  created_by_user_id uuid REFERENCES users(id),
  updated_by_user_id uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (company_id, seq), UNIQUE (company_id, sample_no), UNIQUE (company_id, barcode),
  CHECK (customer_id IS NOT NULL OR prospect_name IS NOT NULL OR source_kind='INTERNAL')
);
CREATE INDEX sample_requests_status ON sample_requests(company_id, status);
CREATE INDEX sample_requests_customer ON sample_requests(company_id, customer_id);
CREATE INDEX sample_requests_follow ON sample_requests(company_id, follow_up_user_id);

CREATE TABLE sample_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  sample_id uuid NOT NULL REFERENCES sample_requests(id),
  version_no integer NOT NULL,
  reason text,
  colors jsonb NOT NULL DEFAULT '[]'::jsonb,        -- [{name,code,qty}]
  spec jsonb NOT NULL DEFAULT '{}'::jsonb,          -- المواصفات الفنية المرنة
  attachments jsonb NOT NULL DEFAULT '[]'::jsonb,   -- [{url,name}]
  qa_result text CHECK (qa_result IN ('PASS','FAIL','CONDITIONAL')),
  qa_notes text,
  customer_decision text NOT NULL DEFAULT 'PENDING' CHECK (customer_decision IN ('PENDING','APPROVED','REJECTED','REVISION')),
  decision_note text,
  executed_at date,
  -- مالية: لا تُرسَل إلا لمن يملك الصلاحية
  cost_amount numeric(14,4), cost_currency text,
  price_amount numeric(14,4), price_currency text,
  created_by_user_id uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (sample_id, version_no)
);
ALTER TABLE sample_requests ADD CONSTRAINT sample_requests_approved_version_fk FOREIGN KEY (approved_version_id) REFERENCES sample_versions(id);

CREATE TABLE sample_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  sample_id uuid NOT NULL REFERENCES sample_requests(id),
  event_type text NOT NULL,
  from_status text, to_status text,
  note text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  user_id uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX sample_events_sample ON sample_events(sample_id, created_at);

CREATE TABLE sample_custody_moves (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  sample_id uuid NOT NULL REFERENCES sample_requests(id),
  to_user_id uuid REFERENCES users(id),
  to_department text, to_location text, note text,
  user_id uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- ربط بنود الطلبية بالعينة (مرجع العينة) + انتظار عينة تجريبية
ALTER TABLE customer_order_line_tracking ADD COLUMN IF NOT EXISTS sample_id uuid REFERENCES sample_requests(id);
ALTER TABLE customer_order_line_tracking ADD COLUMN IF NOT EXISTS sample_version_no integer;
ALTER TABLE customer_order_line_tracking ADD COLUMN IF NOT EXISTS awaiting_sample_id uuid REFERENCES sample_requests(id);

-- صلاحية رؤية تكلفة العينات (التحليل الفني/التصنيع): للمدير ومدير العمليات فقط افتراضياً
INSERT INTO permissions (code, name, category) VALUES ('samples.cost', 'عرض تكلفة العينات', 'samples') ON CONFLICT (code) DO NOTHING;
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r CROSS JOIN permissions p WHERE r.code IN ('admin','manager') AND p.code='samples.cost' ON CONFLICT DO NOTHING;
