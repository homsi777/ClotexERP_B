-- 223: سجل الأرصدة الافتتاحية الموحّد (عملاء/موردون/صناديق وبنوك/مخزون/حسابات GL).
-- إضافي بحت: لا يمسّ أي رصيد أو قيد قائم. كل رصيد افتتاحي فعّال واحد لكل (جهة، عملة).
-- التصحيح = إلغاء (قيد عكسي) ثم إدخال جديد، مع بقاء السجل السابق للتدقيق.

CREATE TABLE IF NOT EXISTS opening_balances (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  kind             text NOT NULL CHECK (kind IN ('CUSTOMER','SUPPLIER','CASHBOX','GL_ACCOUNT','INVENTORY')),
  -- معرّف الجهة: عميل/مورد/صندوق/حساب GL/مستودع (للمخزون)
  subject_id       uuid NOT NULL,
  currency_code    text NOT NULL,
  amount           numeric(18,2) NOT NULL CHECK (amount > 0),
  -- DEBIT = مدين على الجهة (له علينا/عليه لنا حسب النوع)، CREDIT = دائن
  side             text NOT NULL CHECK (side IN ('DEBIT','CREDIT')),
  as_of_date       date NOT NULL,
  journal_entry_id uuid REFERENCES journal_entries(id) ON DELETE SET NULL,
  status           text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','VOIDED')),
  notes            text,
  created_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  voided_at        timestamptz,
  voided_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  void_reason      text,
  void_entry_id    uuid REFERENCES journal_entries(id) ON DELETE SET NULL
);

-- منع تكرار الرصيد الافتتاحي الفعّال لكل جهة ولكل عملة
CREATE UNIQUE INDEX IF NOT EXISTS uq_opening_balances_active
  ON opening_balances (company_id, kind, subject_id, currency_code) WHERE status = 'ACTIVE';
CREATE INDEX IF NOT EXISTS idx_opening_balances_company ON opening_balances (company_id, kind, status);

-- علامة التقييم المحاسبي للمخزون الافتتاحي لكل رول: رول واحد لا يُقيَّم مرتين
ALTER TABLE fabric_rolls ADD COLUMN IF NOT EXISTS opening_balance_id uuid REFERENCES opening_balances(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_rolls_opening_balance ON fabric_rolls (opening_balance_id) WHERE opening_balance_id IS NOT NULL;
