import { AppDatabase } from '../db/index.js';
import { getSettings } from '../config.js';
import { BandwidthSample, BandwidthState } from '../types.js';
import { UpnpBandwidthProvider } from './providers/upnpProvider.js';
import { SnmpBandwidthProvider } from './providers/snmpProvider.js';
import { NicBandwidthProvider } from './providers/nicProvider.js';

export class BandwidthCollector {
  private readonly upnp = new UpnpBandwidthProvider();
  private readonly snmp = new SnmpBandwidthProvider();
  private readonly nic = new NicBandwidthProvider();
  private timer: NodeJS.Timeout | null = null;
  private isTicking = false;
  private lastPersistTs = 0;

  private state: BandwidthState = {
    current: null,
    source: 'unavailable',
    sourceLabel: 'Đang dò nguồn đo...',
    sourceDetail: 'Đang kiểm tra UPnP IGD trên router và SNMP.',
    interfaceName: null,
    lastError: null,
  };

  constructor(
    private readonly db: AppDatabase,
    private readonly intervalSec: number,
    private readonly onSample: (state: BandwidthState) => void
  ) {}

  public getState(): BandwidthState {
    return this.state;
  }

  public start(): void {
    this.stop();
    void this.tick();
    this.timer = setInterval(() => void this.tick(), this.intervalSec * 1000);
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  public async tick(): Promise<void> {
    if (this.isTicking) return;
    this.isTicking = true;
    try {
      const settings = getSettings(this.db);
      const now = Date.now();

      // Priority 1: SNMP if explicitly enabled by user
      if (settings.snmp.enabled && settings.snmp.host.trim()) {
        const res = await this.snmp.poll({
          host: settings.snmp.host.trim(),
          community: settings.snmp.community || 'public',
          interfaceIndex: settings.snmp.interfaceIndex,
        });
        if (res) {
          this.updateSample(
            {
              ts: now,
              rx_mbps: res.rxMbps,
              tx_mbps: res.txMbps,
              source: 'snmp',
              link_down_mbps: null,
              link_up_mbps: null,
            },
            'SNMP v2c (Router)',
            `Đang đọc băng thông tổng từ ${settings.snmp.host} (${res.interfaceName}).`,
            res.interfaceName,
            null
          );
          return;
        }
      }

      // Priority 2: UPnP IGD (auto-discovered, zero router login needed)
      const upnpRes = await this.upnp.poll();
      if (upnpRes) {
        this.updateSample(
          {
            ts: now,
            rx_mbps: upnpRes.rxMbps,
            tx_mbps: upnpRes.txMbps,
            source: 'upnp',
            link_down_mbps: upnpRes.linkDownMbps,
            link_up_mbps: upnpRes.linkUpMbps,
          },
          'UPnP IGD (Router)',
          `Đọc trực tiếp từ modem/router ${upnpRes.deviceName} — không cần đăng nhập.`,
          upnpRes.deviceName,
          null
        );
        return;
      }

      // Priority 3: Local Linux host NIC fallback
      const nicRes = await this.nic.poll();
      if (nicRes) {
        this.updateSample(
          {
            ts: now,
            rx_mbps: nicRes.rxMbps,
            tx_mbps: nicRes.txMbps,
            source: 'nic',
            link_down_mbps: null,
            link_up_mbps: null,
          },
          'NIC Máy chủ (Dự phòng)',
          `Modem không mở UPnP/SNMP. Đang hiển thị lưu lượng card mạng ${nicRes.interfaceName} của host.`,
          nicRes.interfaceName,
          null
        );
        return;
      }

      // Windows dev machine or no readable source
      this.state = {
        current: {
          ts: now,
          rx_mbps: 0,
          tx_mbps: 0,
          source: 'unavailable',
          link_down_mbps: null,
          link_up_mbps: null,
        },
        source: 'unavailable',
        sourceLabel: 'Chưa có nguồn đo tổng',
        sourceDetail:
          process.platform === 'linux'
            ? 'Modem nhà mạng đang tắt UPnP IGD và SNMP. Vào Cài đặt → Băng thông Router để cấu hình SNMP.'
            : 'Router không phản hồi UPnP IGD (chế độ dev Windows không đọc /proc/net/dev). Chạy `npm run probe-router` để kiểm tra chi tiết.',
        interfaceName: null,
        lastError: settings.snmp.enabled ? 'SNMP không phản hồi' : null,
      };
      this.onSample(this.state);
    } finally {
      this.isTicking = false;
    }
  }

  private updateSample(
    sample: BandwidthSample,
    sourceLabel: string,
    sourceDetail: string,
    interfaceName: string | null,
    lastError: string | null
  ): void {
    this.state = {
      current: sample,
      source: sample.source,
      sourceLabel,
      sourceDetail,
      interfaceName,
      lastError,
    };

    // Persist to DB at most every 9 seconds to keep SQLite small while streaming every 3s via SSE
    if (sample.ts - this.lastPersistTs >= 9000) {
      this.lastPersistTs = sample.ts;
      this.db.run(
        `INSERT INTO bandwidth_samples (ts, rx_mbps, tx_mbps, source, link_down_mbps, link_up_mbps)
         VALUES (?, ?, ?, ?, ?, ?)`,
        sample.ts,
        sample.rx_mbps,
        sample.tx_mbps,
        sample.source,
        sample.link_down_mbps,
        sample.link_up_mbps
      );
    }

    this.onSample(this.state);
  }
}
