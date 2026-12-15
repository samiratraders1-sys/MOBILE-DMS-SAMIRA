import { config } from './config.js';
import { buildApp } from './app.js';

async function startServer() {
  const app = buildApp();

  const server = app.listen(config.port, '0.0.0.0', () => {
    console.log(`samira-server running on http://localhost:${config.port}`);
  });

  const shutdown = () => {
    console.log('Shutting down...');
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.on('unhandledRejection', (reason) => {
    console.error('Unhandled rejection:', reason);
  });
}

startServer();
