import { Activity } from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { InternetSample } from '../types';
import { formatTimeShort } from '../hooks/useLiveStatus';

interface Props {
  samples: InternetSample[];
  range: '15m' | '1h' | '6h' | '24h';
  onRangeChange: (r: '15m' | '1h' | '6h' | '24h') => void;
}

const RANGES: Array<{ id: '15m' | '1h' | '6h' | '24h'; label: string }> = [
  { id: '15m', label: '15p' },
  { id: '1h', label: '1g' },
  { id: '6h', label: '6g' },
  { id: '24h', label: '24g' },
];

export function InternetHealthCard({ samples, range, onRangeChange }: Props) {
  const latest = samples[samples.length - 1];
  const chartData = samples.map((s) => ({
    time: formatTimeShort(s.ts),
    gateway: s.gateway_ms,
    wan: s.wan_ms,
    loss: s.packet_loss,
  }));

  return (
    <div className="rounded-2xl border border-slate-800/80 bg-slate-900/55 p-5 backdrop-blur-sm flex flex-col">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <Activity className="h-4 w-4 text-emerald-400" />
            Độ trễ Ping: Router vs Internet
          </h3>
          <p className="mt-0.5 text-xs text-slate-400">
            So sánh độ trễ LAN nội bộ (Gateway) và đường ra Internet (1.1.1.1 / 8.8.8.8)
          </p>
        </div>

        <div className="inline-flex rounded-lg border border-slate-800 bg-slate-950/70 p-0.5">
          {RANGES.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => onRangeChange(r.id)}
              className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                range === r.id
                  ? 'bg-slate-800 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-4 grid grid-cols-3 gap-2.5">
        <MetricBox
          label="Gateway (LAN)"
          value={latest?.gateway_ms !== null && latest?.gateway_ms !== undefined ? `${latest.gateway_ms} ms` : '—'}
          dot="bg-indigo-400"
        />
        <MetricBox
          label="Jitter"
          value={latest?.jitter_ms !== null && latest?.jitter_ms !== undefined ? `${latest.jitter_ms} ms` : '—'}
          dot="bg-sky-400"
        />
        <MetricBox
          label="Rớt gói (Loss)"
          value={latest ? `${latest.packet_loss}%` : '—'}
          dot={latest && latest.packet_loss > 0 ? 'bg-amber-400' : 'bg-emerald-400'}
        />
      </div>

      <div className="mt-4 h-[210px] w-full">
        {chartData.length >= 2 ? (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={chartData} margin={{ top: 8, right: 8, left: 4, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
              <XAxis
                dataKey="time"
                tick={{ fill: '#64748b', fontSize: 10 }}
                tickLine={false}
                axisLine={false}
                minTickGap={35}
              />
              <YAxis
                tick={{ fill: '#64748b', fontSize: 10 }}
                tickLine={false}
                axisLine={false}
                width={46}
                unit="ms"
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#0f172a',
                  borderColor: '#334155',
                  borderRadius: 10,
                  fontSize: 12,
                }}
                formatter={(value: number, name: string) => [
                  value !== null ? `${value} ms` : 'Timeout',
                  name === 'wan' ? 'Internet (WAN)' : 'Router (Gateway)',
                ]}
              />
              <Line
                type="monotone"
                dataKey="wan"
                stroke="#10b981"
                strokeWidth={2}
                dot={false}
                connectNulls={false}
                isAnimationActive={false}
              />
              <Line
                type="monotone"
                dataKey="gateway"
                stroke="#818cf8"
                strokeWidth={1.8}
                dot={false}
                connectNulls={false}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        ) : (
          <div className="flex h-full items-center justify-center rounded-xl border border-dashed border-slate-800 bg-slate-950/40 text-xs text-slate-400">
            Đang thu thập mẫu ping đầu tiên...
          </div>
        )}
      </div>
    </div>
  );
}

function MetricBox({ label, value, dot }: { label: string; value: string; dot: string }) {
  return (
    <div className="rounded-xl border border-slate-800/70 bg-slate-950/60 px-3 py-2.5">
      <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
        <span className={`h-2 w-2 rounded-full ${dot}`} />
        <span className="truncate">{label}</span>
      </div>
      <div className="mt-1 font-mono-num text-sm font-semibold text-slate-100">{value}</div>
    </div>
  );
}
