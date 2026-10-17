import { randomUUID } from 'node:crypto';
import { AppError } from '@shipstream/common';
import { rateLimitRejections } from '@shipstream/metrics';

/**
 * Sliding-window-log limiter in one atomic Lua script (sorted set of request timestamps).
 * Returns { allowed (1|0), remaining, retryAfterMs }.
 */
export const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]
redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
local count = redis.call('ZCARD', key)
if count < limit then
  redis.call('ZADD', key, now, member)
  redis.call('PEXPIRE', key, window)
  return {1, limit - count - 1, 0}
end
local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
local retryAfter = window - (now - tonumber(oldest[2]))
if retryAfter < 0 then retryAfter = 0 end
return {0, 0, retryAfter}
`;

function ensureCommand(redis) {
  if (typeof redis.slidingWindow !== 'function') {
    redis.defineCommand('slidingWindow', { numberOfKeys: 1, lua: SLIDING_WINDOW_LUA });
  }
}

/**
 * Checks and records one hit.
 * @param {import('ioredis').Redis} redis
 * @param {{ key: string, windowMs: number, max: number, now?: number }} options
 */
export async function hit(redis, { key, windowMs, max, now = Date.now() }) {
  ensureCommand(redis);
  const [allowed, remaining, retryAfterMs] = await redis.slidingWindow(
    key,
    now,
    windowMs,
    max,
    `${now}:${randomUUID()}`,
  );
  return { allowed: allowed === 1, remaining: Number(remaining), retryAfterMs: Number(retryAfterMs) };
}

export const byIp = (req) => `ip:${req.ip}`;
export const byUserOrIp = (req) => (req.user ? `user:${req.user.id}` : `ip:${req.ip}`);

/**
 * Express middleware. Sets X-RateLimit-* headers and returns 429 + Retry-After when exceeded.
 * Fails open if Redis is unavailable (availability over strictness; Nginx limit_req still applies).
 * @param {{
 *   redis: import('ioredis').Redis,
 *   name: string,
 *   service: string,
 *   windowMs: number,
 *   max: number,
 *   keyGenerator?: (req: import('express').Request) => string,
 *   enabled?: boolean,
 * }} options
 */
export function rateLimit({
  redis,
  name,
  service,
  windowMs,
  max,
  keyGenerator = byUserOrIp,
  enabled = true,
}) {
  return async (req, res, next) => {
    if (!enabled) return next();
    const now = Date.now();
    let result;
    try {
      result = await hit(redis, { key: `rl:${service}:${name}:${keyGenerator(req)}`, windowMs, max, now });
    } catch {
      return next();
    }
    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(result.remaining));
    res.setHeader(
      'X-RateLimit-Reset',
      String(Math.ceil((now + (result.allowed ? windowMs : result.retryAfterMs)) / 1000)),
    );
    if (result.allowed) return next();

    const retryAfterSeconds = Math.max(1, Math.ceil(result.retryAfterMs / 1000));
    res.setHeader('Retry-After', String(retryAfterSeconds));
    rateLimitRejections.inc({ service, limiter: name });
    next(
      new AppError(429, 'RATE_LIMITED', 'Too many requests, please slow down', {
        retryAfterSeconds,
        limit: max,
      }),
    );
  };
}
