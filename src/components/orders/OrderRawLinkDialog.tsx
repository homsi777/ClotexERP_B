import React, { useCallback, useEffect, useState } from 'react';
import { fmtDate } from '../../lib/dateFormat';
import { tx } from '../../lib/orders/orderI18n';
import { X } from 'lucide-react';
import { useToast } from '../NonBlockingToast';
import { fetchRawCandidates, linkRawRolls, unlinkRawRoll, type RawCandidate, type TrackingRow } from '../../lib/api/orderTrackingApi';

/** ربط اختياري لأتواب خام بالبند للمتابعة فقط — لا حجز ولا حركة، والخام ليس جاهزاً للتسليم. تطابق الكود وحده لا يعني تخصيصاً لعميل. */
export const OrderRawLinkDialog: React.FC<{ row: TrackingRow; onClose: () => void }> = ({ row, onClose }) => {
  const { showToast } = useToast();
  const [data, setData] = useState<Awaited<ReturnType<typeof fetchRawCandidates>> | null>(null);
  const [pick, setPick] = useState<Set<string>>(new Set());
  const load = useCallback(() => { void fetchRawCandidates(row.lineId).then(setData).catch((e) => showToast({ type: 'error', message: e instanceof Error ? e.message : 'تعذر التحميل' })); }, [row.lineId, showToast]);
  useEffect(() => { load(); }, [load]);
  const act = async (fn: () => Promise<unknown>) => { try { await fn(); setPick(new Set()); load(); } catch (e) { showToast({ type: 'error', message: e instanceof Error ? e.message : 'تعذر التنفيذ' }); } };
  const free = (r: RawCandidate) => !r.linked_line_id;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" dir="rtl">
      <div className="max-h-[90vh] w-full max-w-2xl overflow-auto rounded-2xl bg-white p-5 shadow-xl" data-testid="raw-link-dialog">
        <div className="mb-2 flex items-center justify-between"><h3 className="font-bold">{tx('ربط خام —')} {row.materialName} {row.colorName} {tx('(طلبية')} {row.orderNo})</h3><button type="button" onClick={onClose}><X className="h-5 w-5" /></button></div>
        {data && data.sameCodeLines.length > 1 && (
          <div className="mb-2 rounded bg-amber-50 p-2 text-xs">يوجد {data.sameCodeLines.length} بنوداً مفتوحة بنفس الكود: {data.sameCodeLines.map((l) => `${l.order_no} (${l.customer_name})`).join('، ')}. تأكد أن الطلبية الصحيحة هي المقصودة.</div>)}
        <table className="w-full text-xs"><thead className="text-slate-500"><tr><th /><th className="text-right">{tx('الباركود')}</th><th className="text-right">{tx('الطول')}</th><th className="text-right">{tx('المخزن')}</th><th className="text-right">{tx('تاريخ الدخول')}</th><th className="text-right">{tx('الحالة')}</th></tr></thead>
          <tbody>{data?.rolls.map((r) => (
            <tr key={r.id} className="border-t">
              <td><input type="checkbox" disabled={!free(r)} checked={pick.has(r.id)} onChange={(e) => setPick((p) => { const n = new Set(p); if (e.target.checked) n.add(r.id); else n.delete(r.id); return n; })} /></td>
              <td className="font-mono">{r.barcode}</td><td>{r.length_m}</td><td>{r.warehouse_name}</td><td>{fmtDate(new Date(r.created_at))}</td>
              <td>{r.linked_here ? <>مربوط هنا <button type="button" className="text-rose-700 underline" onClick={() => void act(() => unlinkRawRoll(row.lineId, r.id))}>إلغاء</button></> : r.linked_line_id ? `${tx('مربوط بطلبية')} ${r.linked_order_no}` : tx('حر')}</td></tr>))}
            {data && !data.rolls.length && <tr><td colSpan={6} className="py-6 text-center text-slate-400">{tx('لا أتواب خام مطابقة')}</td></tr>}</tbody></table>
        <div className="mt-3 flex justify-end gap-2"><button type="button" onClick={onClose} className="rounded-lg border px-4 py-2 text-sm">{tx('إغلاق')}</button>
          <button type="button" disabled={!pick.size} data-testid="raw-link-confirm" onClick={() => void act(() => linkRawRolls(row.lineId, [...pick]))} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm text-white disabled:opacity-50">{tx('ربط المحدد (')}{pick.size})</button></div>
      </div>
    </div>
  );
};
