-- المرحلة (خام/جاهز) جزء من هوية الخامة: عمود اختياري بلا تعبئة تلقائية لأي بيانات قائمة.
ALTER TABLE fabric_items ADD COLUMN IF NOT EXISTS fabric_stage text;
DO $$ BEGIN
  ALTER TABLE fabric_items ADD CONSTRAINT fabric_items_fabric_stage_chk CHECK (fabric_stage IS NULL OR fabric_stage IN ('RAW','FINISHED'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS idx_fabric_items_company_stage ON fabric_items(company_id, fabric_stage);
