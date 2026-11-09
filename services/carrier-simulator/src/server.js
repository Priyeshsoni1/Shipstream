import { registerGracefulShutdown } from '@shipstream/common';
import { createSimulatorContainer, loadSimulatorConfig } from './container.js';

const container = createSimulatorContainer(loadSimulatorConfig());
const { app, config, logger, health } = container;

await container.startBackground();
const server = app.listen(config.port, () =>
  logger.info({ port: config.port }, `${config.service} listening`),
);

registerGracefulShutdown({
  logger,
  server,
  health,
  steps: [
    { name: 'simulator', fn: () => container.stopBackground() },
    { name: 'connections', fn: () => container.close() },
  ],
});
