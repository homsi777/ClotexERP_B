import { useEffect, useMemo, useRef, useState } from 'react';

export interface SearchOption { value: string; label: string; hint?: string }

/** قائمة اختيار مع بحث نصي (بدل select بالماوس فقط): اكتب جزءاً من الاسم/الكود فتُصفّى الخيارات. */
export function SearchSelect(p: { options: SearchOption[]; value: string; onChange: (v: string) => void; placeholder: string; emptyLabel?: string; className?: string }) {
  const sel = p.options.find((o) => o.value === p.value);
  const [text, setText] = useState(sel?.label ?? '');
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { setText(sel?.label ?? ''); }, [p.value]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const h = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h);
  }, []);
  const shown = useMemo(() => {
    const q = (open && text !== (sel?.label ?? '') ? text : '').trim().toLowerCase();
    const list = q ? p.options.filter((o) => `${o.label} ${o.hint ?? ''}`.toLowerCase().includes(q)) : p.options;
    return list.slice(0, 200);
  }, [p.options, text, open, sel]);
  return (
    <div ref={box} className={`relative inline-block ${p.className ?? 'w-72'}`}>
      <input className="w-full rounded border px-2 py-1" value={text} placeholder={p.placeholder}
        onFocus={() => setOpen(true)} onChange={(e) => { setText(e.target.value); setOpen(true); if (!e.target.value) p.onChange(''); }} />
      {open && (
        <ul className="absolute z-30 mt-1 max-h-60 w-full overflow-auto rounded border bg-white text-sm shadow">
          {p.emptyLabel && <li className="cursor-pointer px-2 py-1 text-slate-500 hover:bg-slate-100" onMouseDown={() => { p.onChange(''); setText(''); setOpen(false); }}>{p.emptyLabel}</li>}
          {shown.length === 0 && <li className="px-2 py-1 text-slate-400">لا نتائج</li>}
          {shown.map((o) => (
            <li key={o.value} className="cursor-pointer px-2 py-1 hover:bg-blue-50" onMouseDown={() => { p.onChange(o.value); setText(o.label); setOpen(false); }}>
              {o.label}{o.hint && <span className="mr-2 text-xs text-slate-400">{o.hint}</span>}
            </li>
          ))}
          {shown.length === 200 && <li className="px-2 py-1 text-xs text-slate-400">اكتب للتضييق…</li>}
        </ul>
      )}
    </div>
  );
}
