import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AddressInfo } from 'node:net';
import { buildApp } from '../src/app.js';

const app = buildApp();
let server: ReturnType<typeof app.listen>;
let baseUrl: string;

before(async () => {
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => {
      const { port } = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
});

after(() => {
  server.close();
});

describe('GET /api/health', () => {
  it('responds ok-shaped JSON and reports database status', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { status: string; database: string; time: string };
    assert.equal(body.database, 'unavailable');
    assert.equal(body.status, 'degraded');
    assert.ok(body.time);
  });
});

describe('unknown routes and collections', () => {
  it('404s an unknown collection by name', async () => {
    const res = await fetch(`${baseUrl}/api/nonexistent`);
    assert.equal(res.status, 404);
    const body = (await res.json()) as { error: string };
    assert.match(body.error, /Unknown collection/);
  });

  it('404s anything else with JSON', async () => {
    const res = await fetch(`${baseUrl}/definitely/not/here`);
    assert.equal(res.status, 404);
    const body = (await res.json()) as { error: string };
    assert.equal(body.error, 'Not found');
  });
});

describe('authentication guard', () => {
  it('requires a bearer token for collection reads', async () => {
    const res = await fetch(`${baseUrl}/api/products`);
    assert.equal(res.status, 401);
    const body = (await res.json()) as { error: string };
    assert.equal(body.error, 'Authentication required');
  });

  it('returns graceful 500 JSON (no crash) when the database is unreachable', async () => {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'nobody@example.com', password: 'whatever123' }),
    });
    assert.equal(res.status, 500);
    const body = (await res.json()) as { error: string };
    assert.equal(body.error, 'Internal server error');
  });

  it('validates login input before touching the database', async () => {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'not-an-email', password: '' }),
    });
    assert.equal(res.status, 400);
  });
});

describe('AI endpoints without a configured key', () => {
  it('responds 503 on OCR when GEMINI_API_KEY is missing', async () => {
    const res = await fetch(`${baseUrl}/api/ai/ocr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: 'aGVsbG8=' }),
    });
    assert.equal(res.status, 503);
  });

  it('responds 400 on OCR without image data', async () => {
    const res = await fetch(`${baseUrl}/api/ai/ocr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(res.status, 400);
  });
});

describe('client error logging', () => {
  it('accepts an error payload and returns ok', async () => {
    const res = await fetch(`${baseUrl}/api/log-error`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'test error', stack: 'none' }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { ok: boolean };
    assert.equal(body.ok, true);
  });
});

describe('enterprise document downloads', () => {
  it('serves the blueprint PDF from the repository docs', async () => {
    const res = await fetch(`${baseUrl}/api/downloads/blueprint.pdf`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /^application\/pdf/);
    assert.match(res.headers.get('content-disposition') || '', /attachment/);
  });

  it('404s a document format that does not exist on disk', async () => {
    const res = await fetch(`${baseUrl}/api/downloads/does-not-exist.pdf`);
    assert.equal(res.status, 404);
  });
});

describe('CORS preflight', () => {
  it('answers OPTIONS with 204', async () => {
    const res = await fetch(`${baseUrl}/api/products`, {
      method: 'OPTIONS',
      headers: { Origin: 'http://localhost:5173' },
    });
    assert.equal(res.status, 204);
  });
});
