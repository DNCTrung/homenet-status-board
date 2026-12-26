import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AppDatabase } from './db/index.js';
import { AppSettings, DEFAULT_SETTINGS } from './types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

export interface EnvConfig {
  port: number;
  host: string;
  dataDir: string;
  dbPath: string;
  adminPin: string;
  gatewayIp: string;
  pingIntervalSec: number;
  bandwidthIntervalSec: number;
  lanScanIntervalSec: number;
  speedtestIntervalMin: number;
  retentionDays: number;
}

function parsePositiveInt(val: string | undefined, fallback: number, min = 1): number {
  const num = Number.parseInt(val ?? '', 10);
  if (!Number.isFinite(num) || num < min) return fallback;
  return num;
}

export function loadEnvConfig(): EnvConfig {
  const dataDir = path.resolve(process.env.DATA_DIR || path.resolve(__dirname, '../../data'));
  return {
    port: parsePositiveInt(process.env.PORT, 3000),
    host: process.env.HOST || '0.0.0.0',
    dataDir,
    dbPath: path.join(dataDir, 'homenet.db'),
    adminPin: (process.env.ADMIN_PIN || '').trim(),
    gatewayIp: (process.env.GATEWAY_IP || '').trim(),
    pingIntervalSec: parsePositiveInt(process.env.PING_INTERVAL_SEC, 10, 5),
    bandwidthIntervalSec: parsePositiveInt(process.env.BANDWIDTH_INTERVAL_SEC, 3, 2),
    lanScanIntervalSec: parsePositiveInt(process.env.LAN_SCAN_INTERVAL_SEC, 60, 15),
    speedtestIntervalMin: parsePositiveInt(process.env.SPEEDTEST_INTERVAL_MIN, 120, 0),
    retentionDays: parsePositiveInt(process.env.RETENTION_DAYS, 7, 1),
  };
}

const SETTINGS_KEY = 'app_settings';

function deepMergeSettings(base: AppSettings, partial: Partial<AppSettings>): AppSettings {
  return {
    alerts: { ...base.alerts, ...(partial.alerts ?? {}) },
    channels: {
      telegram: { ...base.channels.telegram, ...(partial.channels?.telegram ?? {}) },
      discord: { ...base.channels.discord, ...(partial.channels?.discord ?? {}) },
      email: { ...base.channels.email, ...(partial.channels?.email ?? {}) },
    },
    bandwidth: { ...base.bandwidth, ...(partial.bandwidth ?? {}) },
    routerApi: { ...base.routerApi, ...(partial.routerApi ?? {}) },
    snmp: { ...base.snmp, ...(partial.snmp ?? {}) },
    speedtest: { ...base.speedtest, ...(partial.speedtest ?? {}) },
  };
}

export function getSettings(db: AppDatabase, defaultSpeedtestMin = 120): AppSettings {
  const row = db.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', SETTINGS_KEY);
  const base: AppSettings = {
    ...DEFAULT_SETTINGS,
    speedtest: { intervalMin: defaultSpeedtestMin },
  };
  if (!row) return base;
  try {
    const parsed = JSON.parse(row.value) as Partial<AppSettings>;
    return deepMergeSettings(base, parsed);
  } catch {
    return base;
  }
}

export function saveSettings(db: AppDatabase, settings: AppSettings): AppSettings {
  db.run(
    `INSERT INTO settings (key, value, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    SETTINGS_KEY,
    JSON.stringify(settings),
    Date.now()
  );
  return settings;
}
