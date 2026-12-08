-- 239: إعادة إرسال أتواب لجهة المصنعية (إعادة تحضير/تبديل/مدفوعة) + تعويضات المصابغ بقيمة يدخلها المستخدم ويعتمدها المحاسب/المدير.
-- إضافي فقط. لا يُحتسب شيء تلقائياً: النوع والتعويض باختيار المستخدم.

ALTER TABLE external_jobs ADD COLUMN IF NOT EXISTS rework_kind text;
ALTER TABLE external_jobs ADD COLUMN IF NOT EXISTS rework_reason text;
ALTER TABLE external_jobs DROP CONSTRAINT IF EXISTS external_jobs_rework_kind_chk;
ALTER TABLE external_jobs ADD CONSTRAINT external_jobs_rework_kind_chk CHECK (
  rework_kind IS NULL OR (rework_kind IN ('FREE_REDO','REPLACEMENT','PAID_REDO') AND previous_job_id IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS external_job_compensations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  comp_no text NOT NULL,
  supplier_id uuid NOT NULL REFERENCES suppliers(id),
  job_id uuid NOT NULL REFERENCES external_jobs(id),
  basis text NOT NULL CHECK (basis IN ('COST','AGREED')),
  coverage text NOT NULL CHECK (coverage IN ('FULL','PARTIAL')),
  amount numeric(18,4) NOT NULL CHECK (amount > 0),
  currency_code text NOT NULL REFERENCES currencies(code),
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'PROPOSED' CHECK (status IN ('PROPOSED','APPROVED','REJECTED','CANCELLED')),
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid REFERENCES users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  decision_note text,
  UNIQUE (company_id, comp_no)
);
CREATE INDEX IF NOT EXISTS ext_comp_supplier ON external_job_compensations(company_id, supplier_id, status);
CREATE TABLE IF NOT EXISTS external_job_compensation_rolls (
  compensation_id uuid NOT NULL REFERENCES external_job_compensations(id) ON DELETE CASCADE,
  roll_id uuid NOT NULL REFERENCES fabric_rolls(id),
  cost_snapshot numeric(18,4),
  cost_currency text,
  PRIMARY KEY (compensation_id, roll_id)
);

ALTER TABLE journal_entries DROP CONSTRAINT IF EXISTS journal_entries_source_chk;
ALTER TABLE journal_entries ADD CONSTRAINT journal_entries_source_chk CHECK (source_type IN (
  'VOUCHER', 'VOUCHER_REVERSAL', 'RETURN_INVOICE', 'RETURN_INVOICE_REVERSAL',
  'PAYROLL_ACCRUAL', 'PAYROLL_PAYMENT', 'PAYROLL_REVERSAL', 'MANUAL', 'OPENING', 'SYSTEM',
  'SALES_INVOICE', 'SALES_INVOICE_REVERSAL',
  'PURCHASE_INVOICE', 'PURCHASE_INVOICE_REVERSAL',
  'CUSTOMER_DISCOUNT', 'CUSTOMER_DISCOUNT_REVERSAL',
  'OPERATING_EXPENSE', 'OPERATING_EXPENSE_REVERSAL',
  'EXTERNAL_JOB_FEE', 'EXTERNAL_JOB_FEE_REVERSAL',
  'OPENING_CHECK_DEPOSIT', 'OPENING_CHECK_RETURN',
  'CHECK_DEPOSIT', 'CHECK_RETURN',
  'EXTERNAL_COMPENSATION', 'EXTERNAL_COMPENSATION_REVERSAL'
));
