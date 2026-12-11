-- إثبات تسليم مستقل عن الفاتورة (متابعة فقط): لا يحرّك مخزوناً ولا قيوداً محاسبية.
-- الكمية بالوحدة القانونية للبند (متر أو كغ). الإلغاء بسبب بدل الحذف.
CREATE TABLE IF NOT EXISTS customer_order_delivery_confirmations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  order_id uuid NOT NULL,
  line_id uuid NOT NULL REFERENCES customer_order_lines(id),
  qty numeric(14,3) NOT NULL CHECK (qty > 0),
  delivered_on date NOT NULL DEFAULT current_date,
  note text,
  confirmed_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  voided_at timestamptz,
  voided_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  void_reason text,
  CONSTRAINT order_delivery_void_reason CHECK (voided_at IS NULL OR coalesce(btrim(void_reason),'') <> '')
);
CREATE INDEX IF NOT EXISTS idx_order_delivery_conf_line ON customer_order_delivery_confirmations(company_id, line_id) WHERE voided_at IS NULL;
