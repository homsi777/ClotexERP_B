export interface PastedOrderLine { materialName: string; dsamNumber: string; colorName: string; colorCode: string; qty: number; error?: string; duplicate?: boolean }

const HEADER = /(خامة|الخامة|material|دسان|لون|color|كمية|qty|quantity)/i;
const num = (s: string) => Number(String(s).replace(/[,\s]/g, '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))));

/** لصق من Excel: أعمدة مفصولة بـ Tab (أو ; ,) بالترتيب: الخامة، الدسان، اللون، كود اللون، الكمية. صف العناوين اختياري. */
export function parseOrderBulkPaste(text: string): PastedOrderLine[] {
  const lines = text.split(/\r?\n/).map((l) => l.replace(/\s+$/, '')).filter((l) => l.trim());
  const out: PastedOrderLine[] = [];
  const seen = new Set<string>();
  lines.forEach((raw, i) => {
    const cells = (raw.includes('\t') ? raw.split('\t') : raw.includes(';') ? raw.split(';') : raw.split(',')).map((c) => c.trim());
    if (i === 0 && HEADER.test(raw) && !Number.isFinite(num(cells[cells.length - 1]))) return;
    const [materialName = '', dsamNumber = '', colorName = '', colorCode = '', q = ''] = cells;
    const qty = num(q);
    let error: string | undefined;
    if (!materialName && !dsamNumber) error = 'الخامة أو الدسان مطلوب';
    else if (!colorName && !colorCode) error = 'اللون أو كوده مطلوب';
    else if (!Number.isFinite(qty) || qty <= 0) error = 'الكمية غير صالحة';
    const key = [materialName, dsamNumber, colorName, colorCode].join('|').toLowerCase();
    const duplicate = seen.has(key);
    seen.add(key);
    out.push({ materialName, dsamNumber, colorName, colorCode, qty: Number.isFinite(qty) ? qty : 0, error, duplicate });
  });
  return out;
}
