import 'dotenv/config';
import { createApp } from './app';
import { bootstrap } from './bootstrap';
import { loadConfig } from './config';
import { logger } from './lib/logger';

const config = loadConfig();
const deps = await bootstrap(config);
const server = createApp(deps).listen(config.port, () => {
  logger.info({ port: config.port }, 'DocuMind API listening');
});

// Graceful shutdown: stop accepting requests, finish in-flight work, then close connections.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    logger.info({ signal }, 'shutting down');
    server.close(async () => {
      await deps.queue.close();
      await deps.db.close();
      process.exit(0);
    });
  });
}
