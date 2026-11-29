import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Cable } from 'lucide-react';
import { YarnProfileLibrary } from '../../components/inventory/YarnProfileLibrary';
import { listFabricItems, type ApiFabricItem } from '../../lib/api/fabricItemsApi';

/** تصنيفات الخيط (الألياف، الغزل، النمرة، تركيب الخليط): قسم مستقل كتصنيفات الأقمشة، تستخدمه استلامات الخيط والمخزون. */
export const YarnClasses = () => {
  const [items, setItems] = useState<ApiFabricItem[] | null>(null);
  useEffect(() => { void listFabricItems({ unit: 'kg', pageSize: 200 }).then((r) => setItems(r.data)).catch(() => setItems([])); }, []);
  return (
    <div className="mx-auto max-w-4xl space-y-4" dir="rtl">
      <Link to="/inventory/yarn" className="inline-flex items-center gap-1 text-sm font-bold text-indigo-700"><ArrowRight className="h-4 w-4" /> إدارة الخيط</Link>
      <h1 className="flex items-center gap-2 text-2xl font-black text-slate-900"><Cable className="h-6 w-6 text-indigo-600" /> تصنيفات الخيط</h1>
      <p className="text-sm text-slate-600">تُعرَّف هنا مواصفات كل صنف خيط (نوع الألياف، طريقة الغزل، النمرة ونظامها، تركيب الخليط)، وتُطبَّق تلقائياً على استلامات الدفعات الجديدة وتظهر في المخزون وتقارير الخيط. كل تعديل يحفظ إصداراً مستقلاً.</p>
      {items === null ? <div className="p-6 text-center text-slate-500">جارٍ التحميل…</div> : <YarnProfileLibrary items={items} defaultOpen />}
      <div className="flex flex-wrap gap-2 text-sm font-bold">
        <Link className="rounded-lg border bg-white px-3 py-2 hover:bg-slate-50" to="/inventory/yarn">استلام الدفعات والمخزون</Link>
        <Link className="rounded-lg border bg-white px-3 py-2 hover:bg-slate-50" to="/inventory/categories">تصنيفات الأقمشة</Link>
      </div>
    </div>
  );
};
