import React, { useEffect, useState } from 'react';
import { getHrSettings, setHrSettings } from '../../lib/api/payrollApi';
import { useToast } from '../NonBlockingToast';

/** اشتراط مراجعة المسير والكشف الشهري قبل اعتمادهما (للمالك). افتراضياً مُعطَّل حفاظاً على المسار الحالي. */
export const HrReviewSetting: React.FC<{ canEdit: boolean }> = ({ canEdit }) => {
  const { showToast } = useToast();
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => { void getHrSettings().then((r) => setOn(r.data.requireReview)).catch(() => setOn(null)); }, []);
  if (on === null) return null;
  const toggle = async (v: boolean) => {
    try { await setHrSettings(v); setOn(v); }
    catch (e) { showToast({ type: 'error', message: e instanceof Error ? e.message : 'تعذّر الحفظ' }); }
  };
  return (
    <label className="mt-2 inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700">
      <input type="checkbox" checked={on} disabled={!canEdit} onChange={(e) => void toggle(e.target.checked)} />
      اشتراط مراجعة المسير والكشف الشهري قبل الاعتماد
    </label>
  );
};
