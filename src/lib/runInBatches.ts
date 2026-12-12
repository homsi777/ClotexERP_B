/**
 * تشغيل مهام غير متزامنة على دفعات بحد أقصى `size` معاً: لا تُفقد مهمة ولا تتكرر، والنتائج بترتيب المدخلات.
 * يحمي الخادم من إغراقه بمئات الطلبات المتزامنة (مثل معاينة كشوف حسابات جماعية).
 * `shouldStop` يوقف إطلاق دفعات جديدة (إلغاء)؛ المهام غير المنطلقة تبقى `undefined` في المصفوفة.
 */
export async function runInBatches<T, R>(
  items: readonly T[],
  size: number,
  worker: (item: T, index: number) => Promise<R>,
  shouldStop: () => boolean = () => false,
): Promise<(R | undefined)[]> {
  const batch = Math.max(1, Math.floor(size) || 1);
  const out: (R | undefined)[] = new Array(items.length).fill(undefined);
  for (let start = 0; start < items.length; start += batch) {
    if (shouldStop()) break;
    const slice = items.slice(start, start + batch);
    const results = await Promise.all(slice.map((item, j) => worker(item, start + j)));
    results.forEach((r, j) => { out[start + j] = r; });
  }
  return out;
}
