import React, { useEffect, useState } from 'react';
import { tx } from '../../lib/orders/orderI18n';
import { fetchCustomerOrderTolerance, setCustomerOrderTolerance } from '../../lib/api/orderTrackingApi';

/** سماحية الطلبيات الافتراضية للعميل (±%) — تُحفظ مباشرة بنقطة اتصال مستقلة. */
export const CustomerOrderToleranceField: React.FC<{ customerId: string }> = ({ customerId }) => {
  const [val, setVal] = useState('');
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [denied, setDenied] = useState(false);
  useEffect(() => {
    let live = true;
    fetchCustomerOrderTolerance(customerId).then((p) => { if (live) setVal(p == null ? '' : String(p)); }).catch(() => { if (live) setDenied(true); });
    return () => { live = false; };
  }, [customerId]);
  if (denied) return null;
  const save = async () => {
    const n = val.trim() === '' ? null : Number(val);
    if (n != null && (!Number.isFinite(n) || n < 0 || n > 50)) { setState('error'); return; }
    setState('saving');
    try { await setCustomerOrderTolerance(customerId, n); setState('saved'); } catch { setState('error'); }
  };
  return (
    <div data-testid="customer-order-tolerance">
      <label className="block text-sm font-medium text-slate-700 mb-1">{tx('سماحية الطلبيات الافتراضية % (± — فارغ = بلا سماحية)')}</label>
      <div className="flex items-center gap-2">
        <input type="number" min="0" max="50" step="0.5" value={val} onChange={(e) => { setVal(e.target.value); setState('idle'); }}
          className="w-28 px-3 py-2 border border-slate-300 rounded-lg text-sm" />
        <button type="button" onClick={() => void save()} disabled={state === 'saving'} className="rounded-lg border border-indigo-300 px-3 py-2 text-sm text-indigo-700">{tx('حفظ السماحية')}</button>
        {state === 'saved' && <span className="text-xs text-emerald-600">{tx('تم الحفظ')}</span>}
        {state === 'error' && <span className="text-xs text-rose-600">{tx('تعذّر الحفظ (0–50)')}</span>}
      </div>
      <p className="mt-1 text-xs text-slate-500">{tx('تُطبَّق على طلبيات العميل ما لم تُحدَّد سماحية للطلبية أو للبند.')}</p>
    </div>
  );
};
