-- تطوير الموارد البشرية: هوية وتأمين وجنسية وحساب بنكي، بنية الأجر، سجل تغيّر الأجر المؤرخ، إجازات معتمدة،
-- لقطة كشف الانتظام المجمّدة، خطوة المراجعة، تقسيم الصرف نقداً/بنكاً، وربط أقساط السلف بالمسير.
-- إضافي بحت: أعمدة جديدة بقيم افتراضية، لا حذف ولا تعديل لأي بيانات أو مسيرات قائمة.

-- ───── ملف الموظف ─────
ALTER TABLE payroll_employees ADD COLUMN IF NOT EXISTS national_id text;
ALTER TABLE payroll_employees ADD COLUMN IF NOT EXISTS insurance_no text;
ALTER TABLE payroll_employees ADD COLUMN IF NOT EXISTS nationality text;
-- طريقة القبض: نقداً / تحويل بنكي / تقسيم (الحقل النصي القديم payment_method يبقى كما هو).
ALTER TABLE payroll_employees ADD COLUMN IF NOT EXISTS pay_mode text NOT NULL DEFAULT 'CASH';
ALTER TABLE payroll_employees ADD COLUMN IF NOT EXISTS bank_cashbox_id uuid REFERENCES cashboxes(id) ON DELETE SET NULL;
ALTER TABLE payroll_employees ADD COLUMN IF NOT EXISTS bank_account_no text;
-- عند «تقسيم»: مبلغ التحويل البنكي الشهري الثابت، والباقي نقداً.
ALTER TABLE payroll_employees ADD COLUMN IF NOT EXISTS split_bank_amount numeric(14,2);
-- بنية الأجر: base_salary يبقى «الأجر الشامل». COMPREHENSIVE = يُدخَل الشامل وتُشتق المكوّنات، COMPONENTS = تُدخَل المكوّنات ويُحسب الشامل.
ALTER TABLE payroll_employees ADD COLUMN IF NOT EXISTS wage_mode text NOT NULL DEFAULT 'COMPREHENSIVE';
ALTER TABLE payroll_employees ADD COLUMN IF NOT EXISTS basic_wage numeric(14,2);
ALTER TABLE payroll_employees ADD COLUMN IF NOT EXISTS transport_allowance numeric(14,2) NOT NULL DEFAULT 0;
ALTER TABLE payroll_employees ADD COLUMN IF NOT EXISTS other_allowances numeric(14,2) NOT NULL DEFAULT 0;
ALTER TABLE payroll_employees ADD COLUMN IF NOT EXISTS regularity_incentive numeric(14,2);
ALTER TABLE payroll_employees ADD COLUMN IF NOT EXISTS quality_incentive numeric(14,2);

DO $$ BEGIN
  ALTER TABLE payroll_employees ADD CONSTRAINT payroll_employees_pay_mode_chk CHECK (pay_mode IN ('CASH', 'BANK', 'SPLIT'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE payroll_employees ADD CONSTRAINT payroll_employees_wage_mode_chk CHECK (wage_mode IN ('COMPREHENSIVE', 'COMPONENTS'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ───── سجل تغيّر الأجر المؤرخ (يطوّر الجدول الحالي ولا يستبدله) ─────
ALTER TABLE employee_wage_rule_history ADD COLUMN IF NOT EXISTS change_type text NOT NULL DEFAULT 'OTHER';
ALTER TABLE employee_wage_rule_history ADD COLUMN IF NOT EXISTS previous_wage numeric(14,2);
ALTER TABLE employee_wage_rule_history ADD COLUMN IF NOT EXISTS components jsonb;
-- NULL على صف من نوع زيادة سنوية/تعديل راتب = لم يُطبَّق على الحقل الحالي بعد (تاريخ مستقبلي). الصفوف القديمة نوعها OTHER فلا تُعدّ معلّقة أبداً (لا تعديل على بيانات قائمة).
ALTER TABLE employee_wage_rule_history ADD COLUMN IF NOT EXISTS applied_at timestamptz;
DO $$ BEGIN
  ALTER TABLE employee_wage_rule_history ADD CONSTRAINT employee_wage_rule_history_type_chk
    CHECK (change_type IN ('INITIAL', 'ANNUAL_INCREASE', 'ADJUSTMENT', 'IMPORT', 'OTHER'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ───── الحضور: إجازة معتمدة من المدير المباشر قبل موعدها بيوم على الأقل ─────
ALTER TABLE attendance_daily_records ADD COLUMN IF NOT EXISTS leave_approved_by text;
ALTER TABLE attendance_daily_records ADD COLUMN IF NOT EXISTS leave_approved_on date;
ALTER TABLE attendance_daily_records ADD COLUMN IF NOT EXISTS leave_reason text;

-- ───── كشف الانتظام الشهري: لقطة مجمّدة + المراجعة ─────
ALTER TABLE monthly_attendance_reviews ADD COLUMN IF NOT EXISTS snapshot jsonb;
ALTER TABLE monthly_attendance_reviews ADD COLUMN IF NOT EXISTS reviewed_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE monthly_attendance_reviews ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;

-- ───── المسيرات: المراجعة، وتقسيم الصرف ─────
ALTER TABLE payroll_runs ADD COLUMN IF NOT EXISTS reviewed_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE payroll_runs ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;
ALTER TABLE payroll_runs ADD COLUMN IF NOT EXISTS paid_bank_cashbox_id uuid REFERENCES cashboxes(id) ON DELETE SET NULL;
ALTER TABLE payroll_runs ADD COLUMN IF NOT EXISTS paid_cash_amount numeric(14,2);
ALTER TABLE payroll_runs ADD COLUMN IF NOT EXISTS paid_bank_amount numeric(14,2);
-- تقسيم السطر (يُحسب من إعداد الموظف عند أول طلب وقبل الصرف، ويمكن تعديله في مسير مسودة).
ALTER TABLE payroll_run_lines ADD COLUMN IF NOT EXISTS cash_amount numeric(14,2);
ALTER TABLE payroll_run_lines ADD COLUMN IF NOT EXISTS bank_amount numeric(14,2);

-- إعداد الشركة: هل المراجعة شرط قبل الاعتماد؟ (افتراضياً لا، حفاظاً على المسار الحالي حتى يفعّلها المالك)
CREATE TABLE IF NOT EXISTS hr_settings (
  company_id uuid PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  require_review boolean NOT NULL DEFAULT false,
  updated_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ───── بنود المسير: قسط سلفة (يُربط بقسط محدد فلا يُخصم مرتين) + تسوية المدة الخدمية ─────
ALTER TABLE payroll_run_line_items ADD COLUMN IF NOT EXISTS installment_id uuid REFERENCES advance_installments(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS payroll_run_line_items_installment_uq
  ON payroll_run_line_items(installment_id) WHERE installment_id IS NOT NULL;
ALTER TABLE payroll_run_line_items DROP CONSTRAINT IF EXISTS payroll_run_line_items_kind_check;
ALTER TABLE payroll_run_line_items ADD CONSTRAINT payroll_run_line_items_kind_check CHECK (kind IN (
  'BONUS', 'TRANSPORT', 'ANNUAL_INCREASE', 'SALARY_ADJUSTMENT', 'SETTLEMENT_ADD',
  'PURCHASE_DEDUCTION', 'SETTLEMENT_DEDUCT',
  'ATTENDANCE_ABSENCE_DEDUCTION', 'ATTENDANCE_HALF_PAY_DEDUCTION',
  'OVERTIME', 'ATTENDANCE_OVERTIME',
  'ADVANCE_INSTALLMENT', 'SERVICE_PRORATION_DEDUCTION'
));

-- ───── السلف: طلب ← مراجعة ← اعتماد ← صرف (فصل كامل عن صلاحيات الرواتب) ─────
-- السلف القائمة تبقى «مصروفة» كما كانت. طلب السلفة لا يحتاج صندوقاً؛ الصندوق يُحدَّد عند الصرف فقط.
ALTER TABLE payroll_employee_advances ALTER COLUMN cashbox_id DROP NOT NULL;
ALTER TABLE payroll_employee_advances ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'DISBURSED';
ALTER TABLE payroll_employee_advances ADD COLUMN IF NOT EXISTS reviewed_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE payroll_employee_advances ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;
ALTER TABLE payroll_employee_advances ADD COLUMN IF NOT EXISTS approved_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE payroll_employee_advances ADD COLUMN IF NOT EXISTS approved_at timestamptz;
ALTER TABLE payroll_employee_advances ADD COLUMN IF NOT EXISTS disbursed_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE payroll_employee_advances ADD COLUMN IF NOT EXISTS disbursed_at timestamptz;
ALTER TABLE payroll_employee_advances ADD COLUMN IF NOT EXISTS cancelled_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE payroll_employee_advances ADD COLUMN IF NOT EXISTS cancelled_at timestamptz;
-- الصندوق مطلوب للسلفة المصروفة فقط (طلب/مراجعة/اعتماد/إلغاء بلا صندوق)، والمستورد من Excel كما كان.
ALTER TABLE payroll_employee_advances DROP CONSTRAINT IF EXISTS payroll_employee_advances_cashbox_chk;
ALTER TABLE payroll_employee_advances ADD CONSTRAINT payroll_employee_advances_cashbox_chk
  CHECK (cashbox_id IS NOT NULL OR source = 'EXCEL_IMPORT' OR status IN ('REQUESTED', 'REVIEWED', 'APPROVED', 'CANCELLED'));
DO $$ BEGIN
  ALTER TABLE payroll_employee_advances ADD CONSTRAINT payroll_employee_advances_status_chk
    CHECK (status IN ('REQUESTED', 'REVIEWED', 'APPROVED', 'DISBURSED', 'CANCELLED'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ───── قوالب الصلاحيات الثلاثة (لكل فرع): تُنسخ إلى المستخدم من شاشة الصلاحيات، ولا تغيّر أي صلاحية قائمة ─────
INSERT INTO permission_templates (company_id, name, codes)
SELECT c.id, t.name, t.codes
FROM companies c
CROSS JOIN (VALUES
  ('الموارد البشرية', ARRAY[
    'p:hr.attendance.view','p:hr.attendance.create','p:hr.attendance.edit','p:hr.attendance.print','p:hr.attendance.export',
    'p:hr.payroll.view','p:hr.payroll.create','p:hr.payroll.edit','p:hr.payroll.print','p:hr.payroll.export',
    'p:hr.advances.view','p:hr.advances.create','p:hr.advances.edit'
  ]::text[]),
  ('المراجعة والمراقبة', ARRAY[
    'p:hr.attendance.view','p:hr.attendance.review','p:hr.attendance.print','p:hr.attendance.export',
    'p:hr.payroll.view','p:hr.payroll.review','p:hr.payroll.print','p:hr.payroll.export',
    'p:hr.advances.view','p:hr.advances.review','p:hr.advances.print','p:hr.advances.export'
  ]::text[]),
  ('المالك — اعتماد وصرف الرواتب', ARRAY[
    'p:hr.attendance.view','p:hr.attendance.approve','p:hr.attendance.review','p:hr.attendance.print','p:hr.attendance.export',
    'p:hr.payroll.view','p:hr.payroll.review','p:hr.payroll.approve','p:hr.payroll.disburse','p:hr.payroll.print','p:hr.payroll.export',
    'p:hr.advances.view','p:hr.advances.review','p:hr.advances.approve','p:hr.advances.disburse','p:hr.advances.print','p:hr.advances.export'
  ]::text[])
) AS t(name, codes)
ON CONFLICT (company_id, name) DO NOTHING;

-- ───── تسوية أرصدة الإجازات (إضافة/خصم أيام بسبب) — تبقى الحسبة النظامية كما هي ─────
CREATE TABLE IF NOT EXISTS leave_balance_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL REFERENCES payroll_employees(id) ON DELETE CASCADE,
  year integer NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  days numeric(6,2) NOT NULL CHECK (days <> 0),
  reason text,
  created_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_leave_balance_adjustments_emp ON leave_balance_adjustments(company_id, employee_id, year);
