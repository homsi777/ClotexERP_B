-- إرساليات القص: وثيقة واحدة تجمع عدة خامات مقصوصة لنفس الزبون، تُسعَّر من داخلها (بالمجموعة كفاتورة البيع)
-- وتنتج فاتورة بيع واحدة. سجل القص (fabric_roll_cuts) يبقى بلا تسعير ويرتبط بالإرسالية.
CREATE TABLE IF NOT EXISTS roll_cut_dispatches (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id          uuid        NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  dispatch_no         text        NOT NULL,
  customer_id         uuid        NOT NULL REFERENCES customers(id),
  warehouse_id        uuid        REFERENCES warehouses(id),
  currency_code       text        NOT NULL DEFAULT 'USD',
  notes               text,
  status              text        NOT NULL DEFAULT 'UNPRICED' CHECK (status IN ('UNPRICED', 'PRICED')),
  sales_invoice_id    uuid        REFERENCES sales_invoices(id),
  sales_invoice_no    text,
  created_by_user_id  uuid        REFERENCES users(id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  priced_at           timestamptz,
  priced_by_user_id   uuid        REFERENCES users(id),
  CONSTRAINT uq_roll_cut_dispatch_no UNIQUE (company_id, dispatch_no)
);
CREATE INDEX IF NOT EXISTS idx_roll_cut_dispatches_company_date ON roll_cut_dispatches(company_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_roll_cut_dispatches_customer ON roll_cut_dispatches(company_id, customer_id);

ALTER TABLE fabric_roll_cuts ADD COLUMN IF NOT EXISTS dispatch_id uuid REFERENCES roll_cut_dispatches(id);
CREATE INDEX IF NOT EXISTS idx_fabric_roll_cuts_dispatch ON fabric_roll_cuts(dispatch_id) WHERE dispatch_id IS NOT NULL;

-- إرسالية مسعَّرة = فاتورة بيع واحدة بعدة سطور، فيحمل أكثر من قص نفس الفاتورة.
-- الضمان ضد التكرار يبقى لكل قطعة مقصوصة (قص واحد لكل قطعة على الفاتورة).
ALTER TABLE fabric_roll_cuts DROP CONSTRAINT IF EXISTS uq_roll_cut_per_invoice;
ALTER TABLE fabric_roll_cuts ADD CONSTRAINT uq_roll_cut_per_invoice_piece UNIQUE (company_id, sales_invoice_id, cut_piece_roll_id);
