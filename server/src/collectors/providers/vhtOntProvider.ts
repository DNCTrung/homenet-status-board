import http from 'node:http';
import https from 'node:https';
import { AppSettings } from '../../types.js';
import { bytesDeltaToMbps } from './upnpProvider.js';

export type RouterApiConfig = AppSettings['routerApi'];

export interface VhtPonCounters {
  rxBytes: bigint;
  txBytes: bigint;
}

const MAX_AUTH_BACKOFF_MS = 60_000;
const REQUEST_TIMEOUT_MS = 4000;

// Scoped agent strictly for the local Viettel VHT ONT self-signed certificate
const localRouterHttpsAgent = new https.Agent({
  rejectUnauthorized: false,
  keepAlive: true,
  maxSockets: 2,
});

export function extractSessionCookie(setCookie: string | string[] | undefined): string | null {
  if (!setCookie) return null;
  const list = Array.isArray(setCookie) ? setCookie : [setCookie];
  for (const raw of list) {
    const firstPart = raw.split(';')[0]?.trim();
    if (!firstPart) continue;
    if (/^SESSIONID=/i.test(firstPart)) {
      return firstPart;
    }
  }
  const fallback = list[0]?.split(';')[0]?.trim();
  return fallback && fallback.includes('=') ? fallback : null;
}

function parseNonNegativeBigInt(value: unknown): bigint | null {
  if (typeof value === 'bigint') {
    return value >= 0n ? value : null;
  }
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return BigInt(Math.trunc(value));
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d+$/.test(trimmed)) {
      return BigInt(trimmed);
    }
  }
  return null;
}

/**
 * Safely parses JSON returned by /cgi-bin/get-sta-statistics.cgi?a=6&a=undefined.
 * Returns null if response is an HTML login redirect or missing PON counters.
 */
export function parseVhtStatisticsJson(body: string): VhtPonCounters | null {
  const trimmed = body.trim();
  if (!trimmed.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    const rxBytes = parseNonNegativeBigInt(parsed.rx_bytes_pon);
    const txBytes = parseNonNegativeBigInt(parsed.tx_bytes_pon);
    if (rxBytes === null || txBytes === null) return null;
    return { rxBytes, txBytes };
  } catch {
    return null;
  }
}

interface RouterHttpResponse {
  statusCode: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

function requestRouter(
  cfg: RouterApiConfig,
  method: 'GET' | 'POST',
  reqPath: string,
  headers: Record<string, string> = {},
  body?: string
): Promise<RouterHttpResponse> {
  return new Promise((resolve, reject) => {
    const isHttps = cfg.useHttps;
    const lib = isHttps ? https : http;
    const finalHeaders: Record<string, string> = { ...headers };
    if (body !== undefined) {
      finalHeaders['Content-Length'] = String(Buffer.byteLength(body, 'utf8'));
    }

    const req = lib.request(
      {
        hostname: cfg.host.trim(),
        port: cfg.port || (isHttps ? 443 : 80),
        path: reqPath,
        method,
        headers: finalHeaders,
        timeout: REQUEST_TIMEOUT_MS,
        ...(isHttps ? { agent: localRouterHttpsAgent } : {}),
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error('Kết nối tới modem bị timeout'));
    });
    req.on('error', (err) => reject(err));
    if (body !== undefined) req.write(body, 'utf8');
    req.end();
  });
}

async function loginVhtOnt(cfg: RouterApiConfig): Promise<string> {
  const initRes = await requestRouter(cfg, 'GET', '/');
  let cookie = extractSessionCookie(initRes.headers['set-cookie']);

  // Some firmware variants issue SESSIONID on /cgi-bin/login.asp
  if (!cookie) {
    const loginGet = await requestRouter(cfg, 'GET', '/cgi-bin/login.asp');
    cookie = extractSessionCookie(loginGet.headers['set-cookie']);
  }

  const formBody = new URLSearchParams({
    StatusActionFlag: '-1',
    Username: cfg.username.trim(),
    Password: cfg.password,
  }).toString();

  const postRes = await requestRouter(
    cfg,
    'POST',
    '/cgi-bin/login.asp',
    {
      'Content-Type': 'application/x-www-form-urlencoded',
      ...(cookie ? { Cookie: cookie } : {}),
    },
    formBody
  );

  const rotatedCookie = extractSessionCookie(postRes.headers['set-cookie']);
  const activeCookie = rotatedCookie || cookie;
  if (!activeCookie) {
    throw new Error('Modem không trả về cookie SESSIONID sau khi đăng nhập.');
  }
  return activeCookie;
}

export async function testVhtOntConnection(
  cfg: RouterApiConfig
): Promise<{ ok: boolean; rxBytes?: number; txBytes?: number; error?: string }> {
  if (!cfg.host.trim() || !cfg.username.trim() || !cfg.password) {
    return { ok: false, error: 'Vui lòng nhập đầy đủ IP modem, tài khoản và mật khẩu.' };
  }
  try {
    const cookie = await loginVhtOnt(cfg);
    const statsRes = await requestRouter(
      cfg,
      'GET',
      '/cgi-bin/get-sta-statistics.cgi?a=6&a=undefined',
      { Cookie: cookie }
    );
    const counters = parseVhtStatisticsJson(statsRes.body);
    if (!counters) {
      return {
        ok: false,
        error: 'Đăng nhập không thành công hoặc modem không trả dữ liệu PON (kiểm tra lại user/password admin).',
      };
    }
    return {
      ok: true,
      rxBytes: Number(counters.rxBytes),
      txBytes: Number(counters.txBytes),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Không thể kết nối tới modem Viettel VHT ONT.',
    };
  }
}

export class VhtOntBandwidthProvider {
  private sessionCookie: string | null = null;
  private lastConfigKey = '';
  private lastAuthFailAt = 0;
  private lastError: string | null = null;
  private prevRx: bigint | null = null;
  private prevTx: bigint | null = null;
  private prevTs = 0;

  public getLastError(): string | null {
    return this.lastError;
  }

  public reset(): void {
    this.sessionCookie = null;
    this.lastAuthFailAt = 0;
    this.lastError = null;
    this.prevRx = null;
    this.prevTx = null;
    this.prevTs = 0;
  }

  private async fetchCounters(cfg: RouterApiConfig): Promise<VhtPonCounters | null> {
    if (!this.sessionCookie) return null;
    const res = await requestRouter(
      cfg,
      'GET',
      '/cgi-bin/get-sta-statistics.cgi?a=6&a=undefined',
      { Cookie: this.sessionCookie }
    );
    return parseVhtStatisticsJson(res.body);
  }

  public async poll(cfg: RouterApiConfig): Promise<{
    rxMbps: number;
    txMbps: number;
    host: string;
  } | null> {
    if (!cfg.enabled || !cfg.host.trim() || !cfg.username.trim() || !cfg.password) {
      return null;
    }

    const configKey = `${cfg.host.trim()}|${cfg.port}|${cfg.useHttps}|${cfg.username.trim()}|${cfg.password}`;
    if (configKey !== this.lastConfigKey) {
      this.reset();
      this.lastConfigKey = configKey;
    }

    const now = Date.now();
    if (!this.sessionCookie && now - this.lastAuthFailAt < MAX_AUTH_BACKOFF_MS) {
      return null;
    }

    try {
      let counters: VhtPonCounters | null = null;
      if (this.sessionCookie) {
        counters = await this.fetchCounters(cfg);
      }

      // Session missing or expired (20-min timeout) -> login once and retry
      if (!counters) {
        this.sessionCookie = await loginVhtOnt(cfg);
        counters = await this.fetchCounters(cfg);
        if (!counters) {
          this.sessionCookie = null;
          this.lastAuthFailAt = Date.now();
          this.lastError = 'Sai tài khoản/mật khẩu modem hoặc phiên đăng nhập bị từ chối.';
          return null;
        }
      }

      this.lastError = null;
      const sampleTs = Date.now();
      if (this.prevRx === null || this.prevTx === null || this.prevTs === 0) {
        this.prevRx = counters.rxBytes;
        this.prevTx = counters.txBytes;
        this.prevTs = sampleTs;
        return { rxMbps: 0, txMbps: 0, host: cfg.host.trim() };
      }

      const elapsedSec = (sampleTs - this.prevTs) / 1000;
      const rxDeltaBig = counters.rxBytes - this.prevRx;
      const txDeltaBig = counters.txBytes - this.prevTx;

      this.prevRx = counters.rxBytes;
      this.prevTx = counters.txBytes;
      this.prevTs = sampleTs;

      if (rxDeltaBig < 0n || txDeltaBig < 0n) {
        return null; // router rebooted or counter reset
      }

      const rxMbps = bytesDeltaToMbps(Number(rxDeltaBig), elapsedSec);
      const txMbps = bytesDeltaToMbps(Number(txDeltaBig), elapsedSec);
      if (rxMbps === null || txMbps === null) {
        return null;
      }

      return { rxMbps, txMbps, host: cfg.host.trim() };
    } catch (err) {
      this.sessionCookie = null;
      this.lastAuthFailAt = Date.now();
      this.lastError = err instanceof Error ? err.message : 'Lỗi kết nối modem Viettel VHT ONT.';
      return null;
    }
  }
}
