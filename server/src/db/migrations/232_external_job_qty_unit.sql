-- وحدة كمية مهمة المصنعية الخارجية: M = أمتار (الافتراضي والسلوك السابق دون تغيير)، KG = كل أتواب المهمة مُدخلة بالوزن.
-- لا تُخلط الوحدتان بمهمة واحدة. الكمية بكل أعمدة *_length_m للمهمة تحمل الكمية بوحدة المهمة (كغ عند KG).
ALTER TABLE external_jobs ADD COLUMN IF NOT EXISTS qty_unit text NOT NULL DEFAULT 'M';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'external_jobs_qty_unit_chk') THEN
    ALTER TABLE external_jobs ADD CONSTRAINT external_jobs_qty_unit_chk CHECK (qty_unit IN ('M','KG'));
  END IF;
END $$;
