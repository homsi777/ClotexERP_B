-- سجل تواصل مستقل لكل عينة (قرار بشير 2026-12-11). إضافي فقط: append-only (لا تعديل ولا حذف).
-- sample_requests.follow_up_date يبقى «موعد المتابعة القادم الحالي»؛ كل تغيير له يُسجَّل هنا مع السابق.
CREATE TABLE IF NOT EXISTS sample_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  sample_id uuid NOT NULL REFERENCES sample_requests(id),
  kind text NOT NULL DEFAULT 'CONTACT' CHECK (kind IN ('CONTACT','RESCHEDULE')),
  contacted_on date NOT NULL DEFAULT current_date,
  contact_user_id uuid REFERENCES users(id),
  channel text CHECK (channel IN ('PHONE','WHATSAPP','VISIT','EMAIL','OTHER')),
  outcome text CHECK (outcome IN ('APPROVED','REJECTED','REVISION','NO_RESPONSE','INQUIRY','OTHER')),
  note text,
  previous_follow_up_date date,
  next_follow_up_date date,
  version_id uuid REFERENCES sample_versions(id),
  order_id uuid REFERENCES customer_orders(id),
  created_by_user_id uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (kind <> 'CONTACT' OR outcome IS NOT NULL),
  CHECK (kind <> 'RESCHEDULE' OR next_follow_up_date IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS sample_contacts_sample ON sample_contacts(sample_id, created_at DESC);
CREATE INDEX IF NOT EXISTS sample_contacts_company_user ON sample_contacts(company_id, contact_user_id);

-- تعيين تلقائي لمسؤول تنبيه مركز التنبيهات (لا يُستبدل إن عيّنه المدير يدوياً)
-- (لا تغيير بنيوي: alert_states.assignee_user_id موجود مسبقاً)
