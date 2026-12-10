import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';

describe('WifiController (integration)', () => {
  let app: INestApplication;
  let baseUrl: string;

  const validModel = {
    layoutId: '1bhk',
    band: '5 GHz',
    router: { x: 2, z: 2, floor: 0 },
    rooms: [
      { id: 'living', name: 'Living room', x: 0, z: 0, w: 5, d: 4, floor: 0, kind: 'living' },
      { id: 'bed', name: 'Bedroom', x: 5, z: 0, w: 4, d: 4, floor: 0, kind: 'bed' },
    ],
    activities: [{ id: 1, name: 'Study desk', x: 7, z: 2, floor: 0 }],
  };

  beforeAll(async () => {
    process.env.DISABLE_RATE_LIMIT = 'true';
    process.env.ALERT_COOLDOWN_MS = '60000';
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  });

  afterAll(async () => {
    delete process.env.DISABLE_RATE_LIMIT;
    await app.close();
  });

  it('GET /api/health returns service status', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe('ok');
    expect(body.service).toBe('wifi-home-api');
  });

  it('POST /api/simulate rejects invalid payloads with 400', async () => {
    const res = await fetch(`${baseUrl}/api/simulate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ layoutId: '1bhk', band: '99 GHz', rooms: [] }),
    });
    expect(res.status).toBe(400);
  });

  it('POST /api/simulate returns room verdicts and coverage for valid payloads', async () => {
    const res = await fetch(`${baseUrl}/api/simulate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(validModel),
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.rooms).toHaveLength(2);
    expect(typeof body.coverage).toBe('number');
  });

  it('POST /api/projects and GET /api/projects/:id round-trip and return 404/400 properly', async () => {
    const saveRes = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        layoutId: '1bhk',
        band: '5 GHz',
        router: { x: 2, z: 2, floor: 0 },
        activities: [{ id: 1, name: 'TV', x: 1, z: 1, floor: 0 }],
      }),
    });
    expect(saveRes.status).toBe(201);
    const saved = await saveRes.json();
    expect(saved.id).toBeTruthy();

    const getRes = await fetch(`${baseUrl}/api/projects/${saved.id}`);
    expect(getRes.status).toBe(200);
    const loaded = await getRes.json();
    expect(loaded.layoutId).toBe('1bhk');

    const badIdRes = await fetch(`${baseUrl}/api/projects/not-a-uuid`);
    expect(badIdRes.status).toBe(400);

    const missingRes = await fetch(`${baseUrl}/api/projects/00000000-0000-0000-0000-000000000000`);
    expect(missingRes.status).toBe(404);
  });

  it('POST /api/alerts/coverage deduplicates repeated alerts within cooldown', async () => {
    const first = await fetch(`${baseUrl}/api/alerts/coverage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        layoutId: 'cooldown-test',
        coverage: 40,
        rooms: [{ id: 'bed', name: 'Bedroom', dbm: -74 }],
      }),
    });
    expect(first.status).toBe(202);
    const firstBody = await first.json();
    expect(firstBody.triggered).toBe(true);

    const second = await fetch(`${baseUrl}/api/alerts/coverage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        layoutId: 'cooldown-test',
        coverage: 40,
        rooms: [{ id: 'bed', name: 'Bedroom', dbm: -74 }],
      }),
    });
    expect(second.status).toBe(202);
    const secondBody = await second.json();
    expect(secondBody.triggered).toBe(false);
    expect(secondBody.deduplicated).toBe(true);
  });
});
