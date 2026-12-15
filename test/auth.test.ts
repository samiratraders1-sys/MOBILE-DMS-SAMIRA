import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import type { NextFunction, Request, Response } from 'express';
import { authRequired, hashPassword, requireRole, signToken, verifyPassword, AuthUser } from '../src/auth.js';
import { config } from '../src/config.js';

const user: AuthUser = {
  id: '11111111-1111-1111-1111-111111111111',
  email: 'test@samira.example',
  role: 'admin',
  companyId: '22222222-2222-2222-2222-222222222222',
};

function mockRes() {
  const res: Partial<Response> & { statusCode?: number; body?: unknown } = {};
  res.status = ((code: number) => {
    res.statusCode = code;
    return res;
  }) as Response['status'];
  res.json = ((body: unknown) => {
    res.body = body;
    return res;
  }) as Response['json'];
  return res as Response & { statusCode?: number; body?: unknown };
}

describe('password hashing', () => {
  it('hashes and verifies a correct password', async () => {
    const hash = await hashPassword('superSecret123');
    assert.notEqual(hash, 'superSecret123');
    assert.equal(await verifyPassword('superSecret123', hash), true);
  });

  it('rejects a wrong password', async () => {
    const hash = await hashPassword('superSecret123');
    assert.equal(await verifyPassword('wrongPassword', hash), false);
  });
});

describe('JWT tokens', () => {
  it('signs a token that round-trips to the same user', () => {
    const token = signToken(user);
    const payload = jwt.verify(token, config.jwtSecret) as AuthUser;
    assert.equal(payload.id, user.id);
    assert.equal(payload.email, user.email);
    assert.equal(payload.role, user.role);
    assert.equal(payload.companyId, user.companyId);
  });

  it('rejects a token signed with a different secret', () => {
    const token = jwt.sign(user, 'a-completely-different-secret-value-123456');
    assert.throws(() => jwt.verify(token, config.jwtSecret));
  });
});

describe('authRequired middleware', () => {
  it('returns 401 without an Authorization header', async () => {
    const req = { headers: {} } as unknown as Request;
    const res = mockRes();
    let nextCalled = false;
    authRequired(req, res, (() => {
      nextCalled = true;
    }) as NextFunction);
    assert.equal(res.statusCode, 401);
    assert.equal(nextCalled, false);
  });

  it('returns 401 for a malformed header', async () => {
    const req = { headers: { authorization: 'Basic abc' } } as unknown as Request;
    const res = mockRes();
    authRequired(req, res, (() => {}) as NextFunction);
    assert.equal(res.statusCode, 401);
  });

  it('returns 401 for an invalid token', async () => {
    const req = { headers: { authorization: 'Bearer not.a.token' } } as unknown as Request;
    const res = mockRes();
    authRequired(req, res, (() => {}) as NextFunction);
    assert.equal(res.statusCode, 401);
  });

  it('accepts a valid token and attaches the user', async () => {
    const token = signToken(user);
    const req = { headers: { authorization: `Bearer ${token}` } } as unknown as Request;
    const res = mockRes();
    let nextCalled = false;
    authRequired(req, res, (() => {
      nextCalled = true;
    }) as NextFunction);
    assert.equal(nextCalled, true);
    const attached = (req as Request).user!;
    assert.equal(attached.id, user.id);
    assert.equal(attached.email, user.email);
    assert.equal(attached.role, user.role);
    assert.equal(attached.companyId, user.companyId);
  });
});

describe('requireRole middleware', () => {
  function makeReq(role: AuthUser['role']): Request {
    return { user: { ...user, role } } as unknown as Request;
  }

  it('allows a matching role', () => {
    const res = mockRes();
    let nextCalled = false;
    requireRole('admin')(makeReq('admin'), res, (() => {
      nextCalled = true;
    }) as NextFunction);
    assert.equal(nextCalled, true);
  });

  it('blocks a role outside the allowed list', () => {
    const res = mockRes();
    let nextCalled = false;
    requireRole('admin')(makeReq('sr'), res, (() => {
      nextCalled = true;
    }) as NextFunction);
    assert.equal(res.statusCode, 403);
    assert.equal(nextCalled, false);
  });
});
