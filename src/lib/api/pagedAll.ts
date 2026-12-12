/**
 * The server caps one page of most list endpoints at 100 rows. A picker that asks for more (pageSize 1000 / 10000)
 * must receive ALL rows, never a silent cut. This merges consecutive pages until `wanted` rows or `total` is reached.
 *
 * بعض نقاط النهاية تُرجع القائمة في `data` (الألوان/الأصناف/المرتجعات...) وبعضها في `rows` (فواتير المبيعات/المشتريات).
 * يُكتشف الحقل من الصفحة الأولى ويُعاد الشكل نفسه.
 */
export const SERVER_MAX_PAGE = 100;
export const PAGE_LOAD_FAILED = 'تعذّر تحميل البيانات من الخادم (قد يكون مشغولاً مؤقتاً). أعد المحاولة بعد لحظات.';

type PageShape = { total: number; page: number; pageSize: number } & ({ data: unknown[] } | { rows: unknown[] });

function listKey(p: unknown): 'data' | 'rows' | null {
  if (!p || typeof p !== 'object') return null;
  const o = p as Record<string, unknown>;
  if (Array.isArray(o.data)) return 'data';
  if (Array.isArray(o.rows)) return 'rows';
  return null;
}

export async function mergePages<R extends PageShape>(
  fetchPage: (page: number, pageSize: number) => Promise<R>,
  wanted: number,
): Promise<R> {
  const first = await fetchPage(1, SERVER_MAX_PAGE);
  // استجابة بلا مصفوفة (خطأ خادم/ازدحام) لا تُنهار بخطأ تقني: رسالة واضحة تتيح إعادة المحاولة
  const key = listKey(first);
  if (!key) throw new Error(PAGE_LOAD_FAILED);
  const items = (p: R) => (p as unknown as Record<string, unknown[]>)[key];
  const all = [...items(first)];
  for (let page = 2; all.length < Math.min(first.total, wanted) && page <= 200; page += 1) {
    const next = await fetchPage(page, SERVER_MAX_PAGE);
    if (listKey(next) !== key) throw new Error(PAGE_LOAD_FAILED);
    if (!items(next).length) break;
    all.push(...items(next));
  }
  return { ...first, [key]: all.slice(0, wanted), page: 1, pageSize: wanted } as R;
}
