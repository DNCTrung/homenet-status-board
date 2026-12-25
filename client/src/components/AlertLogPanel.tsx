import { AlertTriangle, BellRing, CheckCircle2, Info, XCircle } from 'lucide-react';
import { AlertEvent } from '../types';
import { formatRelativeTime } from '../hooks/useLiveStatus';

interface Props {
  alerts: AlertEvent[];
}

const META = {
  critical: {
    icon: XCircle,
    color: 'text-rose-400',
    badge: 'border-rose-500/35 bg-rose-500/10 text-rose-300',
  },
  warning: {
    icon: AlertTriangle,
    color: 'text-amber-400',
    badge: 'border-amber-500/35 bg-amber-500/10 text-amber-300',
  },
  recovery: {
    icon: CheckCircle2,
    color: 'text-emerald-400',
    badge: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300',
  },
  info: {
    icon: Info,
    color: 'text-sky-400',
    badge: 'border-sky-500/35 bg-sky-500/10 text-sky-300',
  },
};

export function AlertLogPanel({ alerts }: Props) {
  return (
    <div className="rounded-2xl border border-slate-800/80 bg-slate-900/55 p-5 backdrop-blur-sm">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <BellRing className="h-4 w-4 text-rose-400" />
            Nhật ký sự cố & Cảnh báo
          </h3>
          <p className="mt-0.5 text-xs text-slate-400">
            Ghi nhận rớt mạng, khôi phục, thiết bị lạ và dịch vụ lỗi
          </p>
        </div>
        <span className="font-mono-num text-[11px] text-slate-500">{alerts.length} sự kiện</span>
      </div>

      <div className="mt-4 max-h-[270px] overflow-y-auto space-y-2.5 pr-1">
        {alerts.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 bg-slate-950/40 p-5 text-center text-xs text-slate-400">
            Chưa có sự cố nào được ghi nhận. Mạng nhà bạn đang rất yên bình!
          </div>
        ) : (
          alerts.map((a, idx) => {
            const meta = META[a.severity] ?? META.info;
            const Icon = meta.icon;
            return (
              <div
                key={a.id ?? idx}
                className="rounded-xl border border-slate-800/75 bg-slate-950/55 p-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2 min-w-0">
                    <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${meta.color}`} />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-100">{a.title}</div>
                      <p className="mt-0.5 whitespace-pre-line text-[11px] text-slate-400 leading-relaxed">
                        {a.message}
                      </p>
                    </div>
                  </div>
                  <span className="shrink-0 text-[10px] text-slate-500">
                    {formatRelativeTime(a.ts)}
                  </span>
                </div>
                {a.channels_sent && (
                  <div className="mt-2 flex flex-wrap items-center gap-1 pl-6">
                    <span className="text-[10px] text-slate-500">Đã gửi:</span>
                    {a.channels_sent.split(',').map((ch) => (
                      <span
                        key={ch}
                        className={`rounded border px-1.5 py-0.5 text-[10px] uppercase ${meta.badge}`}
                      >
                        {ch}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
