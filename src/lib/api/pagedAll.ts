/**
 * The server caps one page of most list endpoints at 100 rows. A picker that asks for more (pageSize 1000 / 10000)
 * must receive ALL rows, never a silent cut. This merges consecutive pages until `wanted` rows or `total` is reached.
 */
export const SERVER_MAX_PAGE = 100;
export const PAGE_LOAD_FAILED = 'تعذّر تحميل البيانات من الخادم (قد يكون مشغولاً مؤقتاً). أعد المحاولة بعد لحظات.';

export async function mergePages<R extends { data: unknown[]; total: number; page: number; pageSize: number }>(
  fetchPage: (page: number, pageSize: number) => Promise<R>,
  wanted: number,
): Promise<R> {
  const first = await fetchPage(1, SERVER_MAX_PAGE);
  // استجابة بلا مصفوفة بيانات (خطأ خادم/ازدحام) لا تُنهار بخطأ تقني: رسالة واضحة تتيح إعادة المحاولة
  if (!first || !Array.isArray(first.data)) throw new Error(PAGE_LOAD_FAILED);
  const all = [...first.data];
  for (let page = 2; all.length < Math.min(first.total, wanted) && page <= 200; page += 1) {
    const next = await fetchPage(page, SERVER_MAX_PAGE);
    if (!next || !Array.isArray(next.data)) throw new Error(PAGE_LOAD_FAILED);
    if (!next.data.length) break;
    all.push(...next.data);
  }
  return { ...first, data: all.slice(0, wanted), page: 1, pageSize: wanted };
}
