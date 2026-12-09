-- 241: الشركاء والتمويل — حسابات جارية للشركاء/الإدارة/جهات التمويل مبنيّة على دفتر اليومية الحالي (بلا قيود موازية).
-- إضافي فقط: لا يعدّل أي حساب أو قيد أو سند قائم. الأرصدة تُستمد من قيود journal_lines المرحّلة (party_type='PARTNER').

CREATE TABLE IF NOT EXISTS partner_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  code text NOT NULL,
  name text NOT NULL,
  -- PARTNER = شريك/مالك، MANAGEMENT = جاري الإدارة (حساب شخصي)، FINANCER = جهة تمويل
  kind text NOT NULL CHECK (kind IN ('PARTNER','MANAGEMENT','FINANCER')),
  -- طبيعة الرصيد محاسبياً: EQUITY_CURRENT = جاري شركاء (حقوق ملكية)، MANAGEMENT_CURRENT = جاري إدارة (خصوم)، LOAN = تمويلات وقروض (خصوم)
  classification text NOT NULL CHECK (classification IN ('EQUITY_CURRENT','MANAGEMENT_CURRENT','LOAN')),
  gl_account_id uuid NOT NULL REFERENCES gl_accounts(id),
  phone text,
  ownership_percent numeric(6,3) CHECK (ownership_percent IS NULL OR (ownership_percent >= 0 AND ownership_percent <= 100)),
  notes text,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, code)
);
CREATE UNIQUE INDEX IF NOT EXISTS partner_accounts_name_uq ON partner_accounts (company_id, kind, lower(btrim(name)));
CREATE INDEX IF NOT EXISTS partner_accounts_company_kind ON partner_accounts (company_id, kind, is_active);

-- حركات بلا خزينة (افتتاحي، مصروف شركة دفعه الشريك، تحويل بين شركاء، أرباح، تسوية): مسودة ← اعتماد (يرحِّل قيداً) ← إلغاء (يعكس القيد)
CREATE TABLE IF NOT EXISTS partner_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  txn_no text NOT NULL,
  txn_type text NOT NULL CHECK (txn_type IN ('OPENING','COMPANY_EXPENSE_BY_PARTNER','TRANSFER','PROFIT_ALLOCATION','ADJUSTMENT')),
  partner_id uuid NOT NULL REFERENCES partner_accounts(id),
  counter_partner_id uuid REFERENCES partner_accounts(id),
  counter_gl_account_id uuid REFERENCES gl_accounts(id),
  -- CREDIT = دائن للشريك (له مبلغ عند الشركة)، DEBIT = مدين على الشريك
  direction text NOT NULL CHECK (direction IN ('CREDIT','DEBIT')),
  amount numeric(18,2) NOT NULL CHECK (amount > 0),
  currency_code text NOT NULL REFERENCES currencies(code),
  txn_date date NOT NULL,
  description text,
  reference_no text,
  decision_ref text,
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','POSTED','CANCELLED')),
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  approved_by uuid REFERENCES users(id) ON DELETE SET NULL,
  approved_at timestamptz,
  cancelled_by uuid REFERENCES users(id) ON DELETE SET NULL,
  cancelled_at timestamptz,
  cancel_reason text,
  UNIQUE (company_id, txn_no)
);
CREATE INDEX IF NOT EXISTS partner_txn_partner ON partner_transactions (company_id, partner_id, status);

-- توسيع أنواع الطرف ليشمل حساب شريك (قيود اللائحة فقط؛ لا تُمَسّ بيانات قائمة)
ALTER TABLE vouchers DROP CONSTRAINT IF EXISTS vouchers_party_type_chk;
ALTER TABLE vouchers ADD CONSTRAINT vouchers_party_type_chk CHECK (
  party_type IS NULL OR party_type IN ('CUSTOMER','SUPPLIER','EMPLOYEE','OTHER','PARTNER')
);
ALTER TABLE journal_lines DROP CONSTRAINT IF EXISTS journal_lines_party_chk;
ALTER TABLE journal_lines ADD CONSTRAINT journal_lines_party_chk CHECK (
  party_type IS NULL OR party_type IN ('CUSTOMER','SUPPLIER','EMPLOYEE','OTHER','PARTNER')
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
  'EXTERNAL_COMPENSATION', 'EXTERNAL_COMPENSATION_REVERSAL',
  'PARTNER_TXN', 'PARTNER_TXN_REVERSAL'
));
