-- مرتجع عملية إدخال الخامة: خياران — ربط بفاتورة بيع أصلية داخل البرنامج، أو فاتورة خارجية (رقم مرجعي اختياري).
-- عمودان اختياريان؛ لا يغيّران العمليات السابقة.
ALTER TABLE intake_operations ADD COLUMN IF NOT EXISTS original_sales_invoice_id uuid REFERENCES sales_invoices(id);
ALTER TABLE intake_operations ADD COLUMN IF NOT EXISTS external_invoice_no text;
DO $$ BEGIN
  ALTER TABLE intake_operations ADD CONSTRAINT intake_operations_return_source_chk
    CHECK (original_sales_invoice_id IS NULL OR external_invoice_no IS NULL);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
