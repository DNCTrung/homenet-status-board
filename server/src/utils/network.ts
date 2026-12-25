import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { z } from 'zod';

const execFileAsync = promisify(execFile);

const IPV4_REGEX = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$/;
const HOSTNAME_REGEX = /^(?=.{1,253}$)(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)*[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/;

export const hostOrIpSchema = z
  .string()
  .trim()
  .min(1)
  .max(253)
  .refine((value) => {
    if (/[\s;&|`$()<>\\'"]/.test(value)) return false;
    return IPV4_REGEX.test(value) || HOSTNAME_REGEX.test(value);
  }, 'Địa chỉ IP hoặc hostname không hợp lệ');

export const httpTargetSchema = z
  .string()
  .trim()
  .url('URL phải bắt đầu bằng http:// hoặc https://')
  .refine((value) => {
    try {
      const parsed = new URL(value);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }, 'Chỉ hỗ trợ giao thức http:// hoặc https://');

export function validateHostOrIp(target: string): string {
  return hostOrIpSchema.parse(target);
}

export async function execFileSafe(
  command: string,
  args: string[],
  timeoutMs = 8000
): Promise<{ stdout: string; stderr: string }> {
  const result = await execFileAsync(command, args, {
    timeout: timeoutMs,
    windowsHide: true,
    maxBuffer: 2 * 1024 * 1024,
  });
  return {
    stdout: String(result.stdout ?? ''),
    stderr: String(result.stderr ?? ''),
  };
}

export interface PingResult {
  alive: boolean;
  avgMs: number | null;
  minMs: number | null;
  maxMs: number | null;
  jitterMs: number | null;
  transmitted: number;
  received: number;
  packetLoss: number;
}

/**
 * Locale-independent ping output parser supporting Linux & Windows formats.
 */
export function parsePingOutput(stdout: string, expectedCount: number): PingResult {
  const lines = stdout.split(/\r?\n/);
  const rtts: number[] = [];

  for (const line of lines) {
    // Only match actual reply lines (contain ttl=/TTL= or known byte reply patterns)
    if (!/\bttl\s*=\s*\d+/i.test(line)) continue;
    const match = line.match(/[=<]\s*(\d+(?:[.,]\d+)?)\s*ms/i);
    if (match) {
      const raw = match[1].replace(',', '.');
      const value = Number.parseFloat(raw);
      if (Number.isFinite(value) && value >= 0) {
        rtts.push(value);
      }
    }
  }

  const transmitted = Math.max(expectedCount, rtts.length, 1);
  const received = rtts.length;
  const packetLoss = Number((((transmitted - received) / transmitted) * 100).toFixed(1));

  if (received === 0) {
    return {
      alive: false,
      avgMs: null,
      minMs: null,
      maxMs: null,
      jitterMs: null,
      transmitted,
      received: 0,
      packetLoss: 100,
    };
  }

  const sum = rtts.reduce((acc, v) => acc + v, 0);
  const avgMs = Number((sum / received).toFixed(2));
  const minMs = Number(Math.min(...rtts).toFixed(2));
  const maxMs = Number(Math.max(...rtts).toFixed(2));

  let jitterMs = 0;
  if (rtts.length > 1) {
    let diffSum = 0;
    for (let i = 1; i < rtts.length; i++) {
      diffSum += Math.abs(rtts[i] - rtts[i - 1]);
    }
    jitterMs = Number((diffSum / (rtts.length - 1)).toFixed(2));
  }

  return {
    alive: true,
    avgMs,
    minMs,
    maxMs,
    jitterMs,
    transmitted,
    received,
    packetLoss: Math.max(0, Math.min(100, packetLoss)),
  };
}

export async function pingTarget(
  target: string,
  count = 2,
  timeoutSec = 2
): Promise<PingResult> {
  const safeTarget = validateHostOrIp(target);
  const safeCount = Math.max(1, Math.min(10, Math.floor(count)));
  const safeTimeoutSec = Math.max(1, Math.min(10, Math.floor(timeoutSec)));

  const isWin = process.platform === 'win32';
  const args = isWin
    ? ['-n', String(safeCount), '-w', String(safeTimeoutSec * 1000), safeTarget]
    : ['-c', String(safeCount), '-W', String(safeTimeoutSec), safeTarget];

  try {
    const { stdout } = await execFileSafe('ping', args, (safeCount * safeTimeoutSec + 4) * 1000);
    return parsePingOutput(stdout, safeCount);
  } catch (err) {
    // ping exits non-zero when 100% packet loss or partial failure, stdout may still contain replies
    const stdout =
      err && typeof err === 'object' && 'stdout' in err ? String((err as { stdout?: unknown }).stdout ?? '') : '';
    if (stdout) {
      return parsePingOutput(stdout, safeCount);
    }
    return {
      alive: false,
      avgMs: null,
      minMs: null,
      maxMs: null,
      jitterMs: null,
      transmitted: safeCount,
      received: 0,
      packetLoss: 100,
    };
  }
}

export async function detectDefaultGateway(overrideIp?: string): Promise<string | null> {
  if (overrideIp && overrideIp.trim()) {
    try {
      return validateHostOrIp(overrideIp.trim());
    } catch {
      // fall through to auto-detection
    }
  }

  try {
    if (process.platform === 'win32') {
      const { stdout } = await execFileSafe('route', ['print', '0.0.0.0'], 5000);
      const match = stdout.match(
        /0\.0\.0\.0\s+0\.0\.0\.0\s+(\d{1,3}(?:\.\d{1,3}){3})\s+\d{1,3}(?:\.\d{1,3}){3}\s+\d+/
      );
      return match ? match[1] : null;
    }

    const { stdout } = await execFileSafe('ip', ['route', 'show', 'default'], 5000);
    const match = stdout.match(/default\s+via\s+(\d{1,3}(?:\.\d{1,3}){3})/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

export async function detectDefaultInterface(): Promise<string | null> {
  if (process.platform === 'win32') return null;
  try {
    const { stdout } = await execFileSafe('ip', ['route', 'show', 'default'], 5000);
    const match = stdout.match(/\bdev\s+([^\s]+)/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

export function normalizeMac(mac: string): string | null {
  const cleaned = mac.trim().replace(/-/g, ':').toUpperCase();
  const parts = cleaned.split(':');
  if (parts.length !== 6) return null;
  const padded = parts.map((p) => (p.length === 1 ? `0${p}` : p));
  const result = padded.join(':');
  if (!/^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/.test(result)) return null;
  return result;
}

export function isUnicastLanMac(mac: string): boolean {
  const normalized = normalizeMac(mac);
  if (!normalized) return false;
  if (normalized === 'FF:FF:FF:FF:FF:FF' || normalized === '00:00:00:00:00:00') return false;
  const firstOctet = Number.parseInt(normalized.slice(0, 2), 16);
  // Multicast bit (LSB of first octet)
  if ((firstOctet & 1) === 1) return false;
  return true;
}

export function formatDurationVi(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  const parts: string[] = [];
  if (hours > 0) parts.push(`${hours} giờ`);
  if (minutes > 0) parts.push(`${minutes} phút`);
  if (seconds > 0 || parts.length === 0) parts.push(`${seconds} giây`);
  return parts.join(' ');
}
