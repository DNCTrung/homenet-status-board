import dns from 'node:dns/promises';
import { AppDatabase } from '../db/index.js';
import { LanDevice } from '../types.js';
import { execFileSafe, isUnicastLanMac, normalizeMac } from '../utils/network.js';
import { lookupVendor } from '../utils/ouiLookup.js';

export interface DiscoveredDevice {
  ip: string;
  mac: string;
  vendor: string | null;
}

export function parseArpScanOutput(stdout: string): DiscoveredDevice[] {
  const results = new Map<string, DiscoveredDevice>();
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = line.match(/^(\d{1,3}(?:\.\d{1,3}){3})\s+([0-9a-fA-F:]{11,17})(?:\s+(.*))?$/);
    if (!match) continue;
    const mac = normalizeMac(match[2]);
    if (!mac || !isUnicastLanMac(mac)) continue;
    const rawVendor = match[3]?.trim() || null;
    const vendor =
      rawVendor && !/unknown/i.test(rawVendor) ? rawVendor : lookupVendor(mac);
    results.set(mac, { ip: match[1], mac, vendor });
  }
  return Array.from(results.values());
}

export function parseIpNeighOutput(stdout: string): DiscoveredDevice[] {
  const results = new Map<string, DiscoveredDevice>();
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || /FAILED|INCOMPLETE/i.test(line)) continue;
    const match = line.match(/^(\d{1,3}(?:\.\d{1,3}){3})\s+.*?\blladdr\s+([0-9a-fA-F:]{11,17})/i);
    if (!match) continue;
    const mac = normalizeMac(match[2]);
    if (!mac || !isUnicastLanMac(mac)) continue;
    results.set(mac, { ip: match[1], mac, vendor: lookupVendor(mac) });
  }
  return Array.from(results.values());
}

export function parseWindowsArpOutput(stdout: string): DiscoveredDevice[] {
  const results = new Map<string, DiscoveredDevice>();
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = line.match(/^(\d{1,3}(?:\.\d{1,3}){3})\s+([0-9a-fA-F-]{17})\s+(dynamic|static)/i);
    if (!match) continue;
    const mac = normalizeMac(match[2]);
    if (!mac || !isUnicastLanMac(mac)) continue;
    results.set(mac, { ip: match[1], mac, vendor: lookupVendor(mac) });
  }
  return Array.from(results.values());
}

export interface LanScanEvents {
  newUnknownDevices: LanDevice[];
  criticalOffline: LanDevice[];
  criticalRecovered: LanDevice[];
  devices: LanDevice[];
}

export class LanScanner {
  private timer: NodeJS.Timeout | null = null;
  private isScanning = false;
  private missedCount = new Map<string, number>();

  constructor(
    private readonly db: AppDatabase,
    private readonly intervalSec: number,
    private readonly onScan: (events: LanScanEvents) => void
  ) {}

  public start(): void {
    this.stop();
    void this.scanOnce();
    this.timer = setInterval(() => void this.scanOnce(), this.intervalSec * 1000);
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async discoverOnHost(): Promise<DiscoveredDevice[]> {
    if (process.platform === 'win32') {
      try {
        const { stdout } = await execFileSafe('arp', ['-a'], 5000);
        return parseWindowsArpOutput(stdout);
      } catch {
        return [];
      }
    }

    // Linux: prefer arp-scan for active L2 discovery, fallback to kernel ARP table
    try {
      const { stdout } = await execFileSafe(
        'arp-scan',
        ['--localnet', '--plain', '--retry=2', '--timeout=300'],
        15_000
      );
      const parsed = parseArpScanOutput(stdout);
      if (parsed.length > 0) return parsed;
    } catch {
      // arp-scan may not be installed or lack NET_RAW; fall back to `ip neigh`
    }

    try {
      const { stdout } = await execFileSafe('ip', ['neigh', 'show'], 5000);
      return parseIpNeighOutput(stdout);
    } catch {
      return [];
    }
  }

  private async resolveHostname(ip: string): Promise<string | null> {
    try {
      const names = (await Promise.race([
        dns.reverse(ip),
        new Promise<string[]>((_, reject) => setTimeout(() => reject(new Error('timeout')), 800)),
      ])) as string[];
      return names[0] ? names[0].replace(/\.$/, '') : null;
    } catch {
      return null;
    }
  }

  public async scanOnce(): Promise<LanDevice[]> {
    if (this.isScanning) {
      return this.db.all<LanDevice>('SELECT * FROM lan_devices ORDER BY is_online DESC, is_trusted ASC, last_seen DESC');
    }
    this.isScanning = true;
    try {
      const discovered = await this.discoverOnHost();
      if (discovered.length === 0) {
        return this.db.all<LanDevice>('SELECT * FROM lan_devices ORDER BY is_online DESC, is_trusted ASC, last_seen DESC');
      }

      const now = Date.now();
      const existingRows = this.db.all<LanDevice>('SELECT * FROM lan_devices');
      const isInitialBaseline = existingRows.length === 0;
      const existingMap = new Map(existingRows.map((d) => [d.mac, d]));
      const seenMacs = new Set<string>();

      const newUnknownDevices: LanDevice[] = [];
      const criticalOffline: LanDevice[] = [];
      const criticalRecovered: LanDevice[] = [];

      // Best-effort hostname lookup (cap concurrency naturally by doing small batches)
      const hostnames = new Map<string, string | null>();
      await Promise.all(
        discovered.slice(0, 32).map(async (d) => {
          const prev = existingMap.get(d.mac);
          if (prev?.hostname && prev.ip === d.ip) {
            hostnames.set(d.mac, prev.hostname);
            return;
          }
          hostnames.set(d.mac, await this.resolveHostname(d.ip));
        })
      );

      this.db.transaction(() => {
        for (const item of discovered) {
          seenMacs.add(item.mac);
          this.missedCount.set(item.mac, 0);
          const prev = existingMap.get(item.mac);
          const hostname = hostnames.get(item.mac) ?? prev?.hostname ?? null;

          if (!prev) {
            const trusted = isInitialBaseline ? 1 : 0;
            this.db.run(
              `INSERT INTO lan_devices (mac, ip, hostname, vendor, custom_name, category, is_trusted, is_critical, is_online, first_seen, last_seen)
               VALUES (?, ?, ?, ?, NULL, 'unknown', ?, 0, 1, ?, ?)`,
              item.mac,
              item.ip,
              hostname,
              item.vendor,
              trusted,
              now,
              now
            );
            if (!isInitialBaseline) {
              const inserted = this.db.get<LanDevice>('SELECT * FROM lan_devices WHERE mac = ?', item.mac);
              if (inserted) newUnknownDevices.push(inserted);
            }
          } else {
            const wasOffline = prev.is_online === 0;
            this.db.run(
              `UPDATE lan_devices
               SET ip = ?, hostname = COALESCE(?, hostname), vendor = COALESCE(?, vendor), is_online = 1, last_seen = ?
               WHERE mac = ?`,
              item.ip,
              hostname,
              item.vendor,
              now,
              item.mac
            );
            if (wasOffline && prev.is_critical === 1) {
              const updated = this.db.get<LanDevice>('SELECT * FROM lan_devices WHERE mac = ?', item.mac);
              if (updated) criticalRecovered.push(updated);
            }
          }
        }

        // Mark unseen devices offline after 2 missed scans (grace period for sleeping phones)
        for (const prev of existingRows) {
          if (seenMacs.has(prev.mac)) continue;
          const misses = (this.missedCount.get(prev.mac) ?? 0) + 1;
          this.missedCount.set(prev.mac, misses);
          if (misses >= 2 && prev.is_online === 1) {
            this.db.run('UPDATE lan_devices SET is_online = 0 WHERE mac = ?', prev.mac);
            if (prev.is_critical === 1) {
              const updated = this.db.get<LanDevice>('SELECT * FROM lan_devices WHERE mac = ?', prev.mac);
              if (updated) criticalOffline.push(updated);
            }
          }
        }
      });

      const devices = this.db.all<LanDevice>(
        'SELECT * FROM lan_devices ORDER BY is_online DESC, is_trusted ASC, is_critical DESC, last_seen DESC'
      );

      this.onScan({
        newUnknownDevices,
        criticalOffline,
        criticalRecovered,
        devices,
      });

      return devices;
    } finally {
      this.isScanning = false;
    }
  }
}
