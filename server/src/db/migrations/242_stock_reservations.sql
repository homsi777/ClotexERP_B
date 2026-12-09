-- إدارة حجوزات البضاعة: ترويسة حجز مستقلة فوق قفل الأتواب الحالي (inventory_roll_reservations).
-- لا كمية موازية: كل حجز يملك أتواباً فعلية، والتوب المحجوز يبقى status='RESERVED' كما هو اليوم.
-- لا يغيّر أي حجز أو فاتورة موجودة؛ الحجوزات القديمة (مسودات البيع وحجز سطور الأوردر) تُعرض في الشاشة كما هي.

ALTER TABLE inventory_roll_reservations DROP CONSTRAINT IF EXISTS inventory_roll_reservations_reference_type_check;
ALTER TABLE inventory_roll_reservations ADD CONSTRAINT inventory_roll_reservations_reference_type_check
  CHECK (reference_type IN ('DRAFT_SALE','CUSTOMER_ORDER_LINE','STOCK_RESERVATION'));

CREATE TABLE stock_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  reservation_no text NOT NULL,
  customer_id uuid NOT NULL REFERENCES customers(id),
  customer_order_id uuid REFERENCES customer_orders(id),
  external_ref text,
  warehouse_id uuid REFERENCES warehouses(id),
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN
    ('DRAFT','RESERVED','PENDING_PRICING','IN_PROCESS','RETURNED','PARTIALLY_SOLD','SOLD','CANCELLED')),
  expires_on date,
  notes text,
  sales_invoice_id uuid REFERENCES sales_invoices(id),
  sent_to_accounting_at timestamptz,
  sent_to_accounting_by uuid REFERENCES users(id),
  cancel_reason text,
  created_by_user_id uuid REFERENCES users(id),
  updated_by_user_id uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (company_id, reservation_no)
);
CREATE INDEX stock_reservations_company_status ON stock_reservations(company_id, status);
CREATE INDEX stock_reservations_customer ON stock_reservations(company_id, customer_id);
CREATE INDEX stock_reservations_order ON stock_reservations(company_id, customer_order_id) WHERE customer_order_id IS NOT NULL;

CREATE TABLE stock_reservation_rolls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  reservation_id uuid NOT NULL REFERENCES stock_reservations(id),
  roll_id uuid NOT NULL REFERENCES fabric_rolls(id),
  seq integer NOT NULL,
  order_line_id uuid REFERENCES customer_order_lines(id),
  added_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  added_by_user_id uuid REFERENCES users(id),
  removed_at timestamptz,
  removed_by_user_id uuid REFERENCES users(id),
  sold_at timestamptz
);
CREATE UNIQUE INDEX stock_reservation_rolls_active ON stock_reservation_rolls(reservation_id, roll_id) WHERE removed_at IS NULL;
CREATE INDEX stock_reservation_rolls_roll ON stock_reservation_rolls(company_id, roll_id);

CREATE TABLE stock_reservation_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  reservation_id uuid NOT NULL REFERENCES stock_reservations(id),
  event_type text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  user_id uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX stock_reservation_events_res ON stock_reservation_events(reservation_id, created_at);

CREATE TABLE stock_reservation_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  reservation_id uuid NOT NULL REFERENCES stock_reservations(id),
  body text NOT NULL,
  user_id uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX stock_reservation_notes_res ON stock_reservation_notes(reservation_id, created_at);
