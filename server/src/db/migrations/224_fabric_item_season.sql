-- 224: التصنيف الموسمي للخامات (صيفي / شتوي / غير مصنف) — داخلي فقط.
-- خاصية مستقلة على تعريف الخامة (اسم + كود)، وترثها ألوان الخامة وأتوابها عبر item_id. لا تمسّ أكواداً أو باركودات أو أرصدة.
-- إضافي بحت: كل الخامات القديمة تبقى «غير مصنف» (القيمة الافتراضية)، ولا حركات مخزنية ولا قيود عند التغيير.
ALTER TABLE fabric_items ADD COLUMN IF NOT EXISTS season text NOT NULL DEFAULT 'UNCLASSIFIED';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fabric_items_season_check') THEN
    ALTER TABLE fabric_items ADD CONSTRAINT fabric_items_season_check CHECK (season IN ('SUMMER','WINTER','UNCLASSIFIED'));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_fabric_items_season ON fabric_items (company_id, season);
