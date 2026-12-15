import { Router, Request, Response } from 'express';
import { query } from '../db.js';
import { config } from '../config.js';
import { asyncHandler } from '../asyncHandler.js';
import { AuthUser, authRequired, hashPassword, signToken, verifyPassword } from '../auth.js';

interface UserRow {
  id: string;
  email: string;
  name: string;
  role: AuthUser['role'];
  company_id: string | null;
  password_hash: string;
}

interface CompanyRow {
  id: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function toAuthUser(row: UserRow): AuthUser {
  return {
    id: row.id,
    email: row.email,
    role: row.role,
    companyId: row.company_id,
  };
}

export const authRouter = Router();

authRouter.post('/register', asyncHandler(async (req: Request, res: Response) => {
  const { email, password, name = '', companyName, role } = req.body ?? {};
  if (typeof email !== 'string' || !EMAIL_RE.test(email)) {
    res.status(400).json({ error: 'A valid email is required' });
    return;
  }
  if (typeof password !== 'string' || password.length < 8) {
    res.status(400).json({ error: 'Password must be at least 8 characters' });
    return;
  }

  const normalizedEmail = email.trim().toLowerCase();
  const existing = await query<UserRow>('SELECT id FROM users WHERE email = $1', [normalizedEmail]);
  if (existing.length > 0) {
    res.status(409).json({ error: 'An account with this email already exists' });
    return;
  }

  const resolvedRole: AuthUser['role'] = config.bootstrapAdminEmails.includes(normalizedEmail)
    ? 'admin'
    : role === 'admin' || role === 'manager'
      ? role
      : 'sr';

  let companyId: string | null = null;
  if (typeof companyName === 'string' && companyName.trim()) {
    const created = await query<CompanyRow>(
      'INSERT INTO companies (name) VALUES ($1) ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name RETURNING id',
      [companyName.trim()]
    );
    companyId = created[0]!.id;
  }

  const passwordHash = await hashPassword(password);
  const rows = await query<UserRow>(
    'INSERT INTO users (email, password_hash, name, role, company_id) VALUES ($1, $2, $3, $4, $5) RETURNING *',
    [normalizedEmail, passwordHash, typeof name === 'string' ? name : '', resolvedRole, companyId]
  );
  const user = toAuthUser(rows[0]!);
  res.status(201).json({ token: signToken(user), user });
}));

authRouter.post('/login', asyncHandler(async (req: Request, res: Response) => {
  const { email, password } = req.body ?? {};
  if (typeof email !== 'string' || !EMAIL_RE.test(email) || typeof password !== 'string' || !password) {
    res.status(400).json({ error: 'A valid email and password are required' });
    return;
  }
  const rows = await query<UserRow>(
    'SELECT * FROM users WHERE email = $1',
    [email.trim().toLowerCase()]
  );
  const row = rows[0];
  if (!row || !(await verifyPassword(password, row.password_hash))) {
    res.status(401).json({ error: 'Invalid email or password' });
    return;
  }
  const user = toAuthUser(row);
  res.json({ token: signToken(user), user });
}));

authRouter.get('/me', authRequired, (req: Request, res: Response) => {
  res.json({ user: req.user });
});
