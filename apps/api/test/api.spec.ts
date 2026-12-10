import 'reflect-metadata';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module';

/**
 * Boots the real Nest application (validators, guards, interceptors and all) and
 * exercises every route the studio uses. Redis is intentionally absent so the
 * in-memory fallback is covered too.
 */
describe('SignalForge API', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let sample: any;
  let workspace: string;

  beforeAll(async () => {
    process.env.REDIS_URL = '';
    process.env.POWER_AUTOMATE_ENABLED = 'false';
    process.env.POWER_AUTOMATE_WEBHOOK_URL = '';
    process.env.API_KEY = '';
    workspace = `ws-test-${Math.random().toString(36).slice(2, 8)}`;

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: false }));
    await app.init();
    http = app.getHttpServer();

    const res = await request(http).get('/api/coverage/sample').expect(200);
    sample = res.body;
  }, 30_000);

  afterAll(async () => {
    await app?.close();
  });

  it('reports liveness, readiness and status', async () => {
    const health = await request(http).get('/api/health').expect(200);
    expect(health.body.status).toBe('ok');
    expect(health.body.redis).toBe('memory');

    await request(http).get('/api/health/ready').expect(200);

    const status = await request(http).get('/api/status').expect(200);
    expect(status.body.service).toBe('signalforge-api');
    expect(status.body.redis.mode).toBe('memory');
  });

  it('serves the demo duplex', () => {
    expect(sample.id).toBeTruthy();
    expect(sample.floors.length).toBeGreaterThanOrEqual(2);
    expect(sample.floors[0].rooms.length).toBeGreaterThan(0);
  });

  it('solves a field twice, serving the second from cache', async () => {
    const body = { project: sample, floorIndex: 0, band: '5', cellSize: 0.3 };

    const cold = await request(http).post('/api/coverage/field').send(body).expect(201);
    expect(cold.body.cached).toBe(false);
    expect(cold.body.cols).toBeGreaterThan(10);
    expect(cold.body.rows).toBeGreaterThan(10);
    expect(typeof cold.body.best).toBe('string');
    expect(Buffer.from(cold.body.best, 'base64').length).toBe(cold.body.cols * cold.body.rows * 2);
    expect(cold.body.stats.coveragePct).toBeGreaterThan(0);
    expect(cold.body.stats.coveragePct).toBeLessThanOrEqual(100);

    const warm = await request(http).post('/api/coverage/field').send(body).expect(201);
    expect(warm.body.cached).toBe(true);
    expect(warm.body.stats.coveragePct).toBe(cold.body.stats.coveragePct);
  }, 20_000);

  it('rejects an invalid band', async () => {
    await request(http)
      .post('/api/coverage/field')
      .send({ project: sample, floorIndex: 0, band: '900' })
      .expect(400);
  });

  it('optimizes an added access point without losing coverage', async () => {
    const res = await request(http)
      .post('/api/coverage/optimize')
      .send({ project: sample, floorIndex: 0, band: '5', mode: 'add-one', goalPct: 95 })
      .expect(201);

    expect(res.body.mode).toBe('add-one');
    expect(res.body.afterPct).toBeGreaterThanOrEqual(res.body.beforePct);
    expect(Array.isArray(res.body.added)).toBe(true);
    expect(res.body.candidates).toBeGreaterThan(0);
  }, 30_000);

  it('plans channels for every radio', async () => {
    const res = await request(http).post('/api/coverage/channels').send({ project: sample }).expect(201);
    expect(Array.isArray(res.body.plans)).toBe(true);
    expect(res.body.plans.length).toBeGreaterThan(0);
    expect(typeof res.body.conflictsBefore).toBe('number');
  });

  it('audits a plan with a numeric score and a headline', async () => {
    const res = await request(http)
      .post('/api/coverage/audit')
      .send({ project: sample, goalPct: 95 })
      .expect(201);

    expect(typeof res.body.audit.score).toBe('number');
    expect(res.body.audit.headline.length).toBeGreaterThan(0);
    expect(res.body.notification).toBeNull();

    const notified = await request(http)
      .post('/api/coverage/audit')
      .send({ project: sample, goalPct: 95, notify: true })
      .expect(201);
    expect(notified.body.notification.delivered).toBe(false);
  }, 20_000);

  it('calibrates against survey readings', async () => {
    const readings = [
      { floorId: sample.floors[0].id, x: 3, y: 2, band: '5', dbm: -58 },
      { floorId: sample.floors[0].id, x: 6, y: 4, band: '5', dbm: -66 },
      { floorId: sample.floors[0].id, x: 8, y: 6, band: '5', dbm: -71 },
    ];
    const res = await request(http)
      .post('/api/coverage/calibrate')
      .send({ project: sample, readings })
      .expect(201);

    expect(res.body.suggested).toBeTruthy();
    expect(res.body.after.rmse).toBeLessThanOrEqual(res.body.before.rmse + 0.001);
  });

  it('saves, lists, shares, resolves and deletes a plan', async () => {
    const project = { ...sample, id: `plan-${Date.now()}`, name: 'Test villa' };
    await request(http).post('/api/projects').send({ workspace, project }).expect(201);

    const list = await request(http).get(`/api/projects?workspace=${workspace}`).expect(200);
    expect(list.body.some((p: any) => p.id === project.id)).toBe(true);

    const one = await request(http).get(`/api/projects/${project.id}?workspace=${workspace}`).expect(200);
    expect(one.body.name).toBe('Test villa');

    const share = await request(http)
      .post(`/api/projects/${project.id}/share?workspace=${workspace}`)
      .send({})
      .expect(201);
    expect(share.body.token).toBeTruthy();

    const shared = await request(http).get(`/api/share/${share.body.token}`).expect(200);
    expect(shared.body.project.id).toBe(project.id);

    const updated = await request(http)
      .put(`/api/projects/${project.id}`)
      .send({ workspace, project: { ...project, name: 'Test villa (renamed)' } })
      .expect(200);
    expect(updated.body.name).toBe('Test villa (renamed)');

    await request(http).delete(`/api/projects/${project.id}?workspace=${workspace}`).expect(200);
    const after = await request(http).get(`/api/projects?workspace=${workspace}`).expect(200);
    expect(after.body.some((p: any) => p.id === project.id)).toBe(false);
  }, 20_000);

  it('runs an audit through the audits controller and sweeps the workspace', async () => {
    const project = { ...sample, id: `sweep-${Date.now()}`, name: 'Sweep plan' };
    await request(http).post('/api/projects').send({ workspace, project }).expect(201);

    const run = await request(http)
      .post('/api/audits/run')
      .send({ workspace, project, goalPct: 95, notify: false })
      .expect(201);
    expect(run.body.audit?.score ?? run.body.score).toBeTypeOf('number');

    const sweep = await request(http).post('/api/audits/sweep').send({ workspace, notify: false }).expect(201);
    expect(sweep.body.total).toBeGreaterThan(0);

    await request(http).delete(`/api/projects/${project.id}?workspace=${workspace}`).expect(200);
  }, 30_000);

  it('reports alert configuration and skips delivery when unconfigured', async () => {
    const config = await request(http).get('/api/alerts/config').expect(200);
    expect(config.body.configured).toBe(false);

    const test = await request(http).post('/api/alerts/test').send({}).expect(201);
    expect(test.body.delivered).toBe(false);
    expect(String(test.body.reason)).toMatch(/not configured|disabled/i);
  });

  it('exposes Prometheus metrics and an ops summary', async () => {
    const metrics = await request(http).get('/api/metrics').expect(200);
    expect(metrics.text).toContain('signalforge_http_requests_total');
    expect(metrics.text).toContain('signalforge_engine_info');

    const ops = await request(http).get('/api/ops/summary').expect(200);
    expect(ops.body.coverage.runs).toBeGreaterThan(0);
    expect(typeof ops.body.cache.hitRate).toBe('number');
  });
});
