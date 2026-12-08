-- شيكات افتتاحية: شيكات مستلمة بالنظام السابق تُسجَّل لمتابعة تحصيلها دون تكرار أثرها المحاسبي.
-- التسجيل نفسه لا يؤثر على رصيد العميل أو الصندوق أو البنك أو GL (يظهر فقط بسجل الشيكات وتقارير الاستحقاق).
-- check_kind: NORMAL (الافتراضي — سلوك الشيكات الحالية دون أي تغيير) | OPENING.
-- opening_pre_deducted: إلزامي للافتتاحي فقط — هل قيمة الشيك مخصومة مسبقاً من رصيد العميل المستورد؟
ALTER TABLE checks ADD COLUMN IF NOT EXISTS check_kind text NOT NULL DEFAULT 'NORMAL';
ALTER TABLE checks ADD COLUMN IF NOT EXISTS opening_pre_deducted boolean;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'checks_kind_chk') THEN
    ALTER TABLE checks ADD CONSTRAINT checks_kind_chk CHECK (
      (check_kind = 'NORMAL' AND opening_pre_deducted IS NULL)
      OR (check_kind = 'OPENING' AND opening_pre_deducted IS NOT NULL AND party_type = 'CUSTOMER' AND party_id IS NOT NULL)
    );
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_checks_kind ON checks(company_id, check_kind) WHERE check_kind <> 'NORMAL';

-- أنواع قيود جديدة للشيكات الافتتاحية (القائمة الحالية كما هي + النوعان الجديدان).
ALTER TABLE journal_entries DROP CONSTRAINT IF EXISTS journal_entries_source_chk;
ALTER TABLE journal_entries ADD CONSTRAINT journal_entries_source_chk CHECK (source_type IN (
  'VOUCHER', 'VOUCHER_REVERSAL', 'RETURN_INVOICE', 'RETURN_INVOICE_REVERSAL',
  'PAYROLL_ACCRUAL', 'PAYROLL_PAYMENT', 'PAYROLL_REVERSAL', 'MANUAL', 'OPENING', 'SYSTEM',
  'SALES_INVOICE', 'SALES_INVOICE_REVERSAL',
  'PURCHASE_INVOICE', 'PURCHASE_INVOICE_REVERSAL',
  'CUSTOMER_DISCOUNT', 'CUSTOMER_DISCOUNT_REVERSAL',
  'OPERATING_EXPENSE', 'OPERATING_EXPENSE_REVERSAL',
  'EXTERNAL_JOB_FEE', 'EXTERNAL_JOB_FEE_REVERSAL',
  'OPENING_CHECK_DEPOSIT', 'OPENING_CHECK_RETURN'
));
