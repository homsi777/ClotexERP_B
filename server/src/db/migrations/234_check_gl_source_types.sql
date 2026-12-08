-- إصلاح: قيود إيداع وإرجاع الشيكات العادية (CHECK_DEPOSIT / CHECK_RETURN) كانت تسقط على قيد journal_entries_source_chk
-- لأن القائمة (آخرها 233) لا تتضمنهما. نبقي القائمة كما هي ونضيف النوعين فقط. لا تغيير على بيانات موجودة.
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
  'CHECK_DEPOSIT', 'CHECK_RETURN'
));

-- قيد واحد فقط لكل شيك لكل نوع (لا تكرار إيداع/ارتجاع حتى مع التزامن).
CREATE UNIQUE INDEX IF NOT EXISTS idx_journal_entries_check_source
  ON journal_entries(company_id, source_type, source_id)
  WHERE source_id IS NOT NULL AND source_type IN ('CHECK_DEPOSIT', 'CHECK_RETURN');
