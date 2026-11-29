-- جرد المخزن: جلسة جرد لمستودع، ومسح الأتواب (يُعلَّم التوب «مجرود»). لا يغيّر أي رصيد مخزون.
CREATE TABLE IF NOT EXISTS stocktake_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  session_no text NOT NULL,
  warehouse_id uuid NOT NULL REFERENCES warehouses(id),
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','CLOSED')),
  notes text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  closed_by uuid,
  UNIQUE (company_id, session_no)
);

CREATE TABLE IF NOT EXISTS stocktake_scans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES stocktake_sessions(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES companies(id),
  barcode text NOT NULL,
  roll_id uuid REFERENCES fabric_rolls(id),
  -- COUNTED: توب من هذا المستودع وموجود بالنظام | OTHER_WAREHOUSE: مسجّل بمستودع آخر | NOT_IN_STOCK: خرج من المخزون | UNKNOWN: باركود غير معروف
  result text NOT NULL CHECK (result IN ('COUNTED','OTHER_WAREHOUSE','NOT_IN_STOCK','UNKNOWN')),
  scanned_by uuid,
  scanned_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_stocktake_scan_barcode ON stocktake_scans (session_id, barcode);
CREATE INDEX IF NOT EXISTS idx_stocktake_scans_session ON stocktake_scans (session_id, result);
CREATE INDEX IF NOT EXISTS idx_stocktake_sessions_company ON stocktake_sessions (company_id, created_at DESC);
