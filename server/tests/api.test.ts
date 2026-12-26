import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FastifyInstance } from 'fastify';
import { AppDatabase } from '../src/db/index.js';
import { buildApp } from '../src/app.js';
import { EnvConfig } from '../src/config.js';
import { InternetCollector } from '../src/collectors/internetCollector.js';
import { BandwidthCollector } from '../src/collectors/bandwidthCollector.js';
import { SpeedtestCollector } from '../src/collectors/speedtestCollector.js';
import { LanScanner } from '../src/collectors/lanScanner.js';
import { ServiceMonitor } from '../src/collectors/serviceMonitor.js';
import { AlertManager } from '../src/alerts/alertManager.js';
import { DEFAULT_SETTINGS } from '../src/types.js';
import { SECRET_MASK } from '../src/utils/crypto.js';

describe('Fastify REST API', () => {
  let db: AppDatabase;
  let app: FastifyInstance;

  const config: EnvConfig = {
    port: 0,
    host: '127.0.0.1',
    dataDir: ':memory:',
    dbPath: ':memory:',
    adminPin: '4321',
    gatewayIp: '192.168.1.1',
    pingIntervalSec: 10,
    bandwidthIntervalSec: 3,
    lanScanIntervalSec: 60,
    speedtestIntervalMin: 120,
    retentionDays: 7,
  };

  beforeEach(async () => {
    db = new AppDatabase(':memory:');
    const events = new EventEmitter();
    const alerts = new AlertManager(db, () => {});
    const internet = new InternetCollector(db, 10, '192.168.1.1', () => {});
    const bandwidth = new BandwidthCollector(db, 3, () => {});
    const speedtest = new SpeedtestCollector(db, 120, () => {});
    const lan = new LanScanner(db, 60, () => {});
    const services = new ServiceMonitor(db, () => {});

    app = await buildApp(
      { db, config, events, internet, bandwidth, speedtest, lan, services, alerts },
      false
    );
  });

  afterEach(async () => {
    await app.close();
    db.close();
  });

  it('serves /api/health and /api/overview publicly', async () => {
    const health = await app.inject({ method: 'GET', url: '/api/health' });
    expect(health.statusCode).toBe(200);
    expect(health.json().status).toBe('ok');

    const overview = await app.inject({ method: 'GET', url: '/api/overview' });
    expect(overview.statusCode).toBe(200);
    expect(overview.json().adminPinRequired).toBe(true);
  });

  it('enforces ADMIN_PIN on mutating endpoints and allows CRUD with valid PIN', async () => {
    const unauth = await app.inject({
      method: 'POST',
      url: '/api/services',
      payload: { name: 'Cam', type: 'tcp', target: '192.168.1.5', port: 554 },
    });
    expect(unauth.statusCode).toBe(401);

    const bad = await app.inject({
      method: 'POST',
      url: '/api/services',
      headers: { 'x-admin-pin': '9999' },
      payload: { name: 'Cam', type: 'tcp', target: '192.168.1.5', port: 554 },
    });
    expect(bad.statusCode).toBe(401);

    // Reject shell injection even with valid PIN
    const injectAttempt = await app.inject({
      method: 'POST',
      url: '/api/services',
      headers: { 'x-admin-pin': '4321' },
      payload: { name: 'Evil', type: 'icmp', target: '1.1.1.1;id' },
    });
    expect(injectAttempt.statusCode).toBe(400);

    // Create valid service
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/services',
      headers: { 'x-admin-pin': '4321' },
      payload: { name: 'NAS SMB', type: 'tcp', target: '192.168.1.50', port: 445, enabled: false },
    });
    expect(createRes.statusCode).toBe(201);
    const id = createRes.json().id;

    // Delete it
    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/services/${id}`,
      headers: { 'x-admin-pin': '4321' },
    });
    expect(delRes.statusCode).toBe(200);
  });

  it('masks secrets in GET /api/settings and preserves them when re-saved masked', async () => {
    const put1 = await app.inject({
      method: 'PUT',
      url: '/api/settings',
      headers: { 'x-admin-pin': '4321' },
      payload: {
        ...DEFAULT_SETTINGS,
        channels: {
          ...DEFAULT_SETTINGS.channels,
          telegram: { enabled: true, botToken: '123456:ABCDEF_SECRET_9876', chatId: '1001' },
        },
        routerApi: {
          enabled: true,
          type: 'viettel_vht',
          host: '192.168.1.1',
          port: 443,
          useHttps: true,
          username: 'admin',
          password: 'MY_SUPER_MODEM_PASS',
        },
      },
    });
    expect(put1.statusCode).toBe(200);
    expect(put1.json().settings.channels.telegram.botToken).toContain(SECRET_MASK);
    expect(put1.json().settings.channels.telegram.botToken).not.toContain('ABCDEF_SECRET');
    expect(put1.json().settings.routerApi.password).toContain(SECRET_MASK);
    expect(put1.json().settings.routerApi.password).not.toContain('MY_SUPER_MODEM_PASS');

    // Save again sending masked token & modem password back
    const get1 = await app.inject({ method: 'GET', url: '/api/settings' });
    const maskedSettings = get1.json().settings;
    const put2 = await app.inject({
      method: 'PUT',
      url: '/api/settings',
      headers: { 'x-admin-pin': '4321' },
      payload: maskedSettings,
    });
    expect(put2.statusCode).toBe(200);

    // Underlying DB value must remain the original secrets
    const row = db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'app_settings'");
    expect(row?.value).toContain('123456:ABCDEF_SECRET_9876');
    expect(row?.value).toContain('MY_SUPER_MODEM_PASS');
  });

  it('returns 502 with error details when POST /api/metrics/speedtest/run fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () => new Response('forbidden', { status: 403 }))
    );
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/metrics/speedtest/run',
        headers: { 'x-admin-pin': '4321' },
      });
      expect(res.statusCode).toBe(502);
      const body = res.json();
      expect(body.error).toContain('403');
      expect(body.run.status).toBe('error');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
