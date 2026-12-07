-- حارس تعارض التصنيف (مرحلة أولى غير مدمِّرة): يمنع فقط إنشاء ارتباط (خامة، لون) *جديد* يخالف قاعدة
-- «لكل لون كود واحد ولكل كود لون اسم واحد» داخل الخامة نفسها. لا يفحص الارتباطات الموجودة أصلاً،
-- فلا يتعطل أي مخزون قديم (سوريا/تركيا). عمليات التصنيف المسجَّلة تتجاوزه عبر app.taxonomy_bulk.
CREATE OR REPLACE FUNCTION fabric_rolls_classification_guard() RETURNS trigger AS $$
DECLARE
  nn text; nc text; found_name text; found_code text;
BEGIN
  IF NEW.color_id IS NULL THEN RETURN NEW; END IF;
  IF coalesce(current_setting('app.taxonomy_bulk', true), '') = 'on' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.item_id IS NOT DISTINCT FROM OLD.item_id AND NEW.color_id IS NOT DISTINCT FROM OLD.color_id THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM fabric_rolls r WHERE r.item_id = NEW.item_id AND r.color_id = NEW.color_id AND r.id <> NEW.id) THEN
    RETURN NEW; -- الارتباط موجود أصلاً بهذه الخامة
  END IF;
  SELECT lower(btrim(coalesce(nullif(name_ar, ''), name_tr, ''))),
         lower(btrim(coalesce(nullif(color_code, ''), nullif(supplier_color_code, ''), '')))
    INTO nn, nc FROM fabric_colors WHERE id = NEW.color_id;
  IF coalesce(nn, '') = '' OR coalesce(nc, '') = '' THEN RETURN NEW; END IF;
  SELECT coalesce(nullif(c.name_ar, ''), c.name_tr), coalesce(nullif(c.color_code, ''), c.supplier_color_code)
    INTO found_name, found_code
    FROM fabric_rolls r JOIN fabric_colors c ON c.id = r.color_id
   WHERE r.item_id = NEW.item_id AND r.company_id = NEW.company_id AND r.id <> NEW.id AND r.color_id <> NEW.color_id
     AND (
       (lower(btrim(coalesce(nullif(c.name_ar, ''), c.name_tr, ''))) = nn
         AND lower(btrim(coalesce(nullif(c.color_code, ''), nullif(c.supplier_color_code, ''), ''))) NOT IN ('', nc))
       OR
       (lower(btrim(coalesce(nullif(c.color_code, ''), nullif(c.supplier_color_code, ''), ''))) = nc
         AND lower(btrim(coalesce(nullif(c.name_ar, ''), c.name_tr, ''))) NOT IN ('', nn))
     )
   LIMIT 1;
  IF found_name IS NOT NULL THEN
    RAISE EXCEPTION 'تعارض تصنيف: اللون «% / %» يخالف اللون «% / %» المستخدم ضمن هذه الخامة (لكل لون كود واحد، ولكل كود لون اسم واحد)',
      nn, nc, found_name, found_code USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_fabric_rolls_classification_guard ON fabric_rolls;
CREATE TRIGGER trg_fabric_rolls_classification_guard
  BEFORE INSERT OR UPDATE OF item_id, color_id ON fabric_rolls
  FOR EACH ROW EXECUTE FUNCTION fabric_rolls_classification_guard();
