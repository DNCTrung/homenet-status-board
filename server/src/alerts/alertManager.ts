import { AppDatabase } from '../db/index.js';
import { getSettings } from '../config.js';
import { AlertEvent, AlertSeverity, InternetSample, LanDevice, SpeedtestRun } from '../types.js';
import { ServiceStateChange } from '../collectors/serviceMonitor.js';
import { formatDurationVi } from '../utils/network.js';
import { dispatchToChannels, sendDiscord, sendEmail, sendTelegram } from './channels.js';

function formatClockVi(ts: number): string {
  return new Date(ts).toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export class AlertManager {
  private lastSentByKey = new Map<string, number>();
  private consecutiveWanFails = 0;
  private consecutiveDegraded = 0;
  private activeOutageId: number | null = null;
  private activeOutageStart: number | null = null;
  private activeOutageCategory: string | null = null;
  private isDegradedAlerted = false;

  constructor(
    private readonly db: AppDatabase,
    private readonly onAlert: (event: AlertEvent) => void
  ) {
    // Resume open outage if server restarted while offline
    const open = db.get<{ id: number; started_at: number; category: string }>(
      'SELECT id, started_at, category FROM outage_queue WHERE ended_at IS NULL ORDER BY id DESC LIMIT 1'
    );
    if (open) {
      this.activeOutageId = open.id;
      this.activeOutageStart = open.started_at;
      this.activeOutageCategory = open.category;
    }
  }

  private canSend(key: string, cooldownMin: number): boolean {
    const last = this.lastSentByKey.get(key) ?? 0;
    return Date.now() - last >= cooldownMin * 60_000;
  }

  private async emitAlert(
    key: string,
    severity: AlertSeverity,
    category: string,
    title: string,
    message: string,
    skipCooldown = false
  ): Promise<AlertEvent | null> {
    const settings = getSettings(this.db);
    if (!skipCooldown && !this.canSend(key, settings.alerts.cooldownMin)) {
      return null;
    }
    this.lastSentByKey.set(key, Date.now());

    const channelsSent = await dispatchToChannels(settings, title, message, severity);
    const ts = Date.now();
    const event: AlertEvent = {
      ts,
      severity,
      category,
      title,
      message,
      delivered: channelsSent.length > 0 ? 1 : 0,
      channels_sent: channelsSent.length > 0 ? channelsSent.join(',') : null,
    };

    const inserted = this.db.run(
      `INSERT INTO alert_events (ts, severity, category, title, message, delivered, channels_sent)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      event.ts,
      event.severity,
      event.category,
      event.title,
      event.message,
      event.delivered,
      event.channels_sent
    );
    event.id = inserted.lastInsertRowid;
    this.onAlert(event);
    return event;
  }

  public async handleInternetSample(sample: InternetSample): Promise<void> {
    const settings = getSettings(this.db);

    if (sample.status === 'wan_down' || sample.status === 'gateway_down') {
      this.consecutiveWanFails += 1;
      this.consecutiveDegraded = 0;

      // Require 2 consecutive failures before recording outage (hysteresis)
      if (this.consecutiveWanFails >= 2 && this.activeOutageId === null) {
        const category = sample.status;
        const details =
          sample.status === 'gateway_down'
            ? `Không ping được Router/Gateway (${sample.gateway_ip ?? 'unknown'})`
            : 'Router vẫn online nhưng mất kết nối Internet (1.1.1.1 & 8.8.8.8 timeout)';
        const inserted = this.db.run(
          'INSERT INTO outage_queue (started_at, ended_at, category, details, sent) VALUES (?, NULL, ?, ?, 0)',
          sample.ts,
          category,
          details
        );
        this.activeOutageId = inserted.lastInsertRowid;
        this.activeOutageStart = sample.ts;
        this.activeOutageCategory = category;

        if (settings.alerts.onWanDown) {
          await this.emitAlert(
            `outage:${category}`,
            'critical',
            category,
            sample.status === 'gateway_down'
              ? 'Lỗi Router / Mạng nội bộ'
              : 'Mất kết nối Internet (ISP)',
            `${details}\nBắt đầu lúc: ${formatClockVi(sample.ts)}`,
            true
          );
        }
      }
      return;
    }

    // Back online or degraded: close any open outage and send summary report
    this.consecutiveWanFails = 0;
    if (this.activeOutageId !== null && this.activeOutageStart !== null) {
      const outageId = this.activeOutageId;
      const startedAt = this.activeOutageStart;
      const category = this.activeOutageCategory ?? 'wan_down';
      const durationMs = Math.max(0, sample.ts - startedAt);
      this.db.run(
        'UPDATE outage_queue SET ended_at = ?, sent = 1 WHERE id = ?',
        sample.ts,
        outageId
      );
      this.activeOutageId = null;
      this.activeOutageStart = null;
      this.activeOutageCategory = null;

      if (settings.alerts.onWanDown) {
        await this.emitAlert(
          `outage_recovered:${outageId}`,
          'recovery',
          'outage_recovered',
          category === 'gateway_down'
            ? 'Router / Mạng nội bộ đã khôi phục'
            : 'Mạng Internet đã có lại!',
          `Thời gian mất kết nối: ${formatDurationVi(durationMs)} (${formatClockVi(startedAt)} → ${formatClockVi(sample.ts)})\nPing hiện tại: ${sample.wan_ms ?? '?'} ms | Packet loss: ${sample.packet_loss}%`,
          true
        );
      }
    }

    if (sample.status === 'degraded') {
      this.consecutiveDegraded += 1;
      if (this.consecutiveDegraded >= 3 && !this.isDegradedAlerted && settings.alerts.onDegraded) {
        this.isDegradedAlerted = true;
        await this.emitAlert(
          'internet:degraded',
          'warning',
          'degraded',
          'Mạng Internet đang chập chờn',
          `Độ trễ: ${sample.wan_ms ?? '?'} ms | Jitter: ${sample.jitter_ms ?? '?'} ms | Rớt gói: ${sample.packet_loss}%`
        );
      }
    } else {
      this.consecutiveDegraded = 0;
      this.isDegradedAlerted = false;
    }
  }

  public async handleServiceChanges(changes: ServiceStateChange[]): Promise<void> {
    const settings = getSettings(this.db);
    if (!settings.alerts.onServiceDown) return;

    for (const item of changes) {
      if (item.transitioned === 'down') {
        await this.emitAlert(
          `service:${item.service.id}:down`,
          'critical',
          'service_down',
          `Dịch vụ ngừng phản hồi: ${item.service.name}`,
          `Mục tiêu: ${item.service.target}${item.service.port ? `:${item.service.port}` : ''} (${item.service.type.toUpperCase()})\nLỗi: ${item.check.error ?? 'Timeout'}`,
          true
        );
      } else if (item.transitioned === 'recovered') {
        await this.emitAlert(
          `service:${item.service.id}:recovered`,
          'recovery',
          'service_recovered',
          `Dịch vụ đã hoạt động lại: ${item.service.name}`,
          `Mục tiêu: ${item.service.target}${item.service.port ? `:${item.service.port}` : ''}\nĐộ trễ: ${item.check.latency_ms ?? '?'} ms`,
          true
        );
      }
    }
  }

  public async handleNewUnknownDevice(device: LanDevice): Promise<void> {
    const settings = getSettings(this.db);
    if (!settings.alerts.onUnknownDevice) return;
    await this.emitAlert(
      `device:new:${device.mac}`,
      'warning',
      'new_device',
      'Phát hiện thiết bị lạ trong mạng LAN',
      `IP: ${device.ip}\nMAC: ${device.mac}\nHãng: ${device.vendor ?? 'Không xác định'}${device.hostname ? `\nHostname: ${device.hostname}` : ''}`,
      true
    );
  }

  public async handleCriticalDeviceTransition(
    device: LanDevice,
    status: 'offline' | 'online'
  ): Promise<void> {
    const settings = getSettings(this.db);
    if (!settings.alerts.onCriticalDevice) return;
    const displayName = device.custom_name || device.hostname || device.vendor || device.ip;
    if (status === 'offline') {
      await this.emitAlert(
        `device:${device.mac}:down`,
        'critical',
        'device_down',
        `Thiết bị quan trọng mất kết nối: ${displayName}`,
        `IP cuối: ${device.ip} | MAC: ${device.mac}`,
        true
      );
    } else {
      await this.emitAlert(
        `device:${device.mac}:up`,
        'recovery',
        'device_recovered',
        `Thiết bị quan trọng đã online lại: ${displayName}`,
        `IP: ${device.ip} | MAC: ${device.mac}`,
        true
      );
    }
  }

  public async handleSpeedtestRun(run: SpeedtestRun): Promise<void> {
    const settings = getSettings(this.db);
    if (
      !settings.alerts.onLowSpeed ||
      run.status !== 'ok' ||
      settings.alerts.minDownloadMbps <= 0
    ) {
      return;
    }
    if (run.download_mbps < settings.alerts.minDownloadMbps) {
      await this.emitAlert(
        'speedtest:low',
        'warning',
        'low_speed',
        'Tốc độ mạng thấp hơn ngưỡng cảnh báo',
        `Download: ${run.download_mbps} Mbps (ngưỡng ${settings.alerts.minDownloadMbps} Mbps)\nUpload: ${run.upload_mbps} Mbps | Ping: ${run.ping_ms} ms`
      );
    }
  }

  public async sendTestNotification(channel: 'telegram' | 'discord' | 'email'): Promise<{ ok: boolean; error?: string }> {
    const settings = getSettings(this.db);
    const title = 'Kiểm tra thông báo HomeNet Pulse';
    const message = 'Nếu bạn nhận được tin nhắn này, kênh cảnh báo đã hoạt động chính xác!';

    try {
      if (channel === 'telegram') {
        const ok = await sendTelegram(
          settings.channels.telegram.botToken,
          settings.channels.telegram.chatId,
          title,
          message,
          'info'
        );
        return ok ? { ok: true } : { ok: false, error: 'Telegram từ chối yêu cầu. Kiểm tra Bot Token và Chat ID.' };
      }
      if (channel === 'discord') {
        const ok = await sendDiscord(settings.channels.discord.webhookUrl, title, message, 'info');
        return ok ? { ok: true } : { ok: false, error: 'Discord Webhook trả về lỗi. Kiểm tra lại URL.' };
      }
      const ok = await sendEmail(settings.channels.email, title, message, 'info');
      return ok ? { ok: true } : { ok: false, error: 'Thiếu thông tin SMTP (host, user, password, người nhận).' };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Lỗi gửi thông báo' };
    }
  }
}
