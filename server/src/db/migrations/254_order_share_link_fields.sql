-- اختيار المعلومات الظاهرة للعميل عند إنشاء رابط المشاركة (قرار بشير 2026-12-11).
-- المفاتيح: customerName, orderNo, items, quantities, status, expectedDate, prices. غير المذكور = الافتراضي في الخدمة.
ALTER TABLE order_share_links ADD COLUMN IF NOT EXISTS visible_fields jsonb NOT NULL DEFAULT '{}'::jsonb;
