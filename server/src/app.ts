import Fastify, { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { AppDatabase } from './db/index.js';
import { EnvConfig, getSettings, saveSettings } from './config.js';
import {
  AlertEvent,
  AppSettings,
  BandwidthSample,
  InternetSample,
  LanDevice,
  MonitoredService,
  SpeedtestRun,
} from './types.js';
import { isMaskedSecret, maskSecret, safeComparePin } from './utils/crypto.js';
import { hostOrIpSchema, httpTargetSchema, normalizeMac } from './utils/network.js';
import { InternetCollector } from './collectors/internetCollector.js';
import { BandwidthCollector } from './collectors/bandwidthCollector.js';
import { SpeedtestCollector } from './collectors/speedtestCollector.js';
import { LanScanner } from './collectors/lanScanner.js';
import { ServiceMonitor } from './collectors/serviceMonitor.js';
import { testVhtOntConnection } from './collectors/providers/vhtOntProvider.js';
import { AlertManager } from './alerts/alertManager.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export interface AppServices {
  db: AppDatabase;
  config: EnvConfig;
  events: EventEmitter;
  internet: InternetCollector;
  bandwidth: BandwidthCollector;
  speedtest: SpeedtestCollector;
  lan: LanScanner;
  services: ServiceMonitor;
  alerts: AlertManager;
}

const RANGE_MS: Record<string, number> = {
  '15m': 15 * 60_000,
  '1h': 60 * 60_000,
  '6h': 6 * 60 * 60_000,
  '24h': 24 * 60 * 60_000,
};

const createServiceSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    type: z.enum(['icmp', 'tcp', 'http']),
    target: z.string().trim().min(1).max(253),
    port: z.number().int().min(1).max(65535).nullable().optional(),
    interval_sec: z.number().int().min(10).max(3600).default(30),
    timeout_ms: z.number().int().min(500).max(15000).default(3000),
    fail_threshold: z.number().int().min(1).max(10).default(2),
    enabled: z.boolean().default(true),
  })
  .superRefine((data, ctx) => {
    if (data.type === 'http') {
      const check = httpTargetSchema.safeParse(data.target);
      if (!check.success) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['target'],
          message: 'URL HTTP/HTTPS không hợp lệ',
        });
      }
    } else {
      const check = hostOrIpSchema.safeParse(data.target);
      if (!check.success) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['target'],
          message: 'Địa chỉ IP hoặc hostname không hợp lệ',
        });
      }
      if (data.type === 'tcp' && !data.port) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['port'],
          message: 'Kiểm tra TCP yêu cầu số cổng (port)',
        });
      }
    }
  });

const updateServiceSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  type: z.enum(['icmp', 'tcp', 'http']).optional(),
  target: z.string().trim().min(1).max(253).optional(),
  port: z.number().int().min(1).max(65535).nullable().optional(),
  interval_sec: z.number().int().min(10).max(3600).optional(),
  timeout_ms: z.number().int().min(500).max(15000).optional(),
  fail_threshold: z.number().int().min(1).max(10).optional(),
  enabled: z.boolean().optional(),
});

const patchDeviceSchema = z.object({
  custom_name: z.string().trim().max(80).nullable().optional(),
  category: z
    .enum(['unknown', 'router', 'phone', 'laptop', 'pc', 'camera', 'nas', 'iot', 'tv', 'printer', 'server'])
    .optional(),
  is_trusted: z.boolean().optional(),
  is_critical: z.boolean().optional(),
});

const updateSettingsSchema = z.object({
  alerts: z.object({
    cooldownMin: z.number().int().min(1).max(120),
    latencyThresholdMs: z.number().int().min(20).max(2000),
    packetLossThresholdPct: z.number().min(1).max(100),
    minDownloadMbps: z.number().min(0).max(10000),
    onWanDown: z.boolean(),
    onDegraded: z.boolean(),
    onServiceDown: z.boolean(),
    onCriticalDevice: z.boolean(),
    onUnknownDevice: z.boolean(),
    onLowSpeed: z.boolean(),
  }),
  channels: z.object({
    telegram: z.object({
      enabled: z.boolean(),
      botToken: z.string().trim().max(256),
      chatId: z.string().trim().max(64),
    }),
    discord: z.object({
      enabled: z.boolean(),
      webhookUrl: z.string().trim().max(512),
    }),
    email: z.object({
      enabled: z.boolean(),
      host: z.string().trim().max(253),
      port: z.number().int().min(1).max(65535),
      secure: z.boolean(),
      user: z.string().trim().max(253),
      pass: z.string().max(256),
      from: z.string().trim().max(253),
      to: z.string().trim().max(253),
    }),
  }),
  bandwidth: z
    .object({
      mode: z.enum(['auto', 'router_api', 'nic', 'upnp_any']),
    })
    .default({ mode: 'auto' }),
  routerApi: z
    .object({
      enabled: z.boolean(),
      type: z.enum(['viettel_vht']).default('viettel_vht'),
      host: z.string().trim().max(253),
      port: z.number().int().min(1).max(65535),
      useHttps: z.boolean(),
      username: z.string().trim().max(64),
      password: z.string().max(128),
    })
    .default({
      enabled: false,
      type: 'viettel_vht',
      host: '192.168.1.1',
      port: 443,
      useHttps: true,
      username: 'admin',
      password: '',
    }),
  snmp: z.object({
    enabled: z.boolean(),
    host: z.string().trim().max(253),
    community: z.string().trim().max(128),
    interfaceIndex: z.number().int().min(1).max(65535).nullable(),
  }),
  speedtest: z.object({
    intervalMin: z.number().int().min(0).max(1440),
  }),
});

function maskSettings(settings: AppSettings): AppSettings {
  return {
    ...settings,
    channels: {
      telegram: {
        ...settings.channels.telegram,
        botToken: maskSecret(settings.channels.telegram.botToken),
      },
      discord: {
        ...settings.channels.discord,
        webhookUrl: maskSecret(settings.channels.discord.webhookUrl),
      },
      email: {
        ...settings.channels.email,
        pass: maskSecret(settings.channels.email.pass),
      },
    },
    routerApi: {
      ...settings.routerApi,
      password: maskSecret(settings.routerApi.password),
    },
    snmp: {
      ...settings.snmp,
      community: settings.snmp.community === 'public' ? 'public' : maskSecret(settings.snmp.community),
    },
  };
}

export async function buildApp(svc: AppServices, serveStatic = true): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  await app.register(cors, { origin: true });

  const adminPin = svc.config.adminPin;

  const requirePin = async (req: FastifyRequest, reply: FastifyReply) => {
    if (!adminPin) return;
    const provided = String(req.headers['x-admin-pin'] ?? '');
    if (!safeComparePin(provided, adminPin)) {
      return reply.code(401).send({ error: 'Mã PIN quản trị không chính xác hoặc bị thiếu.' });
    }
  };

  app.get('/api/health', async () => ({
    status: 'ok',
    uptimeSec: Math.round(process.uptime()),
    ts: Date.now(),
  }));

  app.post('/api/auth/verify-pin', async (req, reply) => {
    if (!adminPin) return { ok: true, required: false };
    const body = (req.body ?? {}) as { pin?: string };
    const ok = safeComparePin(body.pin, adminPin);
    if (!ok) return reply.code(401).send({ ok: false, error: 'Sai mã PIN' });
    return { ok: true, required: true };
  });

  app.get('/api/overview', async () => {
    const now = Date.now();
    const cut24h = now - 24 * 60 * 60 * 1000;

    const latestInternet =
      svc.internet.getLatestSample() ??
      svc.db.get<InternetSample>('SELECT * FROM internet_samples ORDER BY ts DESC LIMIT 1') ??
      null;

    const uptimeRow = svc.db.get<{ total: number; up: number | null }>(
      `SELECT COUNT(*) as total,
              SUM(CASE WHEN status IN ('online', 'degraded') THEN 1 ELSE 0 END) as up
       FROM internet_samples WHERE ts >= ?`,
      cut24h
    );
    const uptime24h =
      uptimeRow && uptimeRow.total > 0
        ? Number((((uptimeRow.up ?? 0) / uptimeRow.total) * 100).toFixed(2))
        : null;

    const latestSpeedtest =
      svc.db.get<SpeedtestRun>(
        "SELECT * FROM speedtest_runs WHERE status = 'ok' ORDER BY ts DESC LIMIT 1"
      ) ?? null;

    const services = svc.services.getServicesWithStats();
    const devices = svc.db.all<LanDevice>(
      'SELECT * FROM lan_devices ORDER BY is_online DESC, is_trusted ASC, is_critical DESC, last_seen DESC'
    );
    const recentAlerts = svc.db.all<AlertEvent>(
      'SELECT * FROM alert_events ORDER BY ts DESC LIMIT 20'
    );

    const openOutage = svc.db.get<{ started_at: number; category: string }>(
      'SELECT started_at, category FROM outage_queue WHERE ended_at IS NULL ORDER BY id DESC LIMIT 1'
    );

    return {
      ts: now,
      adminPinRequired: Boolean(adminPin),
      gatewayIp: svc.internet.getGatewayIp(),
      publicIp: svc.internet.getPublicIp(),
      internet: {
        latest: latestInternet,
        uptime24h,
        activeOutageStartedAt: openOutage?.started_at ?? null,
      },
      bandwidth: svc.bandwidth.getState(),
      speedtest: {
        latest: latestSpeedtest,
        isRunning: svc.speedtest.isRunning(),
      },
      services,
      devices: {
        total: devices.length,
        online: devices.filter((d) => d.is_online === 1).length,
        unknown: devices.filter((d) => d.is_trusted === 0).length,
        criticalOffline: devices.filter((d) => d.is_critical === 1 && d.is_online === 0).length,
      },
      recentAlerts,
    };
  });

  // Server-Sent Events realtime stream
  app.get('/api/events', async (req, reply) => {
    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });

    const sendEvent = (event: string, data: unknown) => {
      if (raw.writableEnded) return;
      raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    sendEvent('connected', { ts: Date.now() });

    const onInternet = (payload: unknown) => sendEvent('internet', payload);
    const onBandwidth = (payload: unknown) => sendEvent('bandwidth', payload);
    const onSpeedtest = (payload: unknown) => sendEvent('speedtest', payload);
    const onDevices = (payload: unknown) => sendEvent('devices', payload);
    const onServices = (payload: unknown) => sendEvent('services', payload);
    const onAlert = (payload: unknown) => sendEvent('alert', payload);

    svc.events.on('internet', onInternet);
    svc.events.on('bandwidth', onBandwidth);
    svc.events.on('speedtest', onSpeedtest);
    svc.events.on('devices', onDevices);
    svc.events.on('services', onServices);
    svc.events.on('alert', onAlert);

    const keepAlive = setInterval(() => {
      if (!raw.writableEnded) raw.write(': ping\n\n');
    }, 15_000);

    req.raw.on('close', () => {
      clearInterval(keepAlive);
      svc.events.off('internet', onInternet);
      svc.events.off('bandwidth', onBandwidth);
      svc.events.off('speedtest', onSpeedtest);
      svc.events.off('devices', onDevices);
      svc.events.off('services', onServices);
      svc.events.off('alert', onAlert);
    });
  });

  app.get('/api/metrics/internet', async (req) => {
    const query = req.query as { range?: string };
    const ms = RANGE_MS[query.range ?? '1h'] ?? RANGE_MS['1h'];
    const since = Date.now() - ms;
    const rows = svc.db.all<InternetSample>(
      'SELECT * FROM internet_samples WHERE ts >= ? ORDER BY ts ASC',
      since
    );
    return { range: query.range ?? '1h', samples: rows };
  });

  app.get('/api/metrics/bandwidth', async (req) => {
    const query = req.query as { range?: string };
    const ms = RANGE_MS[query.range ?? '1h'] ?? RANGE_MS['1h'];
    const since = Date.now() - ms;
    const rows = svc.db.all<BandwidthSample>(
      'SELECT * FROM bandwidth_samples WHERE ts >= ? ORDER BY ts ASC',
      since
    );
    return {
      range: query.range ?? '1h',
      state: svc.bandwidth.getState(),
      samples: rows,
    };
  });

  app.get('/api/metrics/speedtest', async (req) => {
    const query = req.query as { limit?: string };
    const limit = Math.max(1, Math.min(100, Number.parseInt(query.limit ?? '20', 10) || 20));
    const runs = svc.db.all<SpeedtestRun>(
      'SELECT * FROM speedtest_runs ORDER BY ts DESC LIMIT ?',
      limit
    );
    return { isRunning: svc.speedtest.isRunning(), runs };
  });

  app.post('/api/metrics/speedtest/run', { preHandler: requirePin }, async (_req, reply) => {
    if (svc.speedtest.isRunning()) {
      return reply.code(409).send({ error: 'Đang chạy Speedtest, vui lòng đợi.' });
    }
    const run = await svc.speedtest.runOnce();
    if (run.status === 'error') {
      return reply.code(502).send({ error: run.error || 'Speedtest thất bại', run });
    }
    return run;
  });

  app.get('/api/devices', async () => {
    const devices = svc.db.all<LanDevice>(
      'SELECT * FROM lan_devices ORDER BY is_online DESC, is_trusted ASC, is_critical DESC, last_seen DESC'
    );
    return { devices };
  });

  app.post('/api/devices/scan', { preHandler: requirePin }, async () => {
    const devices = await svc.lan.scanOnce();
    return { devices };
  });

  app.patch('/api/devices/:mac', { preHandler: requirePin }, async (req, reply) => {
    const params = req.params as { mac: string };
    const mac = normalizeMac(decodeURIComponent(params.mac));
    if (!mac) return reply.code(400).send({ error: 'Địa chỉ MAC không hợp lệ' });

    const existing = svc.db.get<LanDevice>('SELECT * FROM lan_devices WHERE mac = ?', mac);
    if (!existing) return reply.code(404).send({ error: 'Không tìm thấy thiết bị' });

    const parsed = patchDeviceSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Dữ liệu không hợp lệ', details: parsed.error.flatten() });
    }
    const data = parsed.data;
    svc.db.run(
      `UPDATE lan_devices
       SET custom_name = ?, category = ?, is_trusted = ?, is_critical = ?
       WHERE mac = ?`,
      data.custom_name !== undefined ? data.custom_name : existing.custom_name,
      data.category ?? existing.category,
      data.is_trusted !== undefined ? (data.is_trusted ? 1 : 0) : existing.is_trusted,
      data.is_critical !== undefined ? (data.is_critical ? 1 : 0) : existing.is_critical,
      mac
    );
    const updated = svc.db.get<LanDevice>('SELECT * FROM lan_devices WHERE mac = ?', mac);
    const allDevices = svc.db.all<LanDevice>(
      'SELECT * FROM lan_devices ORDER BY is_online DESC, is_trusted ASC, is_critical DESC, last_seen DESC'
    );
    svc.events.emit('devices', allDevices);
    return updated;
  });

  app.delete('/api/devices/:mac', { preHandler: requirePin }, async (req, reply) => {
    const params = req.params as { mac: string };
    const mac = normalizeMac(decodeURIComponent(params.mac));
    if (!mac) return reply.code(400).send({ error: 'Địa chỉ MAC không hợp lệ' });
    const res = svc.db.run('DELETE FROM lan_devices WHERE mac = ?', mac);
    if (res.changes === 0) return reply.code(404).send({ error: 'Không tìm thấy thiết bị' });
    const allDevices = svc.db.all<LanDevice>(
      'SELECT * FROM lan_devices ORDER BY is_online DESC, is_trusted ASC, is_critical DESC, last_seen DESC'
    );
    svc.events.emit('devices', allDevices);
    return { ok: true };
  });

  app.get('/api/services', async () => ({
    services: svc.services.getServicesWithStats(),
  }));

  app.post('/api/services', { preHandler: requirePin }, async (req, reply) => {
    const parsed = createServiceSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues[0]?.message ?? 'Dữ liệu dịch vụ không hợp lệ',
      });
    }
    const d = parsed.data;
    const inserted = svc.db.run(
      `INSERT INTO services (name, type, target, port, interval_sec, timeout_ms, fail_threshold, enabled, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      d.name,
      d.type,
      d.target,
      d.type === 'tcp' ? d.port ?? null : null,
      d.interval_sec,
      d.timeout_ms,
      d.fail_threshold,
      d.enabled ? 1 : 0,
      Date.now()
    );
    const created = svc.db.get<MonitoredService>(
      'SELECT * FROM services WHERE id = ?',
      inserted.lastInsertRowid
    );
    if (created && created.enabled === 1) {
      void svc.services.checkService(created).then((change) => {
        void svc.alerts.handleServiceChanges([change]);
        svc.events.emit('services', svc.services.getServicesWithStats());
      });
    } else {
      svc.events.emit('services', svc.services.getServicesWithStats());
    }
    return reply.code(201).send(created);
  });

  app.patch('/api/services/:id', { preHandler: requirePin }, async (req, reply) => {
    const id = Number.parseInt((req.params as { id: string }).id, 10);
    if (!Number.isFinite(id)) return reply.code(400).send({ error: 'ID không hợp lệ' });

    const existing = svc.db.get<MonitoredService>('SELECT * FROM services WHERE id = ?', id);
    if (!existing) return reply.code(404).send({ error: 'Không tìm thấy dịch vụ' });

    const parsed = updateServiceSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Dữ liệu không hợp lệ' });
    }
    const d = parsed.data;
    const nextType = d.type ?? existing.type;
    const nextTarget = d.target ?? existing.target;
    const nextPort = nextType === 'tcp' ? (d.port !== undefined ? d.port : existing.port) : null;

    const fullCheck = createServiceSchema.safeParse({
      name: d.name ?? existing.name,
      type: nextType,
      target: nextTarget,
      port: nextPort,
      interval_sec: d.interval_sec ?? existing.interval_sec,
      timeout_ms: d.timeout_ms ?? existing.timeout_ms,
      fail_threshold: d.fail_threshold ?? existing.fail_threshold,
      enabled: d.enabled !== undefined ? d.enabled : existing.enabled === 1,
    });
    if (!fullCheck.success) {
      return reply.code(400).send({
        error: fullCheck.error.issues[0]?.message ?? 'Cấu hình dịch vụ không hợp lệ',
      });
    }

    const v = fullCheck.data;
    svc.db.run(
      `UPDATE services
       SET name = ?, type = ?, target = ?, port = ?, interval_sec = ?, timeout_ms = ?, fail_threshold = ?, enabled = ?
       WHERE id = ?`,
      v.name,
      v.type,
      v.target,
      v.port ?? null,
      v.interval_sec,
      v.timeout_ms,
      v.fail_threshold,
      v.enabled ? 1 : 0,
      id
    );
    const stats = svc.services.getServicesWithStats();
    svc.events.emit('services', stats);
    return stats.find((s) => s.id === id);
  });

  app.delete('/api/services/:id', { preHandler: requirePin }, async (req, reply) => {
    const id = Number.parseInt((req.params as { id: string }).id, 10);
    if (!Number.isFinite(id)) return reply.code(400).send({ error: 'ID không hợp lệ' });
    const res = svc.db.run('DELETE FROM services WHERE id = ?', id);
    if (res.changes === 0) return reply.code(404).send({ error: 'Không tìm thấy dịch vụ' });
    svc.events.emit('services', svc.services.getServicesWithStats());
    return { ok: true };
  });

  app.get('/api/alerts/events', async (req) => {
    const query = req.query as { limit?: string };
    const limit = Math.max(1, Math.min(200, Number.parseInt(query.limit ?? '50', 10) || 50));
    const events = svc.db.all<AlertEvent>(
      'SELECT * FROM alert_events ORDER BY ts DESC LIMIT ?',
      limit
    );
    return { events };
  });

  app.get('/api/settings', async () => {
    const settings = getSettings(svc.db, svc.config.speedtestIntervalMin);
    return {
      adminPinRequired: Boolean(adminPin),
      settings: maskSettings(settings),
    };
  });

  app.put('/api/settings', { preHandler: requirePin }, async (req, reply) => {
    const parsed = updateSettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Cấu hình không hợp lệ', details: parsed.error.flatten() });
    }
    const existing = getSettings(svc.db, svc.config.speedtestIntervalMin);
    const incoming = parsed.data;

    if (incoming.routerApi.enabled && incoming.routerApi.host) {
      const hostCheck = hostOrIpSchema.safeParse(incoming.routerApi.host);
      if (!hostCheck.success) {
        return reply.code(400).send({ error: 'Địa chỉ IP modem Viettel không hợp lệ' });
      }
    }

    if (incoming.snmp.enabled && incoming.snmp.host) {
      const hostCheck = hostOrIpSchema.safeParse(incoming.snmp.host);
      if (!hostCheck.success) {
        return reply.code(400).send({ error: 'Địa chỉ IP SNMP không hợp lệ' });
      }
    }

    // Preserve existing secrets if frontend sends masked placeholder
    const next: AppSettings = {
      alerts: incoming.alerts,
      channels: {
        telegram: {
          ...incoming.channels.telegram,
          botToken: isMaskedSecret(incoming.channels.telegram.botToken)
            ? existing.channels.telegram.botToken
            : incoming.channels.telegram.botToken,
        },
        discord: {
          ...incoming.channels.discord,
          webhookUrl: isMaskedSecret(incoming.channels.discord.webhookUrl)
            ? existing.channels.discord.webhookUrl
            : incoming.channels.discord.webhookUrl,
        },
        email: {
          ...incoming.channels.email,
          pass: isMaskedSecret(incoming.channels.email.pass)
            ? existing.channels.email.pass
            : incoming.channels.email.pass,
        },
      },
      bandwidth: incoming.bandwidth,
      routerApi: {
        ...incoming.routerApi,
        password: isMaskedSecret(incoming.routerApi.password)
          ? existing.routerApi.password
          : incoming.routerApi.password,
      },
      snmp: {
        ...incoming.snmp,
        community: isMaskedSecret(incoming.snmp.community)
          ? existing.snmp.community
          : incoming.snmp.community,
      },
      speedtest: incoming.speedtest,
    };

    saveSettings(svc.db, next);
    svc.speedtest.reschedule();
    void svc.bandwidth.tick();
    return { ok: true, settings: maskSettings(next) };
  });

  app.post('/api/settings/test-router', { preHandler: requirePin }, async (req, reply) => {
    const schema = z.object({
      host: z.string().trim().min(1).max(253),
      port: z.number().int().min(1).max(65535).default(443),
      useHttps: z.boolean().default(true),
      username: z.string().trim().min(1).max(64),
      password: z.string().max(128),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ ok: false, error: 'Thông tin kết nối modem không hợp lệ.' });
    }
    const hostCheck = hostOrIpSchema.safeParse(parsed.data.host);
    if (!hostCheck.success) {
      return reply.code(400).send({ ok: false, error: 'Địa chỉ IP modem không hợp lệ.' });
    }
    const existing = getSettings(svc.db, svc.config.speedtestIntervalMin);
    const resolvedPassword = isMaskedSecret(parsed.data.password)
      ? existing.routerApi.password
      : parsed.data.password;

    const result = await testVhtOntConnection({
      enabled: true,
      type: 'viettel_vht',
      host: parsed.data.host,
      port: parsed.data.port,
      useHttps: parsed.data.useHttps,
      username: parsed.data.username,
      password: resolvedPassword,
    });
    if (!result.ok) {
      return reply.code(400).send(result);
    }
    const rxGb = ((result.rxBytes ?? 0) / 1024 ** 3).toFixed(2);
    const txGb = ((result.txBytes ?? 0) / 1024 ** 3).toFixed(2);
    return {
      ok: true,
      rxGb,
      txGb,
      message: `Kết nối thành công! Cổng quang PON hiện tại: RX ${rxGb} GB | TX ${txGb} GB`,
    };
  });

  app.post('/api/settings/test-channel', { preHandler: requirePin }, async (req, reply) => {
    const parsed = z
      .object({ channel: z.enum(['telegram', 'discord', 'email']) })
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Kênh không hợp lệ' });
    const res = await svc.alerts.sendTestNotification(parsed.data.channel);
    if (!res.ok) return reply.code(400).send(res);
    return res;
  });

  if (serveStatic) {
    const clientDist = path.resolve(__dirname, '../../client/dist');
    if (fs.existsSync(clientDist)) {
      await app.register(fastifyStatic, {
        root: clientDist,
        prefix: '/',
      });
      app.setNotFoundHandler((req, reply) => {
        if (req.url.startsWith('/api/')) {
          return reply.code(404).send({ error: 'API route not found' });
        }
        return reply.sendFile('index.html');
      });
    }
  }

  return app;
}
