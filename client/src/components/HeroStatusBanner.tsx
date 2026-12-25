import {
  Activity,
  AlertTriangle,
  Globe,
  Maximize2,
  Minimize2,
  Router,
  ShieldAlert,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { InternetSample, PublicIpInfo } from '../types';

interface Props {
  latest: InternetSample | null;
  uptime24h: number | null;
  gatewayIp: string | null;
  publicIp: PublicIpInfo;
  devicesOnline: number;
  devicesUnknown: number;
  sseConnected: boolean;
  kioskMode: boolean;
  onToggleKiosk: () => void;
}

const STATUS_META = {
  online: {
    label: 'Mạng đang hoạt động ổn định',
    sublabel: 'Router nội bộ và kết nối Internet đều phản hồi tốt.',
    ring: 'border-emerald-500/35 bg-emerald-950/25',
    dot: 'bg-emerald-400',
    pingDot: 'bg-emerald-400',
    text: 'text-emerald-300',
    icon: Wifi,
  },
  degraded: {
    label: 'Mạng Internet đang chập chờn',
    sublabel: 'Độ trễ cao hoặc đang có rớt gói tin.',
    ring: 'border-amber-500/40 bg-amber-950/25',
    dot: 'bg-amber-400',
    pingDot: 'bg-amber-400',
    text: 'text-amber-300',
    icon: AlertTriangle,
  },
  wan_down: {
    label: 'Mất kết nối Internet (Lỗi ISP)',
    sublabel: 'Router vẫn online nhưng không ra được Internet (1.1.1.1 / 8.8.8.8 timeout).',
    ring: 'border-rose-500/45 bg-rose-950/30',
    dot: 'bg-rose-400',
    pingDot: 'bg-rose-400',
    text: 'text-rose-300',
    icon: WifiOff,
  },
  gateway_down: {
    label: 'Lỗi Router / Mạng nội bộ',
    sublabel: 'Không thể ping tới Router Gateway trong mạng LAN.',
    ring: 'border-rose-500/50 bg-rose-950/35',
    dot: 'bg-rose-500',
    pingDot: 'bg-rose-500',
    text: 'text-rose-300',
    icon: Router,
  },
};

export function HeroStatusBanner({
  latest,
  uptime24h,
  gatewayIp,
  publicIp,
  devicesOnline,
  devicesUnknown,
  sseConnected,
  kioskMode,
  onToggleKiosk,
}: Props) {
  const status = latest?.status ?? 'online';
  const meta = STATUS_META[status];
  const Icon = meta.icon;

  return (
    <section
      className={`rounded-2xl border p-5 sm:p-6 backdrop-blur-sm transition-colors ${meta.ring}`}
    >
      <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-start gap-4">
          <div className="relative mt-0.5 flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-slate-900/80 border border-slate-700/60">
            <Icon className={`h-6 w-6 ${meta.text}`} />
            <span className="absolute -right-1 -top-1 flex h-3.5 w-3.5">
              <span
                className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-70 ${meta.pingDot}`}
              />
              <span className={`relative inline-flex h-3.5 w-3.5 rounded-full ${meta.dot}`} />
            </span>
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className={`text-xl sm:text-2xl font-bold tracking-tight ${meta.text}`}>
                {latest ? meta.label : 'Đang đo tình trạng mạng...'}
              </h2>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                  sseConnected
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                    : 'border-slate-700 bg-slate-800/80 text-slate-400'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${sseConnected ? 'bg-emerald-400' : 'bg-slate-500'}`}
                />
                {sseConnected ? 'Realtime SSE' : 'Đang kết nối lại...'}
              </span>
            </div>
            <p className="mt-1 text-sm text-slate-400">
              {latest ? meta.sublabel : 'Đang gửi gói ping đầu tiên tới Gateway và DNS công cộng.'}
            </p>
            <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <Router className="h-3.5 w-3.5 text-slate-500" />
                Gateway:{' '}
                <strong className="font-mono-num text-slate-200">{gatewayIp ?? '—'}</strong>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Globe className="h-3.5 w-3.5 text-slate-500" />
                Public IP:{' '}
                <strong className="font-mono-num text-slate-200">{publicIp.ip ?? '—'}</strong>
                {publicIp.isp && <span className="text-slate-500">({publicIp.isp})</span>}
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 w-full lg:w-auto">
            <StatPill
              label="Uptime 24h"
              value={uptime24h !== null ? `${uptime24h.toFixed(2)}%` : '—'}
              tone={uptime24h !== null && uptime24h < 99 ? 'amber' : 'emerald'}
            />
            <StatPill
              label="Ping WAN"
              value={latest?.wan_ms !== null && latest?.wan_ms !== undefined ? `${latest.wan_ms} ms` : '—'}
              tone={
                latest?.wan_ms !== null && latest?.wan_ms !== undefined && latest.wan_ms > 100
                  ? 'amber'
                  : 'sky'
              }
            />
            <StatPill
              label="DNS Lookup"
              value={latest?.dns_ms !== null && latest?.dns_ms !== undefined ? `${latest.dns_ms} ms` : '—'}
              tone="slate"
            />
            <StatPill
              label="LAN Online"
              value={`${devicesOnline}`}
              sub={devicesUnknown > 0 ? `${devicesUnknown} lạ` : undefined}
              tone={devicesUnknown > 0 ? 'amber' : 'slate'}
              icon={devicesUnknown > 0 ? <ShieldAlert className="h-3 w-3 text-amber-400" /> : <Activity className="h-3 w-3 text-slate-400" />}
            />
          </div>

          <button
            type="button"
            onClick={onToggleKiosk}
            title={kioskMode ? 'Thoát chế độ treo tường (Kiosk)' : 'Bật chế độ treo tường (Kiosk)'}
            className="hidden sm:inline-flex items-center gap-1.5 rounded-xl border border-slate-700/70 bg-slate-900/70 px-3 py-2.5 text-xs font-medium text-slate-300 hover:border-slate-600 hover:text-white transition"
          >
            {kioskMode ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            <span>{kioskMode ? 'Thoát Kiosk' : 'Kiosk'}</span>
          </button>
        </div>
      </div>
    </section>
  );
}

function StatPill({
  label,
  value,
  sub,
  tone,
  icon,
}: {
  label: string;
  value: string;
  sub?: string;
  tone: 'emerald' | 'amber' | 'sky' | 'slate';
  icon?: React.ReactNode;
}) {
  const colorMap = {
    emerald: 'text-emerald-300',
    amber: 'text-amber-300',
    sky: 'text-sky-300',
    slate: 'text-slate-100',
  };
  return (
    <div className="rounded-xl border border-slate-800/80 bg-slate-950/60 px-3.5 py-2.5 min-w-[104px]">
      <div className="flex items-center justify-between gap-1 text-[11px] font-medium text-slate-400">
        <span>{label}</span>
        {icon}
      </div>
      <div className="mt-1 flex items-baseline gap-1.5">
        <span className={`font-mono-num text-base font-semibold ${colorMap[tone]}`}>{value}</span>
        {sub && (
          <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
            {sub}
          </span>
        )}
      </div>
    </div>
  );
}
