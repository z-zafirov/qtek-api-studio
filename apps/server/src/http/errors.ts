import type { BlockReason, ErrorCode, ErrorEnvelope } from '@studio/contracts';
import type { ErrorRequestHandler, RequestHandler } from 'express';

type ErrorDetail = { path: string; message: string };
const MAX_DETAILS = 20;

export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly details?: ErrorDetail[],
    readonly reason?: BlockReason,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export class NotImplementedError extends AppError {
  constructor(message = 'Not implemented') {
    super(501, 'NOT_IMPLEMENTED', message);
    this.name = 'NotImplementedError';
  }
}

export const notFound: RequestHandler = (_req, res) => {
  const body: ErrorEnvelope = { error: { code: 'NOT_FOUND', message: 'Route not found' } };
  res.status(404).json(body);
};

function bodyParserType(err: unknown): string | undefined {
  if (typeof err === 'object' && err !== null && 'type' in err && typeof err.type === 'string') return err.type;
  return undefined;
}

export const errorMiddleware: ErrorRequestHandler = (err: unknown, _req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  const type = bodyParserType(err);
  let status = 500;
  let body: ErrorEnvelope = { error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } };
  if (type === 'entity.parse.failed') {
    status = 400;
    body = { error: { code: 'INVALID_JSON', message: 'Malformed JSON body' } };
  } else if (type === 'entity.too.large') {
    status = 413;
    body = { error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body too large' } };
  } else if (err instanceof AppError) {
    status = err.status;
    body = { error: { code: err.code, message: err.message } };
    if (err.reason !== undefined) body.error.reason = err.reason;
    if (err.details !== undefined && err.details.length > 0) body.error.details = err.details.slice(0, MAX_DETAILS);
  } else {
    console.error('Unhandled error:', err);
  }
  res.status(status).json(body);
};
