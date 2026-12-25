import dns from 'node:dns/promises';
import { AppDatabase } from '../db/index.js';
import { getSettings } from '../config.js';
import { InternetSample, InternetStatus } from '../types.js';
import { detectDefaultGateway, pingTarget } from '../utils/network.js';

export interface PublicIpInfo {
  ip: string | null;
  isp: string | null;
  city: string | null;
  country: string | null;
  updatedAt: number | null;
}

export class InternetCollector {
  private timer: NodeJS.Timeout | null = null;
  private isTicking = false;
  private gatewayIp: string | null = null;
  private lastGatewayDetect = 0;
  private latestSample: InternetSample | null = null;
  private publicIp: PublicIpInfo = {
    ip: null,
    isp: null,
    city: null,
    country: null,
    updatedAt: null,
  };
  private lastStatus: InternetStatus = 'online';

  constructor(
    private readonly db: AppDatabase,
    private readonly intervalSec: number,
    private readonly gatewayOverride: string,
    private readonly onSample: (sample: InternetSample, publicIp: PublicIpInfo) => void
  ) {}

  public getGatewayIp(): string | null {
    return this.gatewayIp;
  }

  public getLatestSample(): InternetSample | null {
    return this.latestSample;
  }

  public getPublicIp(): PublicIpInfo {
    return this.publicIp;
  }

  public start(): void {
    this.stop();
    void this.tick();
    void this.refreshPublicIp();
    this.timer = setInterval(() => void this.tick(), this.intervalSec * 1000);
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async measureDnsMs(): Promise<number | null> {
    const start = performance.now();
    try {
      await Promise.race([
        dns.resolve4('cloudflare.com'),
        new Promise((_, reject) => setTimeout(() => reject(new Error('DNS timeout')), 2500)),
      ]);
      return Number((performance.now() - start).toFixed(1));
    } catch {
      return null;
    }
  }

  public async refreshPublicIp(): Promise<PublicIpInfo> {
    try {
      const res = await fetch('https://ipinfo.io/json', { signal: AbortSignal.timeout(4000) });
      if (res.ok) {
        const data = (await res.json()) as {
          ip?: string;
          org?: string;
          city?: string;
          country?: string;
        };
        if (data.ip) {
          this.publicIp = {
            ip: data.ip,
            isp: data.org ?? null,
            city: data.city ?? null,
            country: data.country ?? null,
            updatedAt: Date.now(),
          };
          return this.publicIp;
        }
      }
    } catch {
      // fallback below
    }

    try {
      const res = await fetch('https://api.ipify.org?format=json', {
        signal: AbortSignal.timeout(4000),
      });
      if (res.ok) {
        const data = (await res.json()) as { ip?: string };
        if (data.ip) {
          this.publicIp = {
            ...this.publicIp,
            ip: data.ip,
            updatedAt: Date.now(),
          };
        }
      }
    } catch {
      // keep previous cached public IP
    }
    return this.publicIp;
  }

  public async tick(): Promise<void> {
    if (this.isTicking) return;
    this.isTicking = true;
    try {
      const now = Date.now();
      if (!this.gatewayIp || now - this.lastGatewayDetect > 5 * 60_000) {
        const detected = await detectDefaultGateway(this.gatewayOverride);
        if (detected) this.gatewayIp = detected;
        this.lastGatewayDetect = now;
      }

      const [gwRes, wan1Res, wan2Res, dnsMs] = await Promise.all([
        this.gatewayIp ? pingTarget(this.gatewayIp, 2, 1) : Promise.resolve(null),
        pingTarget('1.1.1.1', 2, 2),
        pingTarget('8.8.8.8', 2, 2),
        this.measureDnsMs(),
      ]);

      const settings = getSettings(this.db);
      const wanAlive = wan1Res.alive || wan2Res.alive;

      // Average WAN metrics across reachable targets
      const wanAvgs = [wan1Res.avgMs, wan2Res.avgMs].filter((v): v is number => v !== null);
      const wanMs = wanAvgs.length
        ? Number((wanAvgs.reduce((a, b) => a + b, 0) / wanAvgs.length).toFixed(2))
        : null;

      const wanJitters = [wan1Res.jitterMs, wan2Res.jitterMs].filter((v): v is number => v !== null);
      const jitterMs = wanJitters.length
        ? Number((wanJitters.reduce((a, b) => a + b, 0) / wanJitters.length).toFixed(2))
        : null;

      const totalSent = wan1Res.transmitted + wan2Res.transmitted;
      const totalRecv = wan1Res.received + wan2Res.received;
      const packetLoss =
        totalSent > 0 ? Number((((totalSent - totalRecv) / totalSent) * 100).toFixed(1)) : 100;

      let status: InternetStatus = 'online';
      if (gwRes && !gwRes.alive && !wanAlive) {
        status = 'gateway_down';
      } else if (!wanAlive) {
        status = 'wan_down';
      } else if (
        packetLoss > settings.alerts.packetLossThresholdPct ||
        (wanMs !== null && wanMs > settings.alerts.latencyThresholdMs)
      ) {
        status = 'degraded';
      }

      const sample: InternetSample = {
        ts: now,
        gateway_ip: this.gatewayIp,
        gateway_ms: gwRes?.avgMs ?? null,
        wan_ms: wanMs,
        jitter_ms: jitterMs,
        packet_loss: packetLoss,
        dns_ms: dnsMs,
        status,
      };

      const insert = this.db.run(
        `INSERT INTO internet_samples (ts, gateway_ip, gateway_ms, wan_ms, jitter_ms, packet_loss, dns_ms, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        sample.ts,
        sample.gateway_ip,
        sample.gateway_ms,
        sample.wan_ms,
        sample.jitter_ms,
        sample.packet_loss,
        sample.dns_ms,
        sample.status
      );
      sample.id = insert.lastInsertRowid;
      this.latestSample = sample;

      // Refresh Public IP periodically (every 15 min) or right after recovering from WAN outage
      const needsIpRefresh =
        !this.publicIp.updatedAt ||
        now - this.publicIp.updatedAt > 15 * 60_000 ||
        ((this.lastStatus === 'wan_down' || this.lastStatus === 'gateway_down') && status === 'online');
      if (needsIpRefresh && status !== 'wan_down' && status !== 'gateway_down') {
        void this.refreshPublicIp();
      }
      this.lastStatus = status;

      this.onSample(sample, this.publicIp);
    } finally {
      this.isTicking = false;
    }
  }
}
