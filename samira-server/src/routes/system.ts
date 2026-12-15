import { Router, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { query } from '../db.js';

export const systemRouter = Router();

systemRouter.get('/api/health', async (_req: Request, res: Response) => {
  let database = 'ok';
  try {
    await query('SELECT 1');
  } catch {
    database = 'unavailable';
  }
  res.json({
    status: database === 'ok' ? 'ok' : 'degraded',
    database,
    time: new Date().toISOString(),
  });
});

systemRouter.post('/api/log-error', (req: Request, res: Response) => {
  console.error('=== CLIENT-SIDE RUNTIME ERROR ===');
  console.error(JSON.stringify(req.body, null, 2));
  console.error('=================================');
  try {
    const logLine = `[${new Date().toISOString()}] ${JSON.stringify(req.body, null, 2)}\n\n`;
    fs.appendFileSync(path.join(process.cwd(), 'client_errors.log'), logLine);
  } catch (err) {
    console.error('Failed to write client_errors.log:', err);
  }
  res.json({ ok: true });
});
