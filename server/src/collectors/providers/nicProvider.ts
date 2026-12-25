import fs from 'node:fs/promises';
import { detectDefaultInterface } from '../../utils/network.js';
import { bytesDeltaToMbps, calculateCounterDelta } from './upnpProvider.js';

export class NicBandwidthProvider {
  private prevRx: number | null = null;
  private prevTx: number | null = null;
  private prevTs = 0;
  private cachedIface: string | null = null;
  private ifaceCheckedAt = 0;

  public async poll(): Promise<{ rxMbps: number; txMbps: number; interfaceName: string } | null> {
    if (process.platform !== 'linux') {
      return null;
    }

    const now = Date.now();
    if (!this.cachedIface || now - this.ifaceCheckedAt > 60_000) {
      this.cachedIface = await detectDefaultInterface();
      this.ifaceCheckedAt = now;
    }
    if (!this.cachedIface) return null;

    try {
      const content = await fs.readFile('/proc/net/dev', 'utf8');
      const lines = content.split('\n');
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith(`${this.cachedIface}:`)) continue;
        const parts = trimmed.split(':')[1]?.trim().split(/\s+/);
        if (!parts || parts.length < 10) continue;
        const rxBytes = Number.parseFloat(parts[0]);
        const txBytes = Number.parseFloat(parts[8]);
        if (!Number.isFinite(rxBytes) || !Number.isFinite(txBytes)) return null;

        if (this.prevRx === null || this.prevTx === null || this.prevTs === 0) {
          this.prevRx = rxBytes;
          this.prevTx = txBytes;
          this.prevTs = now;
          return { rxMbps: 0, txMbps: 0, interfaceName: this.cachedIface };
        }

        const elapsedSec = (now - this.prevTs) / 1000;
        const rxDelta = calculateCounterDelta(this.prevRx, rxBytes, 64);
        const txDelta = calculateCounterDelta(this.prevTx, txBytes, 64);
        this.prevRx = rxBytes;
        this.prevTx = txBytes;
        this.prevTs = now;

        if (rxDelta === null || txDelta === null) return null;
        const rxMbps = bytesDeltaToMbps(rxDelta, elapsedSec);
        const txMbps = bytesDeltaToMbps(txDelta, elapsedSec);
        if (rxMbps === null || txMbps === null) return null;

        return { rxMbps, txMbps, interfaceName: this.cachedIface };
      }
      return null;
    } catch {
      return null;
    }
  }
}
