import { randomUUID } from 'node:crypto';
import express from 'express';
import pinoHttp from 'pino-http';
import { ZodError } from 'zod';
import { AppError } from './errors.js';
import { runWithContext } from './context.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Reads or creates X-Correlation-Id and binds it to the async context for the whole request. */
export function correlationIdMiddleware() {
  return (req, res, next) => {
    const incoming = req.get('x-correlation-id');
    const correlationId = incoming && UUID_RE.test(incoming) ? incoming : randomUUID();
    req.correlationId = correlationId;
    res.setHeader('X-Correlation-Id', correlationId);
    runWithContext({ correlationId }, next);
  };
}

/** Small set of safe default security headers (keeps us free of extra dependencies). */
export function securityHeaders() {
  return (_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  };
}

/**
 * Zod validation middleware. Parsed body replaces req.body; parsed query lives on req.validatedQuery
 * (Express 5 makes req.query a read-only getter).
 * @param {{ body?: import('zod').ZodTypeAny, query?: import('zod').ZodTypeAny, params?: import('zod').ZodTypeAny }} schemas
 */
export function validate(schemas) {
  return (req, _res, next) => {
    try {
      if (schemas.params) req.params = schemas.params.parse(req.params);
      if (schemas.query) req.validatedQuery = schemas.query.parse(req.query);
      if (schemas.body) req.body = schemas.body.parse(req.body ?? {});
      next();
    } catch (err) {
      next(err);
    }
  };
}

function errorBody(code, message, details, correlationId) {
  return { error: { code, message, details: details ?? {}, correlationId } };
}

export function notFoundHandler() {
  return (req, res) => {
    res
      .status(404)
      .json(errorBody('ROUTE_NOT_FOUND', `Route ${req.method} ${req.path} not found`, {}, req.correlationId));
  };
}

/** @param {import('pino').Logger} logger */
export function errorHandler(logger) {
  return (err, req, res, _next) => {
    let status = 500;
    let code = 'INTERNAL_ERROR';
    let message = 'Internal server error';
    let details = {};

    if (err instanceof AppError) {
      ({ status, code, message, details } = err);
    } else if (err instanceof ZodError) {
      status = 400;
      code = 'VALIDATION_ERROR';
      message = 'Request validation failed';
      details = { issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) };
    } else if (err?.type === 'entity.parse.failed') {
      status = 400;
      code = 'INVALID_JSON';
      message = 'Request body is not valid JSON';
    } else if (err?.type === 'entity.too.large') {
      status = 413;
      code = 'PAYLOAD_TOO_LARGE';
      message = 'Request body too large';
    }

    if (status >= 500) logger.error({ err }, 'Unhandled error');
    if (res.headersSent) return;
    res.status(status).json(errorBody(code, message, details, req.correlationId));
  };
}

/**
 * Builds an Express app with the middleware every ShipStream service shares.
 * The raw request body is kept on `req.rawBody` (needed for HMAC webhook verification).
 * @param {{ logger: import('pino').Logger, before?: import('express').RequestHandler[] }} options
 */
export function createBaseApp({ logger, before = [] }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true);
  app.use(correlationIdMiddleware());
  app.use(securityHeaders());
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => req.correlationId,
      autoLogging: { ignore: (req) => req.url.startsWith('/health') || req.url.startsWith('/metrics') },
      customLogLevel: (_req, res, err) =>
        err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
      serializers: {
        req: (req) => ({ method: req.method, url: req.url }),
        res: (res) => ({ statusCode: res.statusCode }),
      },
    }),
  );
  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        req.rawBody = buf;
      },
    }),
  );
  for (const mw of before) app.use(mw);
  return app;
}

/** Adds 404 + error handlers. Call after all routes are registered. */
export function finalizeApp(app, logger) {
  app.use(notFoundHandler());
  app.use(errorHandler(logger));
  return app;
}
