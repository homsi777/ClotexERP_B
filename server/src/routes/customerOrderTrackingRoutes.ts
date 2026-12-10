import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { getPool } from '../db/pool.js';
import { sendError } from '../middleware/errorHandler.js';
import { orderArrivals } from '../services/orderArrivalService.js';
import { closeLineRemainder, listOrderLineTracking, orderLineTrackingLog, updateOrderLineTracking, STAGES, PRIORITIES } from '../services/customerOrderTrackingService.js';

const bool = z.preprocess((v) => v === 'true' || v === '1' || v === true, z.boolean());
const querySchema = z.object({
  q: z.string().max(100).optional(), customerId: z.string().uuid().optional(), stage: z.enum(STAGES).optional(),
  priority: z.enum(PRIORITIES).optional(), followUpUserId: z.string().uuid().optional(),
  overdue: bool.optional(), needsManufacture: bool.optional(), awaitingReservation: bool.optional(), partlyReady: bool.optional(),
  includeClosed: bool.optional(), dueFrom: z.string().date().optional(), dueTo: z.string().date().optional(),
  limit: z.coerce.number().int().min(1).max(1000).optional(), offset: z.coerce.number().int().min(0).optional(),
});
const date = z.string().date().nullable();
const updateSchema = z.object({
  stockQty: z.number().nonnegative().optional(), manufactureQty: z.number().nonnegative().optional(),
  stage: z.enum(STAGES).optional(), priority: z.enum(PRIORITIES).optional(),
  agreedDeliveryDate: date.optional(), expectedReadyDate: date.optional(),
  followUpUserId: z.string().uuid().nullable().optional(), note: z.string().max(1000).nullable().optional(),
  reason: z.string().max(500).optional(), tolerancePct: z.number().min(0).max(50).nullable().optional(),
}).strict();

// الصلاحية العامة (customers.view للقراءة / customers.manage للتعديل) تُفرض من خطاف customerOrderRoutes الأب.
export const customerOrderTrackingRoutes: FastifyPluginAsync = async (app) => {
  app.get('/tracking', async (req, reply) => {
    const q = querySchema.safeParse(req.query);
    if (!q.success) return sendError(reply, 400, 'مرشحات غير صالحة', 'VALIDATION');
    const db = await getPool().connect();
    try { return { ok: true, data: await listOrderLineTracking(db, req.user!, q.data) }; } finally { db.release(); }
  });
  // بضاعة متاحة مطابقة لبنود مفتوحة بحاجة لتأمين، مع توزيع مقترح (لا حجز تلقائي)
  app.get('/arrivals', async (req, reply) => {
    const q = z.object({ sinceDays: z.coerce.number().int().min(1).max(90).optional() }).safeParse(req.query);
    if (!q.success) return sendError(reply, 400, 'مرشحات غير صالحة', 'VALIDATION');
    const db = await getPool().connect();
    try { return { ok: true, data: await orderArrivals(db, req.user!.companyId, q.data.sinceDays ?? 7) }; } finally { db.release(); }
  });
  app.get('/tracking/lines/:lineId/log', async (req, reply) => {
    const { lineId } = req.params as { lineId: string };
    if (!z.string().uuid().safeParse(lineId).success) return sendError(reply, 400, 'معرف غير صالح', 'VALIDATION');
    const db = await getPool().connect();
    try { return { ok: true, data: await orderLineTrackingLog(db, req.user!.companyId, lineId) }; } finally { db.release(); }
  });
  app.put('/tracking/lines/:lineId', async (req, reply) => {
    const { lineId } = req.params as { lineId: string };
    if (!z.string().uuid().safeParse(lineId).success) return sendError(reply, 400, 'معرف غير صالح', 'VALIDATION');
    const body = updateSchema.safeParse(req.body ?? {});
    if (!body.success) return sendError(reply, 400, 'بيانات المتابعة غير صالحة', 'VALIDATION');
    const db = await getPool().connect();
    try {
      await db.query('BEGIN');
      const data = await updateOrderLineTracking(db, req.user!, lineId, body.data);
      await db.query('COMMIT');
      return { ok: true, data };
    } catch (e) {
      await db.query('ROLLBACK');
      const err = e as { code?: string; message: string };
      if (err.code === 'NOT_FOUND') return sendError(reply, 404, err.message, 'NOT_FOUND');
      if (err.code === 'CONFLICT') return sendError(reply, 409, err.message, 'CONFLICT');
      if (err.code === 'VALIDATION') return sendError(reply, 400, err.message, 'VALIDATION');
      throw e;
    } finally { db.release(); }
  });
  app.post('/tracking/lines/:lineId/close-remainder', async (req, reply) => {
    const { lineId } = req.params as { lineId: string };
    const body = z.object({ reason: z.string().trim().min(3).max(500) }).safeParse(req.body ?? {});
    if (!z.string().uuid().safeParse(lineId).success || !body.success) return sendError(reply, 400, 'السبب إلزامي', 'VALIDATION');
    const db = await getPool().connect();
    try {
      await db.query('BEGIN');
      const data = await closeLineRemainder(db, req.user!, lineId, body.data.reason);
      await db.query('COMMIT');
      return { ok: true, data };
    } catch (e) {
      await db.query('ROLLBACK');
      const err = e as { code?: string; message: string };
      if (err.code === 'NOT_FOUND') return sendError(reply, 404, err.message, 'NOT_FOUND');
      if (err.code === 'CONFLICT') return sendError(reply, 409, err.message, 'CONFLICT');
      if (err.code === 'VALIDATION') return sendError(reply, 400, err.message, 'VALIDATION');
      throw e;
    } finally { db.release(); }
  });
};
