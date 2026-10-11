import { Router } from 'express';

const CHECK_TIMEOUT_MS = 2000;

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * Liveness + readiness. Readiness runs every registered dependency check and flips to 503
 * as soon as shutdown starts, so load balancers stop routing before connections close.
 */
export function createHealth() {
  /** @type {Map<string, () => Promise<unknown>>} */
  const checks = new Map();
  let shuttingDown = false;

  return {
    /** @param {string} name @param {() => Promise<unknown>} fn */
    addCheck(name, fn) {
      checks.set(name, fn);
    },
    setShuttingDown() {
      shuttingDown = true;
    },
    isShuttingDown: () => shuttingDown,
    async runChecks() {
      const results = {};
      let ok = !shuttingDown;
      await Promise.all(
        [...checks].map(async ([name, fn]) => {
          const started = Date.now();
          try {
            await withTimeout(Promise.resolve().then(fn), CHECK_TIMEOUT_MS);
            results[name] = { status: 'up', latencyMs: Date.now() - started };
          } catch (err) {
            ok = false;
            results[name] = { status: 'down', error: err.message };
          }
        }),
      );
      return { ok, results };
    },
    router() {
      const router = Router();
      router.get('/health/live', (_req, res) => res.json({ status: 'ok' }));
      router.get('/health/ready', async (_req, res) => {
        const { ok, results } = await this.runChecks();
        res.status(ok ? 200 : 503).json({
          status: ok ? 'ready' : shuttingDown ? 'shutting_down' : 'not_ready',
          checks: results,
        });
      });
      return router;
    },
  };
}
