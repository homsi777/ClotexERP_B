-- حالة متابعة المرش فوق حالة الطلبية القائمة (status لا يُمسّ: كل منطق الفواتير/الحجز/التسليم يعتمد عليه).
-- murash_state: بانتظار مراجعة المرش / قيد المتابعة / معلقة / مغلقة باتفاق. الجاهزية والتسليم الجزئي تُشتق من الكميات.
ALTER TABLE customer_orders
  ADD COLUMN IF NOT EXISTS murash_state text CHECK (murash_state IN ('AWAITING_REVIEW','IN_FOLLOWUP','ON_HOLD','CLOSED_AGREED')),
  ADD COLUMN IF NOT EXISTS delivery_mode text NOT NULL DEFAULT 'PARTIAL_OK' CHECK (delivery_mode IN ('PARTIAL_OK','FULL_ONLY')),
  ADD COLUMN IF NOT EXISTS order_priority text NOT NULL DEFAULT 'NORMAL' CHECK (order_priority IN ('LOW','NORMAL','HIGH','URGENT')),
  ADD COLUMN IF NOT EXISTS murash_reason text,
  ADD COLUMN IF NOT EXISTS murash_state_at timestamptz,
  ADD COLUMN IF NOT EXISTS murash_state_by uuid REFERENCES users(id);
CREATE INDEX IF NOT EXISTS customer_orders_murash_state ON customer_orders(company_id, murash_state) WHERE murash_state IS NOT NULL;
-- الطلبيات المؤكدة الموجودة اليوم تبقى بلا حالة مرش (لا تظهر كأنها بانتظار مراجعة): لا تغيير على البيانات القائمة.
