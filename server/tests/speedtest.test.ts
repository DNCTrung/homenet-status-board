import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppDatabase } from '../src/db/index.js';
import { CF_SPEEDTEST_HEADERS, SpeedtestCollector } from '../src/collectors/speedtestCollector.js';
import { SpeedtestRun } from '../src/types.js';

describe('SpeedtestCollector', () => {
  let db: AppDatabase;

  beforeEach(() => {
    db = new AppDatabase(':memory:');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    db.close();
  });

  it('uses parallel standard Cloudflare chunks with browser headers and persists ok run', async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      expect(headers.get('Origin')).toBe(CF_SPEEDTEST_HEADERS.Origin);
      expect(headers.get('Referer')).toBe(CF_SPEEDTEST_HEADERS.Referer);
      expect(headers.get('User-Agent')).toBe(CF_SPEEDTEST_HEADERS['User-Agent']);

      if (url.includes('bytes=0')) {
        return new Response(new Uint8Array(0), { status: 200 });
      }
      if (url.includes('__down')) {
        expect(url).toContain('bytes=10000000');
        return new Response(new Uint8Array(100_000), {
          status: 200,
          headers: { 'cf-ray': 'abc123-HKG' },
        });
      }
      return new Response('ok', { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const emitted: SpeedtestRun[] = [];
    const collector = new SpeedtestCollector(db, 0, (r) => emitted.push(r));
    const run = await collector.runOnce();

    expect(run.status).toBe('ok');
    expect(run.download_mbps).toBeGreaterThan(0);
    expect(run.upload_mbps).toBeGreaterThan(0);
    expect(run.server_name).toBe('Cloudflare (HKG)');
    expect(emitted).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(8); // 4 ping + 2 down + 2 up

    const row = db.get<SpeedtestRun>('SELECT * FROM speedtest_runs WHERE id = ?', run.id!);
    expect(row?.status).toBe('ok');
  });

  it('records error status when Cloudflare returns HTTP 403', async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('bytes=0')) {
        return new Response(new Uint8Array(0), { status: 200 });
      }
      return new Response('forbidden', { status: 403 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const collector = new SpeedtestCollector(db, 0, () => {});
    const run = await collector.runOnce();

    expect(run.status).toBe('error');
    expect(run.error).toContain('403');
    const row = db.get<SpeedtestRun>('SELECT * FROM speedtest_runs WHERE id = ?', run.id!);
    expect(row?.status).toBe('error');
  });
});
