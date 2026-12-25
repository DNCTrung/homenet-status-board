import net from 'node:net';
import { AppDatabase } from '../db/index.js';
import { MonitoredService, ServiceCheck, ServiceWithStats } from '../types.js';
import { pingTarget } from '../utils/network.js';

function checkTcpPort(host: string, port: number, timeoutMs: number): Promise<{ ok: boolean; latencyMs: number | null; error: string | null }> {
  return new Promise((resolve) => {
    const start = performance.now();
    const socket = new net.Socket();
    let settled = false;

    const done = (ok: boolean, error: string | null) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({
        ok,
        latencyMs: ok ? Number((performance.now() - start).toFixed(1)) : null,
        error,
      });
    };

    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true, null));
    socket.once('timeout', () => done(false, 'TCP timeout'));
    socket.once('error', (err) => done(false, err.message));
    socket.connect(port, host);
  });
}

async function checkHttp(
  url: string,
  timeoutMs: number
): Promise<{ ok: boolean; latencyMs: number | null; statusCode: number | null; error: string | null }> {
  const start = performance.now();
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const latencyMs = Number((performance.now() - start).toFixed(1));
    const ok = res.status >= 200 && res.status < 400;
    return {
      ok,
      latencyMs,
      statusCode: res.status,
      error: ok ? null : `HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: null,
      statusCode: null,
      error: err instanceof Error ? err.message : 'HTTP error',
    };
  }
}

export interface ServiceStateChange {
  service: MonitoredService;
  check: ServiceCheck;
  isDown: boolean;
  transitioned: 'down' | 'recovered' | null;
}

export class ServiceMonitor {
  private timer: NodeJS.Timeout | null = null;
  private isTicking = false;
  private lastRunAt = new Map<number, number>();
  private consecutiveFails = new Map<number, number>();
  private downState = new Map<number, boolean>();

  constructor(
    private readonly db: AppDatabase,
    private readonly onUpdate: (changes: ServiceStateChange[]) => void
  ) {}

  public seedDefaultGateway(gatewayIp: string | null): void {
    const countRow = this.db.get<{ cnt: number }>('SELECT COUNT(*) as cnt FROM services');
    if ((countRow?.cnt ?? 0) > 0 || !gatewayIp) return;
    this.db.run(
      `INSERT INTO services (name, type, target, port, interval_sec, timeout_ms, fail_threshold, enabled, created_at)
       VALUES (?, 'icmp', ?, NULL, 20, 2000, 2, 1, ?)`,
      'Router / Gateway chính',
      gatewayIp,
      Date.now()
    );
  }

  public start(): void {
    this.stop();
    void this.tick();
    this.timer = setInterval(() => void this.tick(), 5000);
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  public async checkService(service: MonitoredService): Promise<ServiceStateChange> {
    const now = Date.now();
    let ok = false;
    let latencyMs: number | null = null;
    let statusCode: number | null = null;
    let error: string | null = null;

    if (service.type === 'icmp') {
      const res = await pingTarget(service.target, 1, Math.max(1, Math.ceil(service.timeout_ms / 1000)));
      ok = res.alive;
      latencyMs = res.avgMs;
      error = ok ? null : 'ICMP timeout';
    } else if (service.type === 'tcp') {
      const res = await checkTcpPort(service.target, service.port ?? 80, service.timeout_ms);
      ok = res.ok;
      latencyMs = res.latencyMs;
      error = res.error;
    } else {
      const res = await checkHttp(service.target, service.timeout_ms);
      ok = res.ok;
      latencyMs = res.latencyMs;
      statusCode = res.statusCode;
      error = res.error;
    }

    const insert = this.db.run(
      `INSERT INTO service_checks (service_id, ts, ok, latency_ms, status_code, error)
       VALUES (?, ?, ?, ?, ?, ?)`,
      service.id,
      now,
      ok ? 1 : 0,
      latencyMs,
      statusCode,
      error
    );

    const check: ServiceCheck = {
      id: insert.lastInsertRowid,
      service_id: service.id,
      ts: now,
      ok: ok ? 1 : 0,
      latency_ms: latencyMs,
      status_code: statusCode,
      error,
    };

    const prevDown = this.downState.get(service.id) ?? false;
    let transitioned: 'down' | 'recovered' | null = null;

    if (ok) {
      this.consecutiveFails.set(service.id, 0);
      if (prevDown) {
        this.downState.set(service.id, false);
        transitioned = 'recovered';
      }
    } else {
      const fails = (this.consecutiveFails.get(service.id) ?? 0) + 1;
      this.consecutiveFails.set(service.id, fails);
      if (!prevDown && fails >= Math.max(1, service.fail_threshold)) {
        this.downState.set(service.id, true);
        transitioned = 'down';
      }
    }

    this.lastRunAt.set(service.id, now);
    return {
      service,
      check,
      isDown: this.downState.get(service.id) ?? false,
      transitioned,
    };
  }

  public async tick(): Promise<void> {
    if (this.isTicking) return;
    this.isTicking = true;
    try {
      const services = this.db.all<MonitoredService>('SELECT * FROM services WHERE enabled = 1');
      const now = Date.now();
      const due = services.filter((svc) => {
        const last = this.lastRunAt.get(svc.id) ?? 0;
        return now - last >= Math.max(10, svc.interval_sec) * 1000;
      });
      if (due.length === 0) return;

      const results = await Promise.all(due.map((svc) => this.checkService(svc)));
      this.onUpdate(results);
    } finally {
      this.isTicking = false;
    }
  }

  public getServicesWithStats(): ServiceWithStats[] {
    const services = this.db.all<MonitoredService>('SELECT * FROM services ORDER BY id ASC');
    const now = Date.now();
    const cut24h = now - 24 * 60 * 60 * 1000;
    const cut7d = now - 7 * 24 * 60 * 60 * 1000;
    const cut30d = now - 30 * 24 * 60 * 60 * 1000;

    return services.map((svc) => {
      const recentDesc = this.db.all<ServiceCheck>(
        'SELECT * FROM service_checks WHERE service_id = ? ORDER BY ts DESC LIMIT 45',
        svc.id
      );
      const heartbeats = [...recentDesc].reverse();
      const latest = recentDesc[0] ?? null;

      const calcUptime = (since: number): number | null => {
        const row = this.db.get<{ total: number; ok_count: number | null }>(
          'SELECT COUNT(*) as total, SUM(ok) as ok_count FROM service_checks WHERE service_id = ? AND ts >= ?',
          svc.id,
          since
        );
        if (!row || row.total === 0) return null;
        return Number((((row.ok_count ?? 0) / row.total) * 100).toFixed(2));
      };

      return {
        ...svc,
        latest,
        heartbeats,
        uptime24h: calcUptime(cut24h),
        uptime7d: calcUptime(cut7d),
        uptime30d: calcUptime(cut30d),
        isDown: this.downState.get(svc.id) ?? (latest ? latest.ok === 0 : false),
      };
    });
  }
}
