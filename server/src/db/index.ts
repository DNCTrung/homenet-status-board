import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function normalizeRow<T>(row: unknown): T | undefined {
  if (!row || typeof row !== 'object') return undefined;
  return { ...(row as Record<string, unknown>) } as T;
}

export class AppDatabase {
  public readonly raw: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.raw = new DatabaseSync(dbPath);
    this.raw.exec('PRAGMA journal_mode = WAL;');
    this.raw.exec('PRAGMA synchronous = NORMAL;');
    this.raw.exec('PRAGMA foreign_keys = ON;');
    this.raw.exec('PRAGMA busy_timeout = 5000;');
    this.initSchema();
  }

  private initSchema(): void {
    const schemaPath = path.join(__dirname, 'schema.sql');
    const schemaSql = fs.readFileSync(schemaPath, 'utf8');
    this.raw.exec(schemaSql);
  }

  public run(sql: string, ...params: SQLInputValue[]): { changes: number; lastInsertRowid: number } {
    const stmt = this.raw.prepare(sql);
    const result = stmt.run(...params);
    return {
      changes: Number(result.changes),
      lastInsertRowid: Number(result.lastInsertRowid),
    };
  }

  public get<T = Record<string, unknown>>(sql: string, ...params: SQLInputValue[]): T | undefined {
    const stmt = this.raw.prepare(sql);
    return normalizeRow<T>(stmt.get(...params));
  }

  public all<T = Record<string, unknown>>(sql: string, ...params: SQLInputValue[]): T[] {
    const stmt = this.raw.prepare(sql);
    const rows = stmt.all(...params) as unknown[];
    return rows.map((row) => ({ ...(row as Record<string, unknown>) }) as T);
  }

  public transaction<T>(fn: () => T): T {
    this.raw.exec('BEGIN IMMEDIATE;');
    try {
      const result = fn();
      this.raw.exec('COMMIT;');
      return result;
    } catch (err) {
      this.raw.exec('ROLLBACK;');
      throw err;
    }
  }

  public pruneOldData(retentionDays = 7): {
    internetDeleted: number;
    bandwidthDeleted: number;
    serviceChecksDeleted: number;
    speedtestDeleted: number;
    alertsDeleted: number;
  } {
    const now = Date.now();
    const detailCutoff = now - Math.max(1, retentionDays) * 24 * 60 * 60 * 1000;
    const historyCutoff = now - 90 * 24 * 60 * 60 * 1000;

    return this.transaction(() => {
      const internetDeleted = this.run(
        'DELETE FROM internet_samples WHERE ts < ?',
        detailCutoff
      ).changes;
      const bandwidthDeleted = this.run(
        'DELETE FROM bandwidth_samples WHERE ts < ?',
        detailCutoff
      ).changes;
      const serviceChecksDeleted = this.run(
        'DELETE FROM service_checks WHERE ts < ?',
        detailCutoff
      ).changes;
      const speedtestDeleted = this.run(
        'DELETE FROM speedtest_runs WHERE ts < ?',
        historyCutoff
      ).changes;
      const alertsDeleted = this.run(
        'DELETE FROM alert_events WHERE ts < ?',
        historyCutoff
      ).changes;

      return {
        internetDeleted,
        bandwidthDeleted,
        serviceChecksDeleted,
        speedtestDeleted,
        alertsDeleted,
      };
    });
  }

  public close(): void {
    try {
      this.raw.close();
    } catch {
      // ignore already closed
    }
  }
}
