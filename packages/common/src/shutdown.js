/**
 * Graceful shutdown on SIGTERM/SIGINT:
 *  1. readiness → false (health.setShuttingDown)
 *  2. short drain delay so proxies notice
 *  3. stop accepting HTTP connections
 *  4. run the given steps in order (stop consumers → finish in-flight → close channel → close pools)
 * @param {{
 *   logger: import('pino').Logger,
 *   server?: import('node:http').Server,
 *   health?: { setShuttingDown(): void },
 *   steps?: { name: string, fn: () => Promise<unknown> | unknown }[],
 *   drainDelayMs?: number,
 *   timeoutMs?: number,
 * }} options
 */
export function registerGracefulShutdown({
  logger,
  server,
  health,
  steps = [],
  drainDelayMs = 1000,
  timeoutMs = 20000,
}) {
  let shuttingDown = false;

  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'Graceful shutdown started');
    const forceTimer = setTimeout(() => {
      logger.error('Graceful shutdown timed out, forcing exit');
      process.exit(1);
    }, timeoutMs);
    forceTimer.unref();

    health?.setShuttingDown();
    await new Promise((r) => setTimeout(r, drainDelayMs));

    if (server) {
      await new Promise((resolve) => {
        server.close(() => resolve());
        server.closeIdleConnections?.();
      });
      logger.info('HTTP server closed');
    }

    for (const step of steps) {
      try {
        await step.fn();
        logger.info({ step: step.name }, 'Shutdown step complete');
      } catch (err) {
        logger.error({ err, step: step.name }, 'Shutdown step failed');
      }
    }
    clearTimeout(forceTimer);
    logger.info('Shutdown complete');
    process.exit(0);
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  return shutdown;
}
