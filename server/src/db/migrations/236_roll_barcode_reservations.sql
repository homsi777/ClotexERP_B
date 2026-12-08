-- حجز الباركود المقترح (next-barcode) لمدة قصيرة: جهازان لا يُعرض عليهما الرقم نفسه قبل الحفظ.
-- لا يغيّر أي باركود موجود. الحجز ينتهي تلقائياً (30 دقيقة) أو عند وجود توب بالباركود.
CREATE TABLE IF NOT EXISTS roll_barcode_reservations (
  company_id  uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  barcode     text NOT NULL,
  reserved_by uuid,
  reserved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, barcode)
);

-- حماية قاعدة البيانات الإضافية: لا يُقبل باركودان يختلفان بالمسافات/حالة الأحرف فقط.
-- (فُحص الإنتاج قبل التطبيق: لا توجد تكرارات مُطبَّعة، فلا يتغير شيء من البيانات.)
CREATE UNIQUE INDEX IF NOT EXISTS uq_fabric_rolls_barcode_normalized
  ON fabric_rolls (company_id, upper(btrim(barcode)));
