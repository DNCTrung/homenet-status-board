import { AppDatabase } from '../db/index.js';
import { getSettings } from '../config.js';
import { SpeedtestRun } from '../types.js';

const CF_DOWN_BYTES = 15_000_000; // 15 MB — fast & accurate on home fiber without wasting quota
const CF_UP_BYTES = 5_000_000; // 5 MB

export class SpeedtestCollector {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private currentIntervalMin = -1;

  constructor(
    private readonly db: AppDatabase,
    private readonly defaultIntervalMin: number,
    private readonly onComplete: (run: SpeedtestRun) => void
  ) {}

  public isRunning(): boolean {
    return this.running;
  }

  public start(): void {
    this.reschedule();
  }

  public reschedule(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    const settings = getSettings(this.db, this.defaultIntervalMin);
    const intervalMin = Math.max(0, settings.speedtest.intervalMin);
    this.currentIntervalMin = intervalMin;
    if (intervalMin <= 0) return;

    this.timer = setInterval(() => {
      void this.runOnce();
    }, intervalMin * 60_000);
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  public getCurrentIntervalMin(): number {
    return this.currentIntervalMin;
  }

  private async measureLatency(): Promise<{ pingMs: number; jitterMs: number }> {
    const samples: number[] = [];
    for (let i = 0; i < 4; i++) {
      const start = performance.now();
      try {
        const res = await fetch('https://speed.cloudflare.com/__down?bytes=0', {
          cache: 'no-store',
          signal: AbortSignal.timeout(5000),
        });
        await res.arrayBuffer();
        const elapsed = performance.now() - start;
        if (i > 0) samples.push(elapsed); // discard first cold TLS handshake
      } catch {
        // skip failed probe
      }
    }
    if (samples.length === 0) return { pingMs: 0, jitterMs: 0 };
    const avg = samples.reduce((a, b) => a + b, 0) / samples.length;
    let jitter = 0;
    if (samples.length > 1) {
      let diff = 0;
      for (let i = 1; i < samples.length; i++) {
        diff += Math.abs(samples[i] - samples[i - 1]);
      }
      jitter = diff / (samples.length - 1);
    }
    return {
      pingMs: Number(avg.toFixed(1)),
      jitterMs: Number(jitter.toFixed(1)),
    };
  }

  public async runOnce(): Promise<SpeedtestRun> {
    if (this.running) {
      throw new Error('Đang chạy Speedtest, vui lòng đợi hoàn tất.');
    }
    this.running = true;
    const now = Date.now();
    try {
      const { pingMs, jitterMs } = await this.measureLatency();

      // Download test
      const downStart = performance.now();
      const downRes = await fetch(`https://speed.cloudflare.com/__down?bytes=${CF_DOWN_BYTES}`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(30_000),
      });
      if (!downRes.ok) throw new Error(`Download HTTP ${downRes.status}`);
      const downBuf = await downRes.arrayBuffer();
      const downSec = Math.max(0.05, (performance.now() - downStart) / 1000);
      const downloadMbps = Number(((downBuf.byteLength * 8) / downSec / 1_000_000).toFixed(2));

      // Upload test
      const payload = new Uint8Array(CF_UP_BYTES);
      const upStart = performance.now();
      const upRes = await fetch('https://speed.cloudflare.com/__up', {
        method: 'POST',
        body: payload,
        headers: { 'Content-Type': 'application/octet-stream' },
        signal: AbortSignal.timeout(30_000),
      });
      if (!upRes.ok) throw new Error(`Upload HTTP ${upRes.status}`);
      await upRes.text();
      const upSec = Math.max(0.05, (performance.now() - upStart) / 1000);
      const uploadMbps = Number(((payload.byteLength * 8) / upSec / 1_000_000).toFixed(2));

      const serverColo = downRes.headers.get('cf-ray')?.split('-')[1] ?? 'Cloudflare';
      const run: SpeedtestRun = {
        ts: now,
        download_mbps: downloadMbps,
        upload_mbps: uploadMbps,
        ping_ms: pingMs,
        jitter_ms: jitterMs,
        server_name: `Cloudflare (${serverColo})`,
        status: 'ok',
        error: null,
      };
      const inserted = this.db.run(
        `INSERT INTO speedtest_runs (ts, download_mbps, upload_mbps, ping_ms, jitter_ms, server_name, status, error)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        run.ts,
        run.download_mbps,
        run.upload_mbps,
        run.ping_ms,
        run.jitter_ms,
        run.server_name,
        run.status,
        run.error
      );
      run.id = inserted.lastInsertRowid;
      this.onComplete(run);
      return run;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Speedtest thất bại';
      const run: SpeedtestRun = {
        ts: now,
        download_mbps: 0,
        upload_mbps: 0,
        ping_ms: 0,
        jitter_ms: 0,
        server_name: 'Cloudflare',
        status: 'error',
        error: message,
      };
      const inserted = this.db.run(
        `INSERT INTO speedtest_runs (ts, download_mbps, upload_mbps, ping_ms, jitter_ms, server_name, status, error)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        run.ts,
        run.download_mbps,
        run.upload_mbps,
        run.ping_ms,
        run.jitter_ms,
        run.server_name,
        run.status,
        run.error
      );
      run.id = inserted.lastInsertRowid;
      this.onComplete(run);
      return run;
    } finally {
      this.running = false;
    }
  }
}
