-- تصحيح نوع الخدمة محاسبياً أثناء التسعير والفوترة (مصنعيات الاستلام المرحّل من البرنامج القديم خصوصاً).
-- الخدمة المعتمدة تُخزَّن على بند الفوترة فقط؛ لا تُمسّ بيانات الإرسال/الاستلام/المخزون الأصلية.
ALTER TABLE external_service_billing_lines ADD COLUMN IF NOT EXISTS approved_service_id uuid REFERENCES external_job_preparation_types(id);
ALTER TABLE external_service_billing_lines ADD COLUMN IF NOT EXISTS service_changed_by uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE external_service_billing_lines ADD COLUMN IF NOT EXISTS service_changed_at timestamptz;
ALTER TABLE external_service_billing_lines ADD COLUMN IF NOT EXISTS service_change_reason text;

-- سجل رقابي لكل تغيير: الخدمة الأصلية (عند الاستلام) → الجديدة، السبب، المستخدم، التاريخ.
CREATE TABLE IF NOT EXISTS external_service_billing_service_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  billing_line_id uuid NOT NULL REFERENCES external_service_billing_lines(id),
  from_service_id uuid REFERENCES external_job_preparation_types(id),
  from_service_name text NOT NULL,
  to_service_id uuid NOT NULL REFERENCES external_job_preparation_types(id),
  to_service_name text NOT NULL,
  reason text NOT NULL,
  changed_by uuid REFERENCES users(id) ON DELETE SET NULL,
  changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ext_billing_svc_changes_line ON external_service_billing_service_changes(billing_line_id, changed_at DESC);
