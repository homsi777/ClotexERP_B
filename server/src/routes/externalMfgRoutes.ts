import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { getPool } from '../db/pool.js';
import { authenticateRequest } from '../middleware/auth.js';
import { sendError } from '../middleware/errorHandler.js';
import { canManageCatalog, canPrices, canSeeFinancial } from '../services/externalMfgAccess.js';
import { canYarn } from '../services/yarnPermissions.js';
import { createYarnJob, getYarnJob, listYarnJobs, receiveYarnJob } from '../services/externalYarnJobService.js';
import { closeSellBuyOrder, createSellBuyOrder, getSellBuyOrder, linkSellBuyDoc, listSellBuyOrders, unlinkSellBuyDoc } from '../services/externalSellBuyService.js';
import {
  addSupplierPrice, bulkLinkSupplierServices, createDirectServiceInvoice, createLegacyReceipt, listSuppliersWithoutServices, listProcessingSuppliersOverview, supplierOpeningBalance, createServiceInvoices, externalMfgIndicators, getLegacyReceiptEnabled, listBillingLines, listServiceInvoices, listSupplierCategories, listSupplierPrices,
  listSupplierServices, listJobToothCounts, setJobToothCount, priceBillingLines, saveSupplierCategory, setBillingExcluded, setLegacyReceiptEnabled, setSupplierCategories, setSupplierServices, supplierExternalSummary, voidServiceInvoice,
} from '../services/externalMfgService.js';

function handle(reply: FastifyReply, e: unknown) {
  const err = e as { code?: string; message?: string; issues?: unknown };
  const map: Record<string, number> = { NOT_FOUND: 404, INVALID_STATE: 400, VALIDATION: 400, DUPLICATE: 409, FORBIDDEN: 403 };
  if (err.code && map[err.code]) return sendError(reply, map[err.code], err.message || 'خطأ', err.code);
  if (err.issues) return sendError(reply, 400, 'بيانات غير صالحة', 'VALIDATION');
  throw e;
}
/** الأسعار والتكاليف والفوترة: المحاسب أو المدير فقط (نفس قاعدة تسعير المصنعية الحالية) — يفرضها الخادم لا الواجهة. */
const isFinancial = (req: FastifyRequest) => canSeeFinancial(req.user);
const canManage = (req: FastifyRequest) => canManageCatalog(req.user);
const canReceive = (req: FastifyRequest) => req.user?.role === 'admin' || !!req.user?.permissions.includes('inventory.manage');
const deny = (reply: FastifyReply) => sendError(reply, 403, 'ليست لديك صلاحية هذا الإجراء', 'FORBIDDEN');
async function tx<T>(fn: (c: import('pg').PoolClient) => Promise<T>): Promise<T> {
  const c = await getPool().connect();
  try { await c.query('BEGIN'); const r = await fn(c); await c.query('COMMIT'); return r; } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
}
const uuid = z.string().uuid();
const idParam = (req: FastifyRequest) => (req.params as { id: string }).id;

/** ملف مورد المصنعية: تصنيفات، خدمات، أسعار، كشف، استلام مرحّل. */
export const supplierExternalRoutes: FastifyPluginAsync = async (app) => {
  const auth = { preHandler: authenticateRequest };
  app.get('/categories', auth, async (req, reply) => reply.send({ ok: true, data: await listSupplierCategories(getPool(), req.user!.companyId, true) }));
  app.post('/categories', auth, async (req, reply) => {
    if (!canManage(req)) return deny(reply);
    try { return reply.send({ ok: true, data: await saveSupplierCategory(getPool(), req.user!.companyId, req.body) }); } catch (e) { return handle(reply, e); }
  });
  app.get('/settings', auth, async (req, reply) => reply.send({ ok: true, data: { legacyReceiptEnabled: await getLegacyReceiptEnabled(getPool(), req.user!.companyId) } }));
  app.put('/settings', auth, async (req, reply) => {
    if (req.user!.role !== 'admin') return deny(reply);
    const p = z.object({ legacyReceiptEnabled: z.boolean() }).strict().safeParse(req.body);
    if (!p.success) return sendError(reply, 400, 'بيانات غير صالحة', 'VALIDATION');
    await setLegacyReceiptEnabled(getPool(), req.user!.companyId, req.user!.sub, p.data.legacyReceiptEnabled);
    return reply.send({ ok: true });
  });
  // أسماء خدمات المورد فقط (بلا أسعار): تُستعمل لاختيار الخدمات بالإرسال والاستلام.
  app.get('/suppliers/:id/services', auth, async (req, reply) => {
    const active = (req.query as Record<string, string>).active === 'true';
    return reply.send({ ok: true, data: await listSupplierServices(getPool(), req.user!.companyId, idParam(req), active) });
  });
  app.get('/suppliers/:id/file', auth, async (req, reply) => {
    const id = idParam(req); const co = req.user!.companyId; const db = getPool();
    const sup = (await db.query('SELECT id, name, is_processing_party FROM suppliers WHERE id=$1 AND company_id=$2', [id, co])).rows[0];
    if (!sup) return sendError(reply, 404, 'المورد غير موجود', 'NOT_FOUND');
    const cats = (await db.query('SELECT category_id FROM supplier_category_links WHERE supplier_id=$1 AND company_id=$2', [id, co])).rows.map((r) => r.category_id);
    return reply.send({ ok: true, data: { supplier: sup, categoryIds: cats, categories: await listSupplierCategories(db, co, true), services: await listSupplierServices(db, co, id), canManage: canManage(req), canPrice: isFinancial(req) } });
  });
  app.put('/suppliers/:id/categories', auth, async (req, reply) => {
    if (!canManage(req)) return deny(reply);
    const p = z.object({ categoryIds: z.array(uuid).max(50) }).strict().safeParse(req.body);
    if (!p.success) return sendError(reply, 400, 'بيانات غير صالحة', 'VALIDATION');
    try { await tx((c) => setSupplierCategories(c, req.user!.companyId, idParam(req), p.data.categoryIds)); return reply.send({ ok: true }); } catch (e) { return handle(reply, e); }
  });
  app.put('/suppliers/:id/services', auth, async (req, reply) => {
    if (!canManage(req)) return deny(reply);
    const p = z.object({ items: z.array(z.object({ serviceId: uuid, isActive: z.boolean() }).strict()).min(1).max(60) }).strict().safeParse(req.body);
    if (!p.success) return sendError(reply, 400, 'بيانات غير صالحة', 'VALIDATION');
    try { await tx((c) => setSupplierServices(c, req.user!.companyId, req.user!.sub, idParam(req), p.data.items)); return reply.send({ ok: true }); } catch (e) { return handle(reply, e); }
  });
  app.get('/suppliers/:id/prices', auth, async (req, reply) => {
    if (!canPrices(req.user, 'view')) return deny(reply);
    reply.header('Cache-Control', 'no-store');
    return reply.send({ ok: true, data: await listSupplierPrices(getPool(), req.user!.companyId, idParam(req)) });
  });
  app.post('/suppliers/:id/prices', auth, async (req, reply) => {
    if (!canPrices(req.user, 'create')) return deny(reply);
    try { return reply.send({ ok: true, data: await tx((c) => addSupplierPrice(c, req.user!.companyId, req.user!.sub, idParam(req), req.body)) }); } catch (e) { return handle(reply, e); }
  });
  // تنبيه الموردين الحاليين الذين لم تُربط بهم خدمات + الربط الجماعي بقوائم يختارها المحاسب/المدير (لا ربط تلقائي بالتخمين)
  app.get('/suppliers-overview', auth, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    return reply.send({ ok: true, data: await listProcessingSuppliersOverview(getPool(), req.user!.companyId, canPrices(req.user, 'view')) });
  });
  app.get('/unlinked-suppliers', auth, async (req, reply) => reply.send({ ok: true, data: await listSuppliersWithoutServices(getPool(), req.user!.companyId) }));
  app.put('/bulk-services', auth, async (req, reply) => {
    if (!canManage(req)) return deny(reply);
    const p = z.object({ supplierIds: z.array(uuid).min(1).max(200), serviceIds: z.array(uuid).min(1).max(60) }).strict().safeParse(req.body);
    if (!p.success) return sendError(reply, 400, 'بيانات غير صالحة', 'VALIDATION');
    try { return reply.send({ ok: true, data: await tx((c) => bulkLinkSupplierServices(c, req.user!.companyId, req.user!.sub, p.data.supplierIds, p.data.serviceIds)) }); } catch (e) { return handle(reply, e); }
  });
  app.get('/suppliers/:id/opening-balance', auth, async (req, reply) => {
    if (!isFinancial(req)) return deny(reply);
    return reply.send({ ok: true, data: await supplierOpeningBalance(getPool(), req.user!.companyId, idParam(req)) });
  });
  app.get('/suppliers/:id/summary', auth, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const q = req.query as Record<string, string>;
    try {
      const data = await tx((c) => supplierExternalSummary(c, req.user!.companyId, idParam(req), { from: q.from || null, to: q.to || null, financial: isFinancial(req) }));
      return reply.send({ ok: true, data, canPrice: isFinancial(req) });
    } catch (e) { return handle(reply, e); }
  });
  // استلام مصنعية من البرنامج القديم: بلا إرسالية سابقة ولا حركة خروج؛ مفعّل لكل فرع في مرحلة الانتقال.
  app.post('/legacy-receipt', auth, async (req, reply) => {
    if (!canReceive(req)) return deny(reply);
    try { return reply.status(201).send({ ok: true, data: await tx((c) => createLegacyReceipt(c, req.user!.companyId, req.user!.sub, req.body)) }); } catch (e) { return handle(reply, e); }
  });

  // ── مصنعية النسيج/الدائري: إرسال خيوط من اللوتات القائمة واستلام قماش ناتج على دفعات ──
  const yarnCosts = (req: FastifyRequest) => isFinancial(req);
  app.post('/yarn-jobs', auth, async (req, reply) => {
    if (!canReceive(req) || !canYarn(req.user, 'external')) return deny(reply);
    try { return reply.status(201).send({ ok: true, data: await tx((c) => createYarnJob(c, req.user!.companyId, req.user!.sub, req.body)) }); } catch (e) { return handle(reply, e); }
  });
  app.get('/yarn-jobs', auth, async (req, reply) => {
    if (!canReceive(req)) return deny(reply);
    try { return reply.send({ ok: true, data: await tx((c) => listYarnJobs(c, req.user!.companyId)) }); } catch (e) { return handle(reply, e); }
  });
  app.get('/yarn-jobs/:id', auth, async (req, reply) => {
    if (!canReceive(req)) return deny(reply);
    try {
      const d = await tx((c) => getYarnJob(c, req.user!.companyId, idParam(req)));
      if (!yarnCosts(req)) d.batches = d.batches.map((b: Record<string, unknown>) => ({ ...b, yarn_cost: null, cost_currency: null }));
      return reply.send({ ok: true, data: d });
    } catch (e) { return handle(reply, e); }
  });
  app.post('/yarn-jobs/:id/receive', auth, async (req, reply) => {
    if (!canReceive(req)) return deny(reply);
    const body = (req.body ?? {}) as { yarn?: Array<{ wasteKg?: number }> };
    const waste = (body.yarn ?? []).some((y) => Number(y.wasteKg ?? 0) > 0);
    if (!canYarn(req.user, 'external') || (waste && !canYarn(req.user, 'settlement'))) return deny(reply);
    try {
      const d = await tx((c) => receiveYarnJob(c, req.user!.companyId, req.user!.sub, idParam(req), req.body));
      return reply.status(201).send({ ok: true, data: yarnCosts(req) ? d : { ...d, yarnCost: null, unitCost: null, costCurrency: null } });
    } catch (e) { return handle(reply, e); }
  });
  // عدد السن لكل إرسالية وخامة (للتسعير بالسن)
  app.get('/jobs/:id/tooth-counts', auth, async (req, reply) => {
    if (!isFinancial(req) && !canReceive(req)) return deny(reply);
    try { return reply.send({ ok: true, data: await tx((c) => listJobToothCounts(c, req.user!.companyId, idParam(req))) }); } catch (e) { return handle(reply, e); }
  });
  app.put('/jobs/:id/tooth-counts', auth, async (req, reply) => {
    if (!isFinancial(req)) return deny(reply);
    try { return reply.send({ ok: true, data: await tx((c) => setJobToothCount(c, req.user!.companyId, req.user!.sub, idParam(req), req.body)) }); } catch (e) { return handle(reply, e); }
  });
  // ── بيع المواد لجهة التصنيع ثم شراء الناتج ──
  app.get('/sell-buy', auth, async (req, reply) => {
    if (!isFinancial(req)) return deny(reply);
    try { return reply.send({ ok: true, data: await tx((c) => listSellBuyOrders(c, req.user!.companyId)) }); } catch (e) { return handle(reply, e); }
  });
  app.post('/sell-buy', auth, async (req, reply) => {
    if (!isFinancial(req)) return deny(reply);
    try { return reply.status(201).send({ ok: true, data: await tx((c) => createSellBuyOrder(c, req.user!.companyId, req.user!.sub, req.body)) }); } catch (e) { return handle(reply, e); }
  });
  app.get('/sell-buy/:id', auth, async (req, reply) => {
    if (!isFinancial(req)) return deny(reply);
    try { return reply.send({ ok: true, data: await tx((c) => getSellBuyOrder(c, req.user!.companyId, idParam(req))) }); } catch (e) { return handle(reply, e); }
  });
  app.post('/sell-buy/:id/docs', auth, async (req, reply) => {
    if (!isFinancial(req)) return deny(reply);
    try { return reply.status(201).send({ ok: true, data: await tx((c) => linkSellBuyDoc(c, req.user!.companyId, req.user!.sub, idParam(req), req.body)) }); } catch (e) { return handle(reply, e); }
  });
  app.delete('/sell-buy/:id/docs/:docId', auth, async (req, reply) => {
    if (!isFinancial(req)) return deny(reply);
    try { await tx((c) => unlinkSellBuyDoc(c, req.user!.companyId, idParam(req), (req.params as { docId: string }).docId)); return reply.send({ ok: true }); } catch (e) { return handle(reply, e); }
  });
  app.post('/sell-buy/:id/close', auth, async (req, reply) => {
    if (!isFinancial(req)) return deny(reply);
    try { await tx((c) => closeSellBuyOrder(c, req.user!.companyId, idParam(req))); return reply.send({ ok: true }); } catch (e) { return handle(reply, e); }
  });
};

/** شاشة المحاسب: مصنعيات بانتظار التسعير والفوترة، ومؤشرات المصنعية للوحة الإدارة. */
export const externalBillingRoutes: FastifyPluginAsync = async (app) => {
  const auth = { preHandler: authenticateRequest };
  app.addHook('onSend', async (_req, reply) => { reply.header('Cache-Control', 'no-store'); });
  app.get('/lines', auth, async (req, reply) => {
    if (!isFinancial(req)) return deny(reply);
    const q = req.query as Record<string, string>;
    try { return reply.send({ ok: true, data: await tx((c) => listBillingLines(c, req.user!.companyId, { supplierId: q.supplierId || null, status: q.status || null, jobId: q.jobId || null, search: q.search || null, from: q.from || null, to: q.to || null })) }); } catch (e) { return handle(reply, e); }
  });
  app.post('/lines/price', auth, async (req, reply) => {
    if (!isFinancial(req)) return deny(reply);
    try { return reply.send({ ok: true, data: await tx((c) => priceBillingLines(c, req.user!.companyId, req.user!.sub, req.body)) }); } catch (e) { return handle(reply, e); }
  });
  app.post('/lines/exclude', auth, async (req, reply) => {
    if (!isFinancial(req)) return deny(reply);
    const p = z.object({ ids: z.array(uuid).min(1).max(1000), exclude: z.boolean(), note: z.string().max(500).default('') }).strict().safeParse(req.body);
    if (!p.success) return sendError(reply, 400, 'بيانات غير صالحة', 'VALIDATION');
    try { return reply.send({ ok: true, data: await tx((c) => setBillingExcluded(c, req.user!.companyId, p.data.ids, p.data.exclude, p.data.note)) }); } catch (e) { return handle(reply, e); }
  });
  app.get('/invoices', auth, async (req, reply) => {
    if (!isFinancial(req)) return deny(reply);
    return reply.send({ ok: true, data: await listServiceInvoices(getPool(), req.user!.companyId, (req.query as Record<string, string>).supplierId || null) });
  });
  app.post('/invoices', auth, async (req, reply) => {
    if (!isFinancial(req)) return deny(reply);
    try { return reply.status(201).send({ ok: true, data: await tx((c) => createServiceInvoices(c, req.user!.companyId, req.user!.sub, req.body)) }); } catch (e) { return handle(reply, e); }
  });
  // فاتورة خدمات مصنعية مستقلة (بلا إرسالية أو استلام): لا حركة مخزنية ولا صنف وهمي
  app.post('/direct-invoices', auth, async (req, reply) => {
    if (!isFinancial(req)) return deny(reply);
    try { return reply.status(201).send({ ok: true, data: await tx((c) => createDirectServiceInvoice(c, req.user!.companyId, req.user!.sub, req.body)) }); } catch (e) { return handle(reply, e); }
  });
  app.post('/invoices/:id/void', auth, async (req, reply) => {
    if (!isFinancial(req)) return deny(reply);
    try { await tx((c) => voidServiceInvoice(c, req.user!.companyId, req.user!.sub, idParam(req))); return reply.send({ ok: true }); } catch (e) { return handle(reply, e); }
  });
};

/** مؤشرات المصنعية للوحة الإدارة (يُسجَّل داخل مسارات اللوحة بحارسها): المالي منها للمخوّل فقط من الخادم. */
export async function externalIndicatorsForUser(req: FastifyRequest) {
  return tx((c) => externalMfgIndicators(c, req.user!.companyId, isFinancial(req)));
}
