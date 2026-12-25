/**
 * F4-01/F4-02 — probes /health/live e /health/ready.
 * Sem Docker/Postgres: pool falso injetado (probes só dependem de pool.query).
 */
import { describe, it, expect, vi } from 'vitest';
import { buildApp } from '../src/app.js';

const SECRET = 'secret-host.internal:5432 password=hunter2';

function fakePool(query: () => Promise<unknown>) {
  const spy = vi.fn(query);
  return { pool: { query: spy } as never, spy };
}

describe('GET /health/live (F4-01)', () => {
  it('200 com DB indisponível e sem chamar o DB', async () => {
    const { pool, spy } = fakePool(() => Promise.reject(new Error(SECRET)));
    const app = await buildApp({ pool });
    const res = await app.inject({ method: 'GET', url: '/health/live' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
    expect(spy).not.toHaveBeenCalled();
    await app.close();
  });

  it('público: sem Authorization não cai no guard', async () => {
    const { pool } = fakePool(() => Promise.resolve({ rows: [] }));
    const app = await buildApp({ pool });
    const res = await app.inject({ method: 'GET', url: '/health/live' });
    expect(res.statusCode).toBe(200);
    await app.close();
  });

  it('GET /health preservado (200 {status:ok}, sem DB)', async () => {
    const { pool, spy } = fakePool(() => Promise.reject(new Error(SECRET)));
    const app = await buildApp({ pool });
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
    expect(spy).not.toHaveBeenCalled();
    await app.close();
  });
});

describe('GET /health/ready (F4-02)', () => {
  it('200 {status:ready} com DB saudável e faz SELECT 1', async () => {
    const { pool, spy } = fakePool(() => Promise.resolve({ rows: [{ '?column?': 1 }] }));
    const app = await buildApp({ pool });
    const res = await app.inject({ method: 'GET', url: '/health/ready' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ready' });
    expect(spy).toHaveBeenCalledWith('SELECT 1');
    await app.close();
  });

  it('503 {status:unavailable} com falha, sem vazar erro interno', async () => {
    const { pool } = fakePool(() => Promise.reject(new Error(SECRET)));
    const app = await buildApp({ pool });
    const res = await app.inject({ method: 'GET', url: '/health/ready' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ status: 'unavailable', error: 'database unavailable' });
    expect(res.body).not.toContain('secret-host');
    expect(res.body).not.toContain('hunter2');
    await app.close();
  });

  it('público: sem Authorization não retorna 401', async () => {
    const { pool } = fakePool(() => Promise.resolve({ rows: [] }));
    const app = await buildApp({ pool });
    const res = await app.inject({ method: 'GET', url: '/health/ready' });
    expect(res.statusCode).not.toBe(401);
    await app.close();
  });
});

describe('GET /ready preservado (F4-02)', () => {
  it('mesma resposta de /health/ready: 200 e 503', async () => {
    const ok = fakePool(() => Promise.resolve({ rows: [] }));
    const appOk = await buildApp({ pool: ok.pool });
    const resOk = await appOk.inject({ method: 'GET', url: '/ready' });
    expect(resOk.statusCode).toBe(200);
    expect(resOk.json()).toEqual({ status: 'ready' });
    await appOk.close();

    const bad = fakePool(() => Promise.reject(new Error(SECRET)));
    const appBad = await buildApp({ pool: bad.pool });
    const resBad = await appBad.inject({ method: 'GET', url: '/ready' });
    expect(resBad.statusCode).toBe(503);
    expect(resBad.json()).toEqual({ status: 'unavailable', error: 'database unavailable' });
    expect(resBad.body).not.toContain('hunter2');
    await appBad.close();
  });
});
