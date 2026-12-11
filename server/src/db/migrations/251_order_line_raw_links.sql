-- ربط اختياري لأتواب الخام ببند طلبية للمتابعة فقط: لا حجز ولا حركة مخزون ولا قيد، ولا يغيّر طريقة عمل مسؤول الخام.
-- توب واحد يُربط ببند واحد فعّال (لمنع احتساب الكمية مرتين). الخام المربوط ليس جاهزاً للتسليم.
CREATE TABLE order_line_raw_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  order_id uuid NOT NULL REFERENCES customer_orders(id) ON DELETE CASCADE,
  line_id uuid NOT NULL REFERENCES customer_order_lines(id) ON DELETE CASCADE,
  roll_id uuid NOT NULL REFERENCES fabric_rolls(id),
  note text,
  linked_by uuid REFERENCES users(id),
  linked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  unlinked_at timestamptz,
  unlinked_by uuid REFERENCES users(id)
);
CREATE UNIQUE INDEX order_line_raw_links_active_roll ON order_line_raw_links(company_id, roll_id) WHERE unlinked_at IS NULL;
CREATE INDEX order_line_raw_links_line ON order_line_raw_links(line_id) WHERE unlinked_at IS NULL;
