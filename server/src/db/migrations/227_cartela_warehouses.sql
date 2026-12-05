-- ربط مستودعات الأقمشة (الجاهز) بالكارتيلات: المستودعات المرادة فقط تُعتمد لفلترة الكارتيلات وعرض متاح الصنف المربوط.
-- إضافي بحت: جدول جديد؛ لا يغيّر أي مخزون أو كارتيلة. بلا أي صف = لا فلترة افتراضية.
CREATE TABLE IF NOT EXISTS cartela_warehouses (
  company_id   uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  warehouse_id uuid NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, warehouse_id)
);
