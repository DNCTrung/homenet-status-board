import { AppDatabase } from '../db/index.js';
import { getSettings } from '../config.js';
import { BandwidthSample, BandwidthState } from '../types.js';
import { formatUpnpDeviceName, UpnpBandwidthProvider } from './providers/upnpProvider.js';
import { SnmpBandwidthProvider } from './providers/snmpProvider.js';
import { NicBandwidthProvider } from './providers/nicProvider.js';
import { VhtOntBandwidthProvider } from './providers/vhtOntProvider.js';

export class BandwidthCollector {
  private readonly vhtOnt = new VhtOntBandwidthProvider();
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
    sourceDetail: 'Đang kiểm tra modem chính, SNMP và UPnP IGD.',
    interfaceName: null,
    lastError: null,
  };

  constructor(
    private readonly db: AppDatabase,
    private readonly intervalSec: number,
    private readonly onSample: (state: BandwidthState) => void,
    private readonly getGatewayIp: () => string | null = () => null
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
      const mode = settings.bandwidth?.mode ?? 'auto';
      const gatewayIp = this.getGatewayIp();
      const now = Date.now();

      // Priority 0: Direct Viettel VHT ONT PON optical port counters (100% whole-home NAT)
      if ((mode === 'auto' || mode === 'router_api') && settings.routerApi?.enabled) {
        const ontRes = await this.vhtOnt.poll(settings.routerApi);
        if (ontRes) {
          this.updateSample(
            {
              ts: now,
              rx_mbps: ontRes.rxMbps,
              tx_mbps: ontRes.txMbps,
              source: 'router_api',
              link_down_mbps: null,
              link_up_mbps: null,
            },
            'Viettel VHT ONT (PON)',
            `Đọc trực tiếp cổng quang PON từ modem chính ${ontRes.host} — đo 100% tổng băng thông cả nhà qua NAT.`,
            'PON',
            null,
            []
          );
          return;
        }

        if (mode === 'router_api') {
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
            sourceLabel: 'Modem Viettel mất kết nối',
            sourceDetail: 'Không đọc được bộ đếm cổng quang PON từ modem Viettel VHT ONT.',
            interfaceName: null,
            lastError:
              this.vhtOnt.getLastError() ||
              'Kiểm tra lại IP, tài khoản, mật khẩu modem trong Cài đặt → Băng thông Router.',
          };
          this.onSample(this.state);
          return;
        }
      }

      if (mode !== 'nic') {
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
              null,
              []
            );
            return;
          }
        }

        // Priority 2: UPnP IGD (strictly matched to Default Gateway in 'auto' mode)
        const upnpRes = await this.upnp.poll(gatewayIp, mode === 'upnp_any');
        if (upnpRes) {
          const ignored = this.upnp.getIgnoredGateways().map((g) => ({
            ip: g.host,
            name: formatUpnpDeviceName(g),
          }));
          const isMainGateway = !gatewayIp || upnpRes.host === gatewayIp;
          this.updateSample(
            {
              ts: now,
              rx_mbps: upnpRes.rxMbps,
              tx_mbps: upnpRes.txMbps,
              source: 'upnp',
              link_down_mbps: upnpRes.linkDownMbps,
              link_up_mbps: upnpRes.linkUpMbps,
            },
            isMainGateway ? `UPnP IGD (${upnpRes.host})` : `UPnP phụ (${upnpRes.host})`,
            isMainGateway
              ? `Đọc trực tiếp từ ${upnpRes.deviceName} (${upnpRes.host}) — không cần đăng nhập.`
              : `Đang đọc từ thiết bị UPnP phụ ${upnpRes.deviceName} (${upnpRes.host}) — lưu lượng đi thẳng qua Gateway chính có thể không được tính.`,
            upnpRes.deviceName,
            null,
            ignored
          );
          return;
        }
      }

      const ignoredDevices =
        mode === 'nic'
          ? []
          : this.upnp.getIgnoredGateways().map((g) => ({
              ip: g.host,
              name: formatUpnpDeviceName(g),
            }));
      const ignoredText = ignoredDevices.map((d) => `${d.name} (${d.ip})`).join(', ');

      // Priority 3 (or direct when mode === 'nic'): Local Linux host NIC fallback
      const nicRes = await this.nic.poll();
      if (nicRes) {
        const detail =
          mode === 'nic'
            ? `Đang đo lưu lượng card mạng ${nicRes.interfaceName} của máy chủ (chế độ chỉ đo NIC).`
            : ignoredDevices.length > 0
              ? `Modem chính (${gatewayIp ?? 'gateway'}) đang tắt UPnP/SNMP — đã bỏ qua UPnP phụ ${ignoredText}. Đang đo lưu lượng card mạng ${nicRes.interfaceName} của máy chủ.`
              : `Modem chính (${gatewayIp ?? 'gateway'}) không mở UPnP/SNMP. Đang đo lưu lượng card mạng ${nicRes.interfaceName} của máy chủ.`;

        this.updateSample(
          {
            ts: now,
            rx_mbps: nicRes.rxMbps,
            tx_mbps: nicRes.txMbps,
            source: 'nic',
            link_down_mbps: null,
            link_up_mbps: null,
          },
          `NIC Máy chủ (${nicRes.interfaceName})`,
          detail,
          nicRes.interfaceName,
          settings.routerApi?.enabled ? this.vhtOnt.getLastError() : null,
          ignoredDevices
        );
        return;
      }

      // Windows dev machine or no readable source
      const unavailableDetail =
        process.platform === 'linux'
          ? ignoredDevices.length > 0
            ? `Modem chính (${gatewayIp ?? 'gateway'}) đang tắt UPnP/SNMP — đã bỏ qua UPnP phụ ${ignoredText}.`
            : 'Modem nhà mạng đang tắt UPnP IGD và SNMP. Vào Cài đặt → Băng thông Router để cấu hình Modem Viettel hoặc SNMP.'
          : ignoredDevices.length > 0
            ? `Modem chính (${gatewayIp ?? 'gateway'}) không mở UPnP/SNMP — đã bỏ qua UPnP phụ ${ignoredText} vì không phải Gateway chính.`
            : 'Router không phản hồi UPnP IGD (chế độ dev Windows không đọc /proc/net/dev). Chạy `npm run probe-router` để kiểm tra chi tiết.';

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
        sourceDetail: unavailableDetail,
        interfaceName: null,
        lastError:
          (settings.routerApi?.enabled ? this.vhtOnt.getLastError() : null) ||
          (settings.snmp.enabled ? 'SNMP không phản hồi' : null),
        ignoredUpnpDevices: ignoredDevices,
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
    lastError: string | null,
    ignoredUpnpDevices: Array<{ ip: string; name: string }>
  ): void {
    this.state = {
      current: sample,
      source: sample.source,
      sourceLabel,
      sourceDetail,
      interfaceName,
      lastError,
      ignoredUpnpDevices,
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
