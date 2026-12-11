-- مسودة إرسالية المصنعية الخارجية تحجز أتواباً (دون إخراجها من المخزون) كي لا تُستعمل بعملية أخرى.
-- التأكيد يحرر الحجز ثم يُنفَّذ الإرسال؛ إلغاء المسودة يحرر الحجز.
ALTER TABLE inventory_roll_reservations DROP CONSTRAINT IF EXISTS inventory_roll_reservations_reference_type_check;
ALTER TABLE inventory_roll_reservations ADD CONSTRAINT inventory_roll_reservations_reference_type_check
  CHECK (reference_type IN ('DRAFT_SALE','CUSTOMER_ORDER_LINE','STOCK_RESERVATION','EXTERNAL_JOB_DRAFT'));

-- حمولة الإنشاء الأصلية لمسودة المصنعية: تُستعمل عند التأكيد لتنفيذ بقية الخطوات (الخدمات/الربط) كما لو أُرسلت مباشرة.
ALTER TABLE external_jobs ADD COLUMN IF NOT EXISTS draft_payload jsonb;
