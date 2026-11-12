import { registerGracefulShutdown } from '@shipstream/common';
import { createNotificationContainer, loadNotificationConfig } from './container.js';

const container = createNotificationContainer(loadNotificationConfig());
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
    { name: 'messaging', fn: () => container.stopBackground() },
    { name: 'connections', fn: () => container.close() },
  ],
});
