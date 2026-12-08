-- كمية التسعير القابلة للتعديل يدوياً لسطر الإرسالية (البضاعة تذهب بوزن/طول وتعود بآخر): NULL = الطول/الوزن الفعلي للتوب.
ALTER TABLE intake_dispatch_slip_lines ADD COLUMN IF NOT EXISTS billable_qty numeric(14,3);
DO $$ BEGIN
  ALTER TABLE intake_dispatch_slip_lines ADD CONSTRAINT intake_dispatch_slip_lines_billable_qty_chk CHECK (billable_qty IS NULL OR billable_qty >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
