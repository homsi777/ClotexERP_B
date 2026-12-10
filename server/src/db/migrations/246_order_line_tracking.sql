-- متابعة المرش على مستوى بند الطلبية (خامة+لون). إضافي فقط:
--  * لا يغيّر customer_order_lines ولا مسار الحفظ الحالي (PUT يعيد كتابة السطور، لذا المتابعة في جدول مستقل 1:1).
--  * لا ينشئ حجزاً ولا حركة مخزون ولا قيداً. التوزيع مخزون/تصنيع اقتراح إداري فقط.
CREATE TABLE customer_order_line_tracking (
  line_id uuid PRIMARY KEY REFERENCES customer_order_lines(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES companies(id),
  order_id uuid NOT NULL REFERENCES customer_orders(id) ON DELETE CASCADE,
  -- توزيع الكمية المطلوبة (بوحدة السطر): من المخزون / للتصنيع. المجموع لا يتجاوز المطلوب.
  stock_qty numeric(14,3) NOT NULL DEFAULT 0 CHECK (stock_qty >= 0),
  manufacture_qty numeric(14,3) NOT NULL DEFAULT 0 CHECK (manufacture_qty >= 0),
  cancelled_qty numeric(14,3) NOT NULL DEFAULT 0 CHECK (cancelled_qty >= 0),
  -- مرحلة يدوية؛ stage_confirmed=true فقط عند تأكيدها من حركة فعلية (لا تُضبط من الواجهة)
  stage text NOT NULL DEFAULT 'NONE' CHECK (stage IN
    ('NONE','AWAIT_WEAVING','WEAVING','AWAIT_FINISHING','FINISHING','INSPECTION','READY_IN_STOCK')),
  stage_confirmed boolean NOT NULL DEFAULT false,
  stage_updated_at timestamptz,
  priority text NOT NULL DEFAULT 'NORMAL' CHECK (priority IN ('LOW','NORMAL','HIGH','URGENT')),
  agreed_delivery_date date,
  expected_ready_date date,
  actual_ready_date date,
  follow_up_user_id uuid REFERENCES users(id),
  note text,
  updated_by_user_id uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX customer_order_line_tracking_order ON customer_order_line_tracking(company_id, order_id);
CREATE INDEX customer_order_line_tracking_stage ON customer_order_line_tracking(company_id, stage);
CREATE INDEX customer_order_line_tracking_expected ON customer_order_line_tracking(company_id, expected_ready_date) WHERE expected_ready_date IS NOT NULL;

-- سجل تعديل المواعيد والمراحل (قديم/جديد/سبب/مستخدم/وقت). لا يُحدَّث ولا يُحذف من التطبيق.
CREATE TABLE customer_order_line_tracking_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  order_id uuid NOT NULL REFERENCES customer_orders(id) ON DELETE CASCADE,
  line_id uuid NOT NULL REFERENCES customer_order_lines(id) ON DELETE CASCADE,
  field text NOT NULL,
  old_value text,
  new_value text,
  reason text,
  user_id uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX customer_order_line_tracking_log_line ON customer_order_line_tracking_log(line_id, created_at DESC);
