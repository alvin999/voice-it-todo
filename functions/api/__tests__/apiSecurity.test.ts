import { describe, expect, it } from 'vitest';
import { onRequest } from '../[[route]]';

function createMockContext(request: Request) {
  const env = {
    APP_ORIGIN: 'https://app.example.com',
    DB: {
      prepare: () => ({
        bind: () => ({
          first: async () => null,
          all: async () => ({ results: [] }),
          run: async () => ({ meta: { changes: 0 } }),
        }),
      }),
      batch: async () => [],
    },
  };

  return {
    request,
    env,
    params: {},
    data: {},
    functionPath: '',
    waitUntil: () => {},
    passThroughOnException: () => {},
    next: async () => new Response('Not Found', { status: 404 }),
  } as unknown as Parameters<typeof onRequest>[0];
}

describe('API security middleware', () => {
  it('sets strict security headers on GET /api/health', async () => {
    const req = new Request('https://app.example.com/api/health', { method: 'GET' });
    const res = await onRequest(createMockContext(req));

    expect(res.status).toBe(200);
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('X-Frame-Options')).toBe('DENY');
    expect(res.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(res.headers.get('Content-Security-Policy')).toBe(
      "default-src 'none'; frame-ancestors 'none'"
    );
  });

  it('blocks state-changing requests missing Origin and Referer', async () => {
    const req = new Request('https://app.example.com/api/auth/logout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    const res = await onRequest(createMockContext(req));
    expect(res.status).toBe(403);
  });

  it('blocks state-changing requests from disallowed Origins', async () => {
    const req = new Request('https://app.example.com/api/auth/logout', {
      method: 'POST',
      headers: {
        Origin: 'https://evil.example.net',
        'Content-Type': 'application/json',
      },
    });
    const res = await onRequest(createMockContext(req));
    expect(res.status).toBe(403);
  });

  it('blocks simple form Content-Types on state-changing requests', async () => {
    const req = new Request('https://app.example.com/api/auth/logout', {
      method: 'POST',
      headers: {
        Origin: 'https://app.example.com',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
    });
    const res = await onRequest(createMockContext(req));
    expect(res.status).toBe(415);
  });

  it('allows valid same-origin JSON state-changing requests', async () => {
    const req = new Request('https://app.example.com/api/auth/logout', {
      method: 'POST',
      headers: {
        Origin: 'https://app.example.com',
        'Content-Type': 'application/json',
      },
    });
    const res = await onRequest(createMockContext(req));
    expect(res.status).toBe(200);
  });
});
