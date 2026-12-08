-- فصل شجرتي التصنيفات (خام/جاهز): عمود المرحلة على fabric_categories.
-- NULL = تصنيف مشترك/قديم يظهر بالشجرتين إلى أن يُصنَّف. لا حذف ولا تغيير بالأسماء/الأكواد.
ALTER TABLE fabric_categories ADD COLUMN IF NOT EXISTS fabric_stage text;
ALTER TABLE fabric_categories ADD CONSTRAINT fabric_categories_stage_chk CHECK (fabric_stage IS NULL OR fabric_stage IN ('RAW', 'FINISHED'));
CREATE INDEX IF NOT EXISTS idx_fabric_categories_stage ON fabric_categories(company_id, fabric_stage);

-- اشتقاق أولي بلا مخاطرة: اسم خامة (مستوى 1) كل خاماته النشطة المطابقة بالاسم من مرحلة واحدة محددة ⇒ هو وفروعه بتلك المرحلة.
-- المختلط أو غير المحدد المرحلة (سوريا/تركيا وغيرها) يبقى NULL كما هو.
WITH RECURSIVE root_stage AS (
  SELECT c.id,
         CASE WHEN count(DISTINCT i.fabric_stage) = 1 AND bool_and(i.fabric_stage IS NOT NULL) THEN min(i.fabric_stage) END AS st
  FROM fabric_categories c
  JOIN fabric_items i ON i.company_id = c.company_id AND i.is_active = true
                     AND lower(trim(i.name)) = lower(trim(c.name))
  WHERE c.parent_id IS NULL
  GROUP BY c.id
), tree AS (
  SELECT id, id AS root_id FROM fabric_categories WHERE parent_id IS NULL
  UNION ALL
  SELECT ch.id, t.root_id FROM fabric_categories ch JOIN tree t ON ch.parent_id = t.id
)
UPDATE fabric_categories fc SET fabric_stage = rs.st
FROM tree t JOIN root_stage rs ON rs.id = t.root_id
WHERE fc.id = t.id AND rs.st IS NOT NULL AND fc.fabric_stage IS NULL;
