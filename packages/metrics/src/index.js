import client from 'prom-client';

/**
 * One registry per process. Every metric carries a `service` label so the same code works
 * whether services run as separate containers or together inside one serverless function.
 */
export const register = new client.Registry();
client.collectDefaultMetrics({ register });

export const httpRequestDuration = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request latency',
  labelNames: ['service', 'method', 'route', 'status'],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [register],
});

export const eventsPublished = new client.Counter({
  name: 'events_published_total',
  help: 'Events published to RabbitMQ (confirmed by broker)',
  labelNames: ['service', 'event_type'],
  registers: [register],
});

export const eventsConsumed = new client.Counter({
  name: 'events_consumed_total',
  help: 'Events consumed, by outcome',
  labelNames: ['service', 'event_type', 'result'],
  registers: [register],
});

export const outboxPending = new client.Gauge({
  name: 'outbox_pending',
  help: 'Unpublished outbox rows',
  labelNames: ['service'],
  registers: [register],
});

export const outboxPublishLag = new client.Histogram({
  name: 'outbox_publish_lag_seconds',
  help: 'Time between outbox insert and broker confirm',
  labelNames: ['service'],
  buckets: [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 30, 60, 300],
  registers: [register],
});

export const cacheRequests = new client.Counter({
  name: 'cache_requests_total',
  help: 'Cache lookups by result',
  labelNames: ['service', 'cache', 'result'],
  registers: [register],
});

export const rateLimitRejections = new client.Counter({
  name: 'rate_limit_rejections_total',
  help: 'Requests rejected with 429',
  labelNames: ['service', 'limiter'],
  registers: [register],
});

export const stockReservationConflicts = new client.Counter({
  name: 'stock_reservation_conflicts_total',
  help: 'Reservation attempts rejected because stock was insufficient at update time',
  labelNames: ['service'],
  registers: [register],
});

export const queueDepth = new client.Gauge({
  name: 'rabbitmq_queue_depth',
  help: 'Messages waiting in a service queue (main / dlq)',
  labelNames: ['service', 'queue'],
  registers: [register],
});

export const sagaTransitions = new client.Counter({
  name: 'order_saga_transitions_total',
  help: 'Order state transitions',
  labelNames: ['service', 'to_status'],
  registers: [register],
});

/** Records request latency with the matched route template (low cardinality). */
export function httpMetricsMiddleware(service) {
  return (req, res, next) => {
    const end = httpRequestDuration.startTimer();
    res.on('finish', () => {
      const route = req.route?.path
        ? `${req.baseUrl}${req.route.path}`
        : res.statusCode === 404
          ? 'unmatched'
          : 'other';
      end({ service, method: req.method, route, status: String(res.statusCode) });
    });
    next();
  };
}

export function metricsHandler() {
  return async (_req, res) => {
    res.setHeader('Content-Type', register.contentType);
    res.end(await register.metrics());
  };
}
