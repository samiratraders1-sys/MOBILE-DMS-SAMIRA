import express, { NextFunction, Request, Response } from 'express';
import { config } from './config.js';
import { authRouter } from './routes/auth.js';
import { collectionsRouter } from './routes/collections.js';
import { aiRouter } from './routes/ai.js';
import { downloadsRouter } from './routes/downloads.js';
import { systemRouter } from './routes/system.js';

async function startServer() {
  const app = express();

  app.use(express.json({ limit: '10mb' }));

  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && (config.corsOrigins.includes('*') || config.corsOrigins.includes(origin))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    }
    if (req.method === 'OPTIONS') {
      res.sendStatus(204);
      return;
    }
    next();
  });

  app.use(systemRouter);
  app.use(downloadsRouter);
  app.use('/api/ai', aiRouter);
  app.use('/api/auth', authRouter);
  app.use('/api', collectionsRouter);

  app.use((_req: Request, res: Response) => {
    res.status(404).json({ error: 'Not found' });
  });

  app.use((error: Error & { statusCode?: number }, _req: Request, res: Response, _next: NextFunction) => {
    console.error('Unhandled error:', error);
    res.status(error.statusCode ?? 500).json({ error: 'Internal server error' });
  });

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
