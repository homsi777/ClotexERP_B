-- دورة عمل الحجز بين المخزن والمحاسبة: ربط مسودة البيع بالحجز + إشعارات داخلية. إضافي فقط.
ALTER TABLE sales_invoices ADD COLUMN IF NOT EXISTS stock_reservation_id uuid REFERENCES stock_reservations(id);
CREATE INDEX IF NOT EXISTS sales_invoices_stock_reservation ON sales_invoices(company_id, stock_reservation_id) WHERE stock_reservation_id IS NOT NULL;

CREATE TABLE stock_reservation_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  reservation_id uuid NOT NULL REFERENCES stock_reservations(id),
  kind text NOT NULL,
  audience text NOT NULL CHECK (audience IN ('ACCOUNTING','USER')),
  target_user_id uuid REFERENCES users(id),
  title text NOT NULL,
  detail text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX stock_reservation_notifications_company ON stock_reservation_notifications(company_id, created_at DESC);
CREATE TABLE stock_reservation_notification_reads (
  notification_id uuid NOT NULL REFERENCES stock_reservation_notifications(id),
  user_id uuid NOT NULL REFERENCES users(id),
  read_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (notification_id, user_id)
);
