-- 257: سلامة دورة العينة — مسودة، ومفاتيح عدم التكرار لتحويل العينة إلى طلبيات.
-- إضافية فقط: لا تحذف ولا تغيّر بيانات قائمة.
ALTER TABLE sample_requests DROP CONSTRAINT IF EXISTS sample_requests_status_check;
ALTER TABLE sample_requests ADD CONSTRAINT sample_requests_status_check CHECK (status IN ('DRAFT','REGISTERED','TECH_REVIEW','COSTING','QUOTED','TRIAL','QC',
  'AWAITING_DECISION','APPROVED','REVISION_REQUESTED','REJECTED','NO_RESPONSE','CONVERTED','ARCHIVED'));

CREATE TABLE IF NOT EXISTS sample_conversion_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  sample_id uuid NOT NULL REFERENCES sample_requests(id),
  idempotency_key text NOT NULL,
  order_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (sample_id, idempotency_key)
);
