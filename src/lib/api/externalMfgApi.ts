import { apiFetch } from './client';

export type PricingUnit = 'METER' | 'KG' | 'ROLL' | 'FIXED';
export type BillingBasis = 'SENT' | 'RECEIVED' | 'ACCEPTED' | 'AGREED';
export const UNIT_LABEL: Record<PricingUnit, string> = { METER: 'متر', KG: 'كيلو', ROLL: 'توب', FIXED: 'مبلغ ثابت' };
export const BASIS_LABEL: Record<BillingBasis, string> = { SENT: 'الكمية المرسلة', RECEIVED: 'الكمية المستلمة', ACCEPTED: 'الكمية المقبولة', AGREED: 'الكمية المتفق عليها' };

export type MaterialDomain = 'FABRIC' | 'YARN' | 'BOTH';
export const DOMAIN_LABEL: Record<MaterialDomain, string> = { FABRIC: 'أقمشة', YARN: 'خيوط', BOTH: 'أقمشة وخيوط' };
export interface SupplierCategory { id: string; name: string; is_active: boolean; sort_order: number; domain: MaterialDomain }
export interface SupplierServiceLink { service_id: string; name: string; code: string | null; domain: MaterialDomain; catalog_active: boolean; linked_active: boolean }
export interface SupplierFile {
  supplier: { id: string; name: string; is_processing_party: boolean }; categoryIds: string[]; categories: SupplierCategory[]; services: SupplierServiceLink[]; canManage: boolean; canPrice: boolean;
}
export interface PriceRow { id: string; service_id: string; service_name: string; fabric_item_id: string | null; item_name: string | null; item_code: string | null; unit_price: number; currency_code: string; pricing_unit: PricingUnit; billing_basis: BillingBasis; effective_from: string; notes: string | null; by: string | null }
export interface CatalogService { id: string; name: string; code: string | null; description: string | null; is_active: boolean; sort_order: number; default_waste_pct: string | null; domain: MaterialDomain }

export interface BillingLine {
  id: string; status: 'PENDING' | 'PRICED' | 'INVOICED' | 'EXCLUDED'; supplier_id: string; supplier_name: string; job_id: string; job_no: string; job_kind: string; legacy_dispatch_no: string | null; legacy_billing_status: string | null; legacy_billing_note: string | null;
  supplier_paper_no: string | null; received_at: string | null; service_name: string; item_name: string | null; item_code: string | null; pricing_unit: PricingUnit; billing_basis: BillingBasis; rolls: number;
  sent_qty: number | null; received_qty: number; accepted_qty: number; defective_qty: number; billable_qty: number; override_reason: string | null; suggested_price: number | null; suggested_currency: string | null;
  unit_price: number | null; currency_code: string | null; total: number | null; exclude_note: string | null; invoice_id: string | null; invoice_no: string | null; supplier_invoice_no: string | null;
}
export interface ServiceInvoice { id: string; invoice_no: string; source?: 'BILLING' | 'DIRECT'; unlinked_reason?: string | null; supplier_id: string; supplier_name: string; supplier_invoice_no: string; supplier_invoice_date: string; currency_code: string; total: number; status: 'POSTED' | 'VOIDED'; lines: number; created_at: string }

const send = (method: 'POST' | 'PUT', body: unknown) => ({ method, body: JSON.stringify(body) });
const P = '/api/supplier-external', B = '/api/external-billing';
export const listCategories = async () => (await apiFetch<{ ok: boolean; data: SupplierCategory[] }>(`${P}/categories`)).data;
export const saveCategory = (b: { id?: string; name: string; isActive?: boolean; domain?: MaterialDomain }) => apiFetch<{ ok: boolean }>(`${P}/categories`, send('POST', b));
export const getExternalSettings = async () => (await apiFetch<{ ok: boolean; data: { legacyReceiptEnabled: boolean } }>(`${P}/settings`)).data;
export const setExternalSettings = (legacyReceiptEnabled: boolean) => apiFetch<{ ok: boolean }>(`${P}/settings`, send('PUT', { legacyReceiptEnabled }));
export const listSupplierServicesApi = async (supplierId: string, active = true) => (await apiFetch<{ ok: boolean; data: SupplierServiceLink[] }>(`${P}/suppliers/${supplierId}/services?active=${active}`)).data;
export const getSupplierFile = async (supplierId: string) => (await apiFetch<{ ok: boolean; data: SupplierFile }>(`${P}/suppliers/${supplierId}/file`)).data;
export const putSupplierCategories = (supplierId: string, categoryIds: string[]) => apiFetch<{ ok: boolean }>(`${P}/suppliers/${supplierId}/categories`, send('PUT', { categoryIds }));
export const putSupplierServices = (supplierId: string, items: Array<{ serviceId: string; isActive: boolean }>) => apiFetch<{ ok: boolean }>(`${P}/suppliers/${supplierId}/services`, send('PUT', { items }));
export const getSupplierPrices = async (supplierId: string) => (await apiFetch<{ ok: boolean; data: { current: PriceRow[]; history: PriceRow[] } }>(`${P}/suppliers/${supplierId}/prices`)).data;
export const addSupplierPriceApi = (supplierId: string, b: { serviceId: string; fabricItemId?: string | null; unitPrice: number; currencyCode: string; pricingUnit: PricingUnit; billingBasis: BillingBasis; effectiveFrom?: string; notes?: string }) => apiFetch<{ ok: boolean }>(`${P}/suppliers/${supplierId}/prices`, send('POST', b));
export const getSupplierSummary = async (supplierId: string, from?: string, to?: string) =>
  apiFetch<{ ok: boolean; data: Record<string, any>; canPrice: boolean }>(`${P}/suppliers/${supplierId}/summary?${from ? `from=${from}&` : ''}${to ? `to=${to}` : ''}`);
export const createLegacyReceiptApi = (b: unknown) => apiFetch<{ ok: boolean; data: { jobId: string; jobNo: string; batchId: string; duplicate: boolean; rollIds?: string[] } }>(`${P}/legacy-receipt`, send('POST', b));
export const listCatalogServices = async () => (await apiFetch<{ ok: boolean; data: CatalogService[] }>('/api/external-jobs/preparation-types?includeInactive=true')).data;
export const saveCatalogService = (b: { id?: string; name?: string; code?: string | null; description?: string | null; isActive?: boolean; sortOrder?: number; domain?: MaterialDomain }) =>
  b.id ? apiFetch<{ ok: boolean }>(`/api/external-jobs/preparation-types/${b.id}`, { method: 'PATCH', body: JSON.stringify({ ...b, id: undefined }) }) : apiFetch<{ ok: boolean }>('/api/external-jobs/preparation-types', send('POST', b));

export const listBilling = async (q: { supplierId?: string; status?: string; search?: string; jobId?: string }) =>
  (await apiFetch<{ ok: boolean; data: BillingLine[] }>(`${B}/lines?${new URLSearchParams(Object.entries(q).filter(([, v]) => v) as [string, string][])}`)).data;
export const priceBilling = (lines: Array<{ id: string; unitPrice: number; currencyCode: string; billableQty?: number; overrideReason?: string; saveAsSupplierPrice?: boolean }>) => apiFetch<{ ok: boolean }>(`${B}/lines/price`, send('POST', { lines }));
export const excludeBilling = (ids: string[], exclude: boolean, note: string) => apiFetch<{ ok: boolean }>(`${B}/lines/exclude`, send('POST', { ids, exclude, note }));
export const createInvoices = async (b: { supplierId: string; supplierInvoiceNo: string; supplierInvoiceDate: string; lineIds: string[]; attachments?: string[]; notes?: string; acknowledgeUnknownBilling?: boolean; acknowledgeOpeningBalance?: boolean }) =>
  (await apiFetch<{ ok: boolean; data: Array<{ id: string; invoiceNo: string; currency: string; total: number; capitalized: number; expensed: number }> }>(`${B}/invoices`, send('POST', b))).data;
export const listInvoices = async (supplierId?: string) => (await apiFetch<{ ok: boolean; data: ServiceInvoice[] }>(`${B}/invoices${supplierId ? `?supplierId=${supplierId}` : ''}`)).data;
export const voidInvoice = (id: string) => apiFetch<{ ok: boolean }>(`${B}/invoices/${id}/void`, send('POST', {}));
export const getExternalIndicators = async () => (await apiFetch<{ ok: boolean; data: Record<string, any> }>('/api/management/external-mfg')).data;

export interface UnlinkedSupplier { id: string; name: string; code: string; open_jobs: number }
export const listUnlinkedSuppliers = async () => (await apiFetch<{ ok: boolean; data: UnlinkedSupplier[] }>(`${P}/unlinked-suppliers`)).data;
export const bulkLinkServices = (supplierIds: string[], serviceIds: string[]) => apiFetch<{ ok: boolean }>(`${P}/bulk-services`, send('PUT', { supplierIds, serviceIds }));
export const getOpeningBalance = async (supplierId: string) => (await apiFetch<{ ok: boolean; data: Array<{ currency: string; balance: number }> }>(`${P}/suppliers/${supplierId}/opening-balance`)).data;
export const createDirectInvoice = async (b: { supplierId: string; supplierInvoiceNo: string; supplierInvoiceDate: string; currencyCode: string; unlinkedReason: string; notes?: string; attachments?: string[]; lines: Array<{ serviceId: string; description?: string; quantity: number; pricingUnit: PricingUnit; unitPrice: number }> }) =>
  (await apiFetch<{ ok: boolean; data: { id: string; invoiceNo: string; currency: string; total: number } }>(`${B}/direct-invoices`, send('POST', b))).data;

export interface SupplierOverviewService { service_id: string; name: string; code: string | null; linked_active: boolean; price?: SupplierOverviewPrice | null; item_prices?: Array<SupplierOverviewPrice & { fabric_item_id: string; item_name: string }> }
export interface SupplierOverviewPrice { unit_price: number; currency_code: string; pricing_unit: PricingUnit; billing_basis: BillingBasis; effective_from: string }
export interface SupplierOverview { id: string; name: string; code: string; is_active: boolean; services: SupplierOverviewService[] }
export const listSuppliersOverview = async () => (await apiFetch<{ ok: boolean; data: SupplierOverview[] }>(`${P}/suppliers-overview`)).data;
