export type InternetStatus = 'online' | 'degraded' | 'gateway_down' | 'wan_down';
export type BandwidthSource = 'router_api' | 'snmp' | 'upnp' | 'nic' | 'unavailable';
export type BandwidthMode = 'auto' | 'router_api' | 'nic' | 'upnp_any';
export type ServiceType = 'icmp' | 'tcp' | 'http';
export type AlertSeverity = 'info' | 'warning' | 'critical' | 'recovery';

export interface InternetSample {
  id?: number;
  ts: number;
  gateway_ip: string | null;
  gateway_ms: number | null;
  wan_ms: number | null;
  jitter_ms: number | null;
  packet_loss: number;
  dns_ms: number | null;
  status: InternetStatus;
}

export interface BandwidthSample {
  id?: number;
  ts: number;
  rx_mbps: number;
  tx_mbps: number;
  source: BandwidthSource;
  link_down_mbps: number | null;
  link_up_mbps: number | null;
}

export interface BandwidthState {
  current: BandwidthSample | null;
  source: BandwidthSource;
  sourceLabel: string;
  sourceDetail: string;
  interfaceName: string | null;
  lastError: string | null;
  ignoredUpnpDevices?: Array<{ ip: string; name: string }>;
}

export interface SpeedtestRun {
  id?: number;
  ts: number;
  download_mbps: number;
  upload_mbps: number;
  ping_ms: number;
  jitter_ms: number;
  server_name: string | null;
  status: 'ok' | 'error';
  error: string | null;
}

export interface LanDevice {
  mac: string;
  ip: string;
  hostname: string | null;
  vendor: string | null;
  custom_name: string | null;
  category: string;
  is_trusted: number;
  is_critical: number;
  is_online: number;
  first_seen: number;
  last_seen: number;
}

export interface MonitoredService {
  id: number;
  name: string;
  type: ServiceType;
  target: string;
  port: number | null;
  interval_sec: number;
  timeout_ms: number;
  fail_threshold: number;
  enabled: number;
  created_at: number;
}

export interface ServiceCheck {
  id?: number;
  service_id: number;
  ts: number;
  ok: number;
  latency_ms: number | null;
  status_code: number | null;
  error: string | null;
}

export interface ServiceWithStats extends MonitoredService {
  latest: ServiceCheck | null;
  heartbeats: ServiceCheck[];
  uptime24h: number | null;
  uptime7d: number | null;
  uptime30d: number | null;
  isDown: boolean;
}

export interface AlertEvent {
  id?: number;
  ts: number;
  severity: AlertSeverity;
  category: string;
  title: string;
  message: string;
  delivered: number;
  channels_sent: string | null;
}

export interface AppSettings {
  alerts: {
    cooldownMin: number;
    latencyThresholdMs: number;
    packetLossThresholdPct: number;
    minDownloadMbps: number;
    onWanDown: boolean;
    onDegraded: boolean;
    onServiceDown: boolean;
    onCriticalDevice: boolean;
    onUnknownDevice: boolean;
    onLowSpeed: boolean;
  };
  channels: {
    telegram: {
      enabled: boolean;
      botToken: string;
      chatId: string;
    };
    discord: {
      enabled: boolean;
      webhookUrl: string;
    };
    email: {
      enabled: boolean;
      host: string;
      port: number;
      secure: boolean;
      user: string;
      pass: string;
      from: string;
      to: string;
    };
  };
  bandwidth: {
    mode: BandwidthMode;
  };
  routerApi: {
    enabled: boolean;
    type: 'viettel_vht';
    host: string;
    port: number;
    useHttps: boolean;
    username: string;
    password: string;
  };
  snmp: {
    enabled: boolean;
    host: string;
    community: string;
    interfaceIndex: number | null;
  };
  speedtest: {
    intervalMin: number;
  };
}

export const DEFAULT_SETTINGS: AppSettings = {
  alerts: {
    cooldownMin: 5,
    latencyThresholdMs: 120,
    packetLossThresholdPct: 5,
    minDownloadMbps: 0,
    onWanDown: true,
    onDegraded: true,
    onServiceDown: true,
    onCriticalDevice: true,
    onUnknownDevice: true,
    onLowSpeed: false,
  },
  channels: {
    telegram: {
      enabled: false,
      botToken: '',
      chatId: '',
    },
    discord: {
      enabled: false,
      webhookUrl: '',
    },
    email: {
      enabled: false,
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      user: '',
      pass: '',
      from: '',
      to: '',
    },
  },
  bandwidth: {
    mode: 'auto',
  },
  routerApi: {
    enabled: false,
    type: 'viettel_vht',
    host: '192.168.1.1',
    port: 443,
    useHttps: true,
    username: 'admin',
    password: '',
  },
  snmp: {
    enabled: false,
    host: '',
    community: 'public',
    interfaceIndex: null,
  },
  speedtest: {
    intervalMin: 120,
  },
};
