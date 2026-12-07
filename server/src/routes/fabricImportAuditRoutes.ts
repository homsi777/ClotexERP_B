import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { authenticateRequest } from '../middleware/auth.js';
import { sendError } from '../middleware/errorHandler.js';
import { ArabicErrors } from '../utils/arabicErrors.js';
import { canTaxonomy } from './fabricTaxonomyRoutes.js';
import { listAuditableBatches, runImportAudit } from '../services/fabricImportAuditService.js';

const uploadedRow = z.object({
  seq: z.number().int().min(1),
  itemName: z.string().max(300).default(''),
  itemCode: z.string().max(100).default(''),
  colorName: z.string().max(200).default(''),
  colorNameTr: z.string().max(200).optional().default(''),
  colorCode: z.string().max(100).default(''),
  lotNo: z.string().max(100).default(''),
  quantity: z.number().default(0),
  unit: z.string().max(40).default(''),
  barcode: z.string().max(100).optional().default(''),
});

const runBody = z.object({
  batchIds: z.array(z.string().uuid()).max(200).optional().default([]),
  files: z.array(z.object({
    fileName: z.string().max(255),
    batchId: z.string().uuid().nullable().optional(),
    rows: z.array(uploadedRow).max(50_000),
  })).max(20).optional().default([]),
});

/**
 * تدقيق الاستيرادات السابقة — قراءة فقط (SELECT). للمدير فقط في هذه المرحلة؛
 * صلاحية مستقلة «تدقيق الاستيرادات» تأتي مع مرحلة الصلاحيات.
 */
export const fabricImportAuditRoutes: FastifyPluginAsync = async (app) => {
  app.get('/batches', { preHandler: authenticateRequest }, async (req, reply) => {
    if (!canTaxonomy(req.user, 'audit_imports')) return sendError(reply, 403, ArabicErrors.forbidden, 'FORBIDDEN');
    return reply.send({ ok: true, data: await listAuditableBatches(req.user!.companyId) });
  });

  app.post('/run', { preHandler: authenticateRequest }, async (req, reply) => {
    if (!canTaxonomy(req.user, 'audit_imports')) return sendError(reply, 403, ArabicErrors.forbidden, 'FORBIDDEN');
    const parsed = runBody.safeParse(req.body);
    if (!parsed.success) return sendError(reply, 400, ArabicErrors.validation, 'VALIDATION');
    const report = await runImportAudit(req.user!.companyId, parsed.data);
    return reply.send({ ok: true, data: report });
  });
};
