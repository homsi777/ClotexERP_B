-- TASK 002 (بشير): نسبة الخيسان المتوقعة % — معلومة داخلية اختيارية تُحفظ مع إرسالية المصنعية للمقارنة عند الاستلام.
-- لا تظهر في كشف الإرسالية ولا في أي مستند مسلَّم للمصبغة، ولا تخصم مخزوناً ولا تُنشئ تسوية مالية.
ALTER TABLE external_jobs ADD COLUMN IF NOT EXISTS expected_shrinkage_percent numeric(5,2)
  CHECK (expected_shrinkage_percent IS NULL OR (expected_shrinkage_percent >= 0 AND expected_shrinkage_percent <= 100));
