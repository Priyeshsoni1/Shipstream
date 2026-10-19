import { registerGracefulShutdown } from '@shipstream/common';
import { createAuthContainer, loadAuthConfig } from './container.js';

const container = createAuthContainer(loadAuthConfig());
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
    { name: 'background', fn: () => container.stopBackground() },
    { name: 'connections', fn: () => container.close() },
  ],
});
