-- مصير التوب عند اعتماد التعويض (مستقل عن المبلغ): إبقاء / حجز للفحص / إعادة تصنيع / إتلاف.
ALTER TABLE external_job_compensation_rolls
  ADD COLUMN IF NOT EXISTS disposition text NOT NULL DEFAULT 'KEEP' CHECK (disposition IN ('KEEP','QUALITY_HOLD','REWORK','SCRAP')),
  ADD COLUMN IF NOT EXISTS disposition_applied_at timestamptz;
-- حجز فحص عام على التوب (يمنع البيع والصرف والنقل عبر assertNoQualityHold).
ALTER TABLE fabric_rolls
  ADD COLUMN IF NOT EXISTS inspection_hold_ref text,
  ADD COLUMN IF NOT EXISTS inspection_hold_at timestamptz;
