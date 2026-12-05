import { apiFetch } from './client';

export type PriceEditKind = 'SALES' | 'PURCHASE';

export interface PriceEditLine {
  lineId: string; lineNo: number; description: string; quantity: number; unit: string;
  oldPrice: number; newPrice: number; oldTotal: number; newTotal: number; changed: boolean;
}

export interface PriceEditPreviewDto {
  kind: PriceEditKind;
  invoiceId: string;
  invoiceNo: string;
  status: string;
  currency: string;
  partyId: string;
  partyName: string;
  lines: PriceEditLine[];
  totals: { oldSubtotal: number; newSubtotal: number; oldTotal: number; newTotal: number; diff: number; paid: number; oldRemaining: number; newRemaining: number };
  balance: { currency: string; before: number; after: number; side: string };
  willUpdateLedger: boolean;
}

const base = (kind: PriceEditKind) => (kind === 'SALES' ? '/api/sales-invoices' : '/api/purchase-invoices');

/** معاينة بلا كتابة: lines فارغة = تحميل الفاتورة بأسعارها الحالية. */
export async function previewInvoicePrices(kind: PriceEditKind, invoiceId: string, lines: Array<{ lineId: string; unitPrice: number }>): Promise<PriceEditPreviewDto> {
  const res = await apiFetch<{ ok: boolean; data: PriceEditPreviewDto }>(`${base(kind)}/${encodeURIComponent(invoiceId)}/prices`, {
    method: 'PUT', body: JSON.stringify({ lines, dryRun: true }),
  });
  return res.data;
}

export async function applyInvoicePrices(kind: PriceEditKind, invoiceId: string, lines: Array<{ lineId: string; unitPrice: number }>, note?: string): Promise<PriceEditPreviewDto> {
  const res = await apiFetch<{ ok: boolean; data: PriceEditPreviewDto }>(`${base(kind)}/${encodeURIComponent(invoiceId)}/prices`, {
    method: 'PUT', body: JSON.stringify({ lines, note }),
  });
  return res.data;
}
