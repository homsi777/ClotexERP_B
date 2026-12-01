-- التكلفة الإدارية الافتراضية للأتواب الجديدة + سعر الصرف التحليلي. كله إداري سرّي للمالك:
-- لا قيود محاسبية، ولا مساس بكميات الأتواب أو حالتها أو unit_cost الرسمي، ولا يظهر لمسؤول المخزون (الجداول لا تُقرأ إلا من خدمة التكلفة الإدارية).

-- 1) أسعار الصرف التحليلية (للمقارنة الإدارية فقط): سجل append-only بالتاريخ والمستخدم.
CREATE TABLE IF NOT EXISTS admin_analysis_fx_rates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  currency_code text NOT NULL CHECK (currency_code ~ '^[A-Z]{2,8}$' AND currency_code <> 'USD'),
  units_per_usd numeric(18,6) NOT NULL CHECK (units_per_usd > 0),
  set_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  set_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_admin_analysis_fx_lookup ON admin_analysis_fx_rates(company_id, currency_code, set_at DESC);

-- 2) تثبيت التكلفة عند إدخال التوب: كل توب جديد يحفظ التكلفة الإدارية الافتراضية السارية لحظة إدخاله
--    (لون الخامة ثم الخامة)، أو يرث تكلفة التوب الأصل إن كان قطعة مقصوصة. يعمل على مستوى قاعدة البيانات
--    فلا يمكن تجاوزه من أي مسار إدخال، ولا يظهر لمسؤول المخزون. تغيير الافتراضية لاحقاً لا يمسّ الأتواب القديمة.
CREATE OR REPLACE FUNCTION stamp_admin_cost_on_roll_insert() RETURNS trigger AS $$
BEGIN
  IF NEW.cut_from_roll_id IS NOT NULL THEN
    INSERT INTO admin_cost_rates (company_id, scope, roll_id, unit_cost_per_meter, unit_basis, currency_code, effective_from, note)
    SELECT NEW.company_id, 'ROLL', NEW.id, a.unit_cost_per_meter, a.unit_basis, a.currency_code, clock_timestamp(), 'inherited-from-cut'
      FROM admin_cost_rates a
     WHERE a.company_id = NEW.company_id AND a.scope = 'ROLL' AND a.roll_id = NEW.cut_from_roll_id
     ORDER BY a.effective_from DESC LIMIT 1;
    RETURN NEW;
  END IF;
  INSERT INTO admin_cost_rates (company_id, scope, roll_id, unit_cost_per_meter, unit_basis, currency_code, effective_from, note)
  SELECT NEW.company_id, 'ROLL', NEW.id, a.unit_cost_per_meter, a.unit_basis, a.currency_code, clock_timestamp(), 'default-at-intake'
    FROM admin_cost_rates a
   WHERE a.company_id = NEW.company_id AND a.effective_from <= clock_timestamp()
     AND ((a.scope = 'ITEM_COLOR' AND a.item_id = NEW.item_id AND a.color_id IS NOT DISTINCT FROM NEW.color_id) OR (a.scope = 'ITEM' AND a.item_id = NEW.item_id))
   ORDER BY CASE a.scope WHEN 'ITEM_COLOR' THEN 0 ELSE 1 END, a.effective_from DESC LIMIT 1;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_stamp_admin_cost_on_roll_insert ON fabric_rolls;
CREATE TRIGGER trg_stamp_admin_cost_on_roll_insert AFTER INSERT ON fabric_rolls FOR EACH ROW EXECUTE FUNCTION stamp_admin_cost_on_roll_insert();

-- 3) أتواب موجودة تتسعّر اليوم بتكلفة خامة/لون افتراضية (عائمة): تُثبَّت بتكلفتها الحالية ليبقى سلوكها كما هو
--    ولا تتغير تلقائياً مع أي تغيير مستقبلي للافتراضية. لا يُنشأ شيء لتوب بلا تكلفة، ولا تُختلق تكلفة.
INSERT INTO admin_cost_rates (company_id, scope, roll_id, unit_cost_per_meter, unit_basis, currency_code, effective_from, note)
SELECT r.company_id, 'ROLL', r.id, d.unit_cost_per_meter, d.unit_basis, d.currency_code, clock_timestamp(), 'frozen-from-default'
  FROM fabric_rolls r
  JOIN LATERAL (
    SELECT a.unit_cost_per_meter, a.unit_basis, a.currency_code FROM admin_cost_rates a
     WHERE a.company_id = r.company_id AND a.effective_from <= clock_timestamp()
       AND ((a.scope = 'ITEM_COLOR' AND a.item_id = r.item_id AND a.color_id IS NOT DISTINCT FROM r.color_id) OR (a.scope = 'ITEM' AND a.item_id = r.item_id))
     ORDER BY CASE a.scope WHEN 'ITEM_COLOR' THEN 0 ELSE 1 END, a.effective_from DESC LIMIT 1) d ON true
 WHERE NOT EXISTS (SELECT 1 FROM admin_cost_rates x WHERE x.company_id = r.company_id AND x.scope = 'ROLL' AND x.roll_id = r.id);
