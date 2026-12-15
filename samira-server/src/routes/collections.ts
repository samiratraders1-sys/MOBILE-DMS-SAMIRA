import { Router, Request, Response } from 'express';
import { query } from '../db.js';
import { asyncHandler } from '../asyncHandler.js';
import { AuthUser, authRequired, requireRole } from '../auth.js';

interface ResourceDef {
  table: string;
  adminOnlyWrite: boolean;
}

const RESOURCES: Record<string, ResourceDef> = {
  products: { table: 'products', adminOnlyWrite: false },
  sales: { table: 'sales', adminOnlyWrite: false },
  collections: { table: 'collections', adminOnlyWrite: false },
  transactions: { table: 'transactions', adminOnlyWrite: false },
  'stock-movements': { table: 'stock_movements', adminOnlyWrite: false },
  'delivery-routes': { table: 'delivery_routes', adminOnlyWrite: false },
  expenses: { table: 'expenses', adminOnlyWrite: false },
  'damage-inventory': { table: 'damage_inventory', adminOnlyWrite: false },
  categories: { table: 'categories', adminOnlyWrite: false },
  'activity-logs': { table: 'activity_logs', adminOnlyWrite: false },
  licenses: { table: 'licenses', adminOnlyWrite: true },
  subscriptions: { table: 'subscriptions', adminOnlyWrite: true },
};

interface DocRow {
  id: string;
  company_id: string | null;
  data: Record<string, unknown>;
  created_at: Date;
  updated_at: Date;
}

interface UserCountRow {
  count: string;
}

function resolve(resource: string): ResourceDef | null {
  return Object.prototype.hasOwnProperty.call(RESOURCES, resource) ? RESOURCES[resource]! : null;
}

function scopeCompanyId(user: AuthUser): string | null {
  return user.role === 'admin' ? user.companyId : user.companyId;
}

function toResponse(row: DocRow) {
  return {
    id: row.id,
    companyId: row.company_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...row.data,
  };
}

export const collectionsRouter = Router();

collectionsRouter.use('/:resource', (req: Request, res: Response, next) => {
  const def = resolve(req.params.resource!);
  if (!def) {
    res.status(404).json({ error: `Unknown collection: ${req.params.resource}` });
    return;
  }
  res.locals.resource = def;
  next();
});

collectionsRouter.get('/:resource', authRequired, asyncHandler(async (req: Request, res: Response) => {
  const def = res.locals.resource as ResourceDef;
  const user = req.user!;
  const limit = Math.min(Math.max(Number(req.query.limit) || 200, 1), 1000);
  const offset = Math.max(Number(req.query.offset) || 0, 0);
  const companyId = scopeCompanyId(user);
  const params: unknown[] = [];
  let where = '';
  if (companyId) {
    params.push(companyId);
    where = `WHERE company_id = $${params.length}`;
  }
  const rows = await query<DocRow>(
    `SELECT * FROM ${def.table} ${where} ORDER BY created_at DESC LIMIT ${limit} OFFSET ${offset}`,
    params
  );
  res.json({ items: rows.map(toResponse), limit, offset });
}));

collectionsRouter.get('/:resource/:id', authRequired, asyncHandler(async (req: Request, res: Response) => {
  const def = res.locals.resource as ResourceDef;
  const user = req.user!;
  const companyId = scopeCompanyId(user);
  const params: unknown[] = [req.params.id];
  let where = 'id = $1';
  if (companyId) {
    params.push(companyId);
    where += ` AND company_id = $${params.length}`;
  }
  const rows = await query<DocRow>(`SELECT * FROM ${def.table} WHERE ${where}`, params);
  if (rows.length === 0) {
    res.status(404).json({ error: 'Document not found' });
    return;
  }
  res.json(toResponse(rows[0]!));
}));

collectionsRouter.post(
  '/:resource',
  authRequired,
  requireRole('admin', 'manager'),
  asyncHandler(async (req: Request, res: Response) => {
    const def = res.locals.resource as ResourceDef;
    if (def.adminOnlyWrite && req.user!.role !== 'admin') {
      res.status(403).json({ error: 'Insufficient permissions' });
      return;
    }
    const body = req.body ?? {};
    const { id, companyId, createdAt, updatedAt, ...data } = body;
    if (!id || typeof id !== 'string') {
      res.status(400).json({ error: 'A document id is required' });
      return;
    }
    const existing = await query(`SELECT id FROM ${def.table} WHERE id = $1`, [id]);
    if (existing.length > 0) {
      res.status(409).json({ error: 'Document with this id already exists' });
      return;
    }
    const rows = await query<DocRow>(
      `INSERT INTO ${def.table} (id, company_id, data) VALUES ($1, $2, $3) RETURNING *`,
      [id, req.user!.companyId, JSON.stringify(data)]
    );
    res.status(201).json(toResponse(rows[0]!));
  })
);

collectionsRouter.put(
  '/:resource/:id',
  authRequired,
  requireRole('admin', 'manager'),
  asyncHandler(async (req: Request, res: Response) => {
    const def = res.locals.resource as ResourceDef;
    if (def.adminOnlyWrite && req.user!.role !== 'admin') {
      res.status(403).json({ error: 'Insufficient permissions' });
      return;
    }
    const body = req.body ?? {};
    const { id, companyId, createdAt, updatedAt, ...data } = body;
    const params: unknown[] = [JSON.stringify(data), req.params.id];
    let where = 'id = $2';
    if (req.user!.companyId) {
      params.push(req.user!.companyId);
      where += ` AND company_id = $${params.length}`;
    }
    const rows = await query<DocRow>(
      `UPDATE ${def.table} SET data = $1, updated_at = now() WHERE ${where} RETURNING *`,
      params
    );
    if (rows.length === 0) {
      res.status(404).json({ error: 'Document not found' });
      return;
    }
    res.json(toResponse(rows[0]!));
  })
);

collectionsRouter.delete(
  '/:resource/:id',
  authRequired,
  requireRole('admin', 'manager'),
  asyncHandler(async (req: Request, res: Response) => {
    const def = res.locals.resource as ResourceDef;
    if (def.adminOnlyWrite && req.user!.role !== 'admin') {
      res.status(403).json({ error: 'Insufficient permissions' });
      return;
    }
    const params: unknown[] = [req.params.id];
    let where = 'id = $1';
    if (req.user!.companyId) {
      params.push(req.user!.companyId);
      where += ` AND company_id = $${params.length}`;
    }
    const rows = await query(`DELETE FROM ${def.table} WHERE ${where} RETURNING id`, params);
    if (rows.length === 0) {
      res.status(404).json({ error: 'Document not found' });
      return;
    }
    res.json({ ok: true, id: req.params.id });
  })
);

collectionsRouter.get('/:resource/stats/count', authRequired, asyncHandler(async (req, res) => {
  const def = res.locals.resource as ResourceDef;
  const user = req.user!;
  const params: unknown[] = [];
  let where = '';
  if (user.companyId) {
    params.push(user.companyId);
    where = `WHERE company_id = $1`;
  }
  const rows = await query<UserCountRow>(`SELECT count(*) AS count FROM ${def.table} ${where}`, params);
  res.json({ count: Number(rows[0]!.count) });
}));

export const COLLECTION_ROUTES = Object.keys(RESOURCES);
