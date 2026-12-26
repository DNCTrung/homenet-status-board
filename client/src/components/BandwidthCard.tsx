import { ArrowDown, ArrowUp, Info, Gauge } from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BandwidthSample, BandwidthState } from '../types';
import { formatTimeShort } from '../hooks/useLiveStatus';

interface Props {
  state: BandwidthState | null;
  samples: BandwidthSample[];
}

export function BandwidthCard({ state, samples }: Props) {
  const current = state?.current;
  const rx = current?.rx_mbps ?? 0;
  const tx = current?.tx_mbps ?? 0;
  const source = state?.source ?? 'unavailable';

  const badgeStyles: Record<string, string> = {
    router_api: 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300',
    upnp: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
    snmp: 'border-sky-500/30 bg-sky-500/10 text-sky-300',
    nic: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
    unavailable: 'border-slate-700 bg-slate-800/70 text-slate-300',
  };

  const chartData = samples.map((s) => ({
    time: formatTimeShort(s.ts),
    rx: Number(s.rx_mbps.toFixed(2)),
    tx: Number(s.tx_mbps.toFixed(2)),
  }));

  return (
    <div className="rounded-2xl border border-slate-800/80 bg-slate-900/55 p-5 backdrop-blur-sm flex flex-col">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <Gauge className="h-4 w-4 text-sky-400" />
            Băng thông thời gian thực
          </h3>
          <p className="mt-0.5 text-xs text-slate-400">
            {state?.sourceDetail ?? 'Đang dò nguồn đo lưu lượng...'}
          </p>
        </div>
        <span
          className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[11px] font-medium ${badgeStyles[source]}`}
        >
          {state?.sourceLabel ?? 'Đang dò...'}
        </span>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3">
        <div className="rounded-xl border border-slate-800/70 bg-slate-950/60 p-3">
          <div className="flex items-center gap-1.5 text-xs text-emerald-400">
            <ArrowDown className="h-3.5 w-3.5" />
            <span>Tải xuống (Download)</span>
          </div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="font-mono-num text-2xl font-bold text-slate-50">
              {source === 'unavailable' ? '—' : rx.toFixed(2)}
            </span>
            <span className="text-xs text-slate-400">Mbps</span>
          </div>
          {current?.link_down_mbps && (
            <div className="mt-0.5 text-[11px] text-slate-500">
              Link max: {current.link_down_mbps} Mbps
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-800/70 bg-slate-950/60 p-3">
          <div className="flex items-center gap-1.5 text-xs text-sky-400">
            <ArrowUp className="h-3.5 w-3.5" />
            <span>Tải lên (Upload)</span>
          </div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="font-mono-num text-2xl font-bold text-slate-50">
              {source === 'unavailable' ? '—' : tx.toFixed(2)}
            </span>
            <span className="text-xs text-slate-400">Mbps</span>
          </div>
          {current?.link_up_mbps && (
            <div className="mt-0.5 text-[11px] text-slate-500">
              Link max: {current.link_up_mbps} Mbps
            </div>
          )}
        </div>
      </div>

      <div className="mt-4 h-[210px] w-full">
        {chartData.length >= 2 ? (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chartData} margin={{ top: 8, right: 8, left: 4, bottom: 0 }}>
              <defs>
                <linearGradient id="rxGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#10b981" stopOpacity={0.35} />
                  <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="txGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#38bdf8" stopOpacity={0.3} />
                  <stop offset="95%" stopColor="#38bdf8" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
              <XAxis
                dataKey="time"
                tick={{ fill: '#64748b', fontSize: 10 }}
                tickLine={false}
                axisLine={false}
                minTickGap={30}
              />
              <YAxis
                tick={{ fill: '#64748b', fontSize: 10 }}
                tickLine={false}
                axisLine={false}
                width={44}
                tickFormatter={(v: number) => (v >= 10 ? v.toFixed(0) : v >= 1 ? v.toFixed(1) : v.toFixed(2))}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#0f172a',
                  borderColor: '#334155',
                  borderRadius: 10,
                  fontSize: 12,
                }}
                formatter={(value: number, name: string) => [
                  `${value.toFixed(2)} Mbps`,
                  name === 'rx' ? 'Download' : 'Upload',
                ]}
              />
              <Area
                type="monotone"
                dataKey="rx"
                stroke="#10b981"
                strokeWidth={2}
                fillOpacity={1}
                fill="url(#rxGrad)"
                isAnimationActive={false}
              />
              <Area
                type="monotone"
                dataKey="tx"
                stroke="#38bdf8"
                strokeWidth={2}
                fillOpacity={1}
                fill="url(#txGrad)"
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        ) : (
          <div className="flex h-full flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 bg-slate-950/40 px-4 text-center">
            <Info className="h-5 w-5 text-slate-500 mb-2" />
            <p className="text-xs text-slate-400">
              {source === 'unavailable'
                ? 'Chưa đọc được băng thông từ modem nhà mạng. Trên Linux, hệ thống sẽ tự dự phòng bằng card mạng host hoặc bạn có thể bật SNMP trong phần Cài đặt.'
                : 'Đang thu thập thêm điểm dữ liệu để vẽ biểu đồ realtime...'}
            </p>
          </div>
        )}
      </div>

      {source === 'nic' && (
        <p className="mt-2.5 text-[11px] text-amber-300/80">
          Lưu ý: Đang hiển thị lưu lượng qua card mạng máy chủ (CasaOS/Linux). Để đo tổng lưu lượng toàn nhà qua NAT, hãy bật Modem Viettel VHT ONT (PON) hoặc SNMP v2c trong Cài đặt.
        </p>
      )}
      {source === 'unavailable' && state?.lastError && (
        <p className="mt-2.5 text-[11px] text-rose-300/90">
          Lỗi: {state.lastError}
        </p>
      )}
    </div>
  );
}
