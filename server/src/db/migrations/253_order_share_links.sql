-- روابط مشاركة حالة الطلبية (قراءة فقط، بلا تسجيل دخول): الرمز لا يُخزَّن، يُخزَّن بصمته فقط.
CREATE TABLE IF NOT EXISTS order_share_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  order_id uuid NOT NULL,
  token_hash text NOT NULL UNIQUE,
  created_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  revoked_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  last_viewed_at timestamptz,
  view_count integer NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_order_share_links_order ON order_share_links(company_id, order_id);
