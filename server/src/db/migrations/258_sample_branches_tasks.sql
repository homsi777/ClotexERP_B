-- 258: تفرعات العينة (مقابل الإصدارات) + مهام مراحل العمل + ترميز مخصص اختياري. إضافي فقط.
ALTER TABLE sample_requests ADD COLUMN IF NOT EXISTS custom_code text;
CREATE UNIQUE INDEX IF NOT EXISTS sample_requests_custom_code_uq ON sample_requests(company_id, lower(custom_code)) WHERE custom_code IS NOT NULL;

CREATE TABLE IF NOT EXISTS sample_branches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  sample_id uuid NOT NULL REFERENCES sample_requests(id),
  branch_no int NOT NULL,
  code text NOT NULL,
  name text NOT NULL,
  base_version_id uuid REFERENCES sample_versions(id),
  colors jsonb NOT NULL DEFAULT '[]'::jsonb,
  spec jsonb NOT NULL DEFAULT '{}'::jsonb,
  notes text,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','APPROVED','DROPPED')),
  created_by_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (sample_id, branch_no)
);
CREATE INDEX IF NOT EXISTS sample_branches_sample ON sample_branches(sample_id);

CREATE TABLE IF NOT EXISTS sample_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  sample_id uuid NOT NULL REFERENCES sample_requests(id),
  stage text NOT NULL CHECK (stage IN ('TECH_REVIEW','COSTING','PRICING','TRIAL','QC','CUSTOMER_FOLLOWUP','OTHER')),
  title text NOT NULL,
  assignee_user_id uuid,
  state text NOT NULL DEFAULT 'PENDING_RECEIPT' CHECK (state IN ('PENDING_RECEIPT','IN_PROGRESS','COMPLETED','NEEDS_REVISION','ON_HOLD','NOT_REQUIRED')),
  note text,
  due_date date,
  received_at timestamptz,
  completed_at timestamptz,
  created_by_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS sample_tasks_assignee ON sample_tasks(company_id, assignee_user_id, state);
CREATE INDEX IF NOT EXISTS sample_tasks_sample ON sample_tasks(sample_id);
