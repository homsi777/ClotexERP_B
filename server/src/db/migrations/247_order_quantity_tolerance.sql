-- سماحية الكميات: الأولوية للبند ثم الطلبية ثم العميل ثم صفر. نسبة مئوية تقبل الزيادة فوق المطلوب (قبول أتواب كاملة دون قص).
ALTER TABLE customers ADD COLUMN IF NOT EXISTS order_tolerance_pct numeric(5,2) CHECK (order_tolerance_pct IS NULL OR (order_tolerance_pct >= 0 AND order_tolerance_pct <= 50));
ALTER TABLE customer_orders ADD COLUMN IF NOT EXISTS tolerance_pct numeric(5,2) CHECK (tolerance_pct IS NULL OR (tolerance_pct >= 0 AND tolerance_pct <= 50));
ALTER TABLE customer_order_line_tracking ADD COLUMN IF NOT EXISTS tolerance_pct numeric(5,2) CHECK (tolerance_pct IS NULL OR (tolerance_pct >= 0 AND tolerance_pct <= 50));
-- إغلاق المتبقي البسيط ضمن السماحية: السبب والمستخدم والوقت
ALTER TABLE customer_order_line_tracking ADD COLUMN IF NOT EXISTS closed_remainder_reason text;
ALTER TABLE customer_order_line_tracking ADD COLUMN IF NOT EXISTS closed_remainder_by uuid REFERENCES users(id);
ALTER TABLE customer_order_line_tracking ADD COLUMN IF NOT EXISTS closed_remainder_at timestamptz;
