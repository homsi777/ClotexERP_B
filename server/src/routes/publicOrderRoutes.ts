import type { FastifyPluginAsync } from 'fastify';
import { getPool } from '../db/pool.js';
import { publicOrderStatus } from '../services/orderShareLinkService.js';

// حد بسيط لكل IP: 60 طلباً/دقيقة (الرمز عالي العشوائية؛ الحد يمنع التخمين الآلي)
const hits = new Map<string, { n: number; t: number }>();
const limited = (ip: string) => {
  const now = Date.now(); const h = hits.get(ip);
  if (!h || now - h.t > 60_000) { hits.set(ip, { n: 1, t: now }); return false; }
  h.n += 1; return h.n > 60;
};

/** مسارات عامة بلا تسجيل دخول — قراءة فقط عبر رمز مشاركة. */
export const publicOrderRoutes: FastifyPluginAsync = async (app) => {
  app.get('/order-status/:token', async (req, reply) => {
    if (limited(req.ip)) return reply.status(429).send({ ok: false, message: 'طلبات كثيرة، حاول لاحقاً' });
    const { token } = req.params as { token: string };
    const db = await getPool().connect();
    try {
      const data = await publicOrderStatus(db, token);
      if (!data) return reply.status(404).send({ ok: false, message: 'الرابط غير صالح أو منتهٍ' });
      reply.header('Cache-Control', 'no-store'); reply.header('X-Robots-Tag', 'noindex');
      return { ok: true, data };
    } finally { db.release(); }
  });
};
