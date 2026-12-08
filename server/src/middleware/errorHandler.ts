import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import { ArabicErrors } from '../utils/arabicErrors.js';

export function sendError(reply: FastifyReply, statusCode: number, message: string, code?: string) {
  return reply.status(statusCode).send({
    ok: false,
    message,
    code: code ?? 'ERROR',
  });
}

export function globalErrorHandler(
  error: FastifyError,
  _request: FastifyRequest,
  reply: FastifyReply,
) {
  if (error instanceof ZodError) {
    return sendError(reply, 400, ArabicErrors.validation, 'VALIDATION');
  }

  const pgCode = (error as { code?: string }).code;
  if (pgCode === 'P0001' && String(error.message).startsWith('تعارض تصنيف')) {
    return sendError(reply, 409, error.message, 'CLASSIFICATION_CONFLICT');
  }

  if (pgCode === 'STAGE_MISMATCH') {
    return sendError(reply, 409, error.message, 'STAGE_MISMATCH');
  }

  const status = error.statusCode ?? 500;
  const message =
    status >= 500 ? ArabicErrors.server : error.message || ArabicErrors.server;

  if (status >= 500) {
    console.error('[error]', error.message);
  }

  return sendError(reply, status, message, status >= 500 ? 'SERVER' : 'CLIENT');
}
