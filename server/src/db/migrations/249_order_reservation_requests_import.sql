-- طلبات الحجز من المرش إلى المخزون (فوق نظام الحجوزات الحالي، لا بديل عنه) + مرجع خارجي للطلبيات المستوردة من Excel.
-- الطلب لا يحجز شيئاً: حالته PENDING حتى يحجز المخزن فعلياً (الحالة تُشتق من المحجوز) أو يرفضه بسبب.
CREATE TABLE order_reservation_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  order_id uuid NOT NULL REFERENCES customer_orders(id) ON DELETE CASCADE,
  line_id uuid NOT NULL REFERENCES customer_order_lines(id) ON DELETE CASCADE,
  qty numeric(14,3) NOT NULL CHECK (qty > 0),
  note text,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','REJECTED','CANCELLED','DONE')),
  reject_reason text,
  requested_by uuid REFERENCES users(id),
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  handled_by uuid REFERENCES users(id),
  handled_at timestamptz
);
CREATE INDEX order_reservation_requests_open ON order_reservation_requests(company_id, status, requested_at);
CREATE INDEX order_reservation_requests_line ON order_reservation_requests(line_id);
-- طلب واحد معلّق لكل بند (يمنع تكرار الضغط)
CREATE UNIQUE INDEX order_reservation_requests_one_pending ON order_reservation_requests(line_id) WHERE status = 'PENDING';

ALTER TABLE customer_orders ADD COLUMN IF NOT EXISTS external_ref text;
CREATE UNIQUE INDEX IF NOT EXISTS customer_orders_external_ref ON customer_orders(company_id, external_ref) WHERE external_ref IS NOT NULL;
