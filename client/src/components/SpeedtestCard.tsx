import { useState } from 'react';
import { ArrowDown, ArrowUp, Loader2, Play, Zap } from 'lucide-react';
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis } from 'recharts';
import { SpeedtestRun } from '../types';
import { formatRelativeTime } from '../hooks/useLiveStatus';

interface Props {
  runs: SpeedtestRun[];
  onRunSpeedtest: () => Promise<void>;
}

export function SpeedtestCard({ runs, onRunSpeedtest }: Props) {
  const [running, setRunning] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const okRuns = runs.filter((r) => r.status === 'ok');
  const latest = okRuns[0] ?? null;
  const latestError = runs[0]?.status === 'error' ? runs[0] : null;
  const chartData = [...okRuns]
    .slice(0, 8)
    .reverse()
    .map((r) => ({
      label: new Date(r.ts).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
      down: r.download_mbps,
      up: r.upload_mbps,
    }));

  const handleRun = async () => {
    setRunning(true);
    setErr(null);
    try {
      await onRunSpeedtest();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Không thể chạy Speedtest');
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="rounded-2xl border border-slate-800/80 bg-slate-900/55 p-5 backdrop-blur-sm">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <Zap className="h-4 w-4 text-amber-400" />
            Speedtest (Cloudflare)
          </h3>
          <p className="mt-0.5 text-xs text-slate-400">
            {latest
              ? `Lần đo gần nhất: ${formatRelativeTime(latest.ts)}`
              : 'Chưa có kết quả đo tốc độ'}
          </p>
        </div>

        <button
          type="button"
          onClick={handleRun}
          disabled={running}
          className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50 transition"
        >
          {running ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Play className="h-3.5 w-3.5" />
          )}
          <span>{running ? 'Đang đo...' : 'Đo ngay'}</span>
        </button>
      </div>

      {(err || latestError) && (
        <div className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          {err || (
            <>
              Lần đo gần nhất thất bại ({formatRelativeTime(latestError!.ts)}):{' '}
              <strong>{latestError!.error || 'Không rõ nguyên nhân'}</strong>
            </>
          )}
        </div>
      )}

      <div className="mt-4 grid grid-cols-2 gap-3">
        <div className="rounded-xl border border-slate-800/70 bg-slate-950/60 p-3">
          <div className="flex items-center gap-1 text-[11px] text-emerald-400">
            <ArrowDown className="h-3 w-3" /> Download
          </div>
          <div className="mt-1 font-mono-num text-xl font-bold text-slate-100">
            {latest ? latest.download_mbps.toFixed(1) : '—'}{' '}
            <span className="text-xs font-normal text-slate-400">Mbps</span>
          </div>
        </div>
        <div className="rounded-xl border border-slate-800/70 bg-slate-950/60 p-3">
          <div className="flex items-center gap-1 text-[11px] text-sky-400">
            <ArrowUp className="h-3 w-3" /> Upload
          </div>
          <div className="mt-1 font-mono-num text-xl font-bold text-slate-100">
            {latest ? latest.upload_mbps.toFixed(1) : '—'}{' '}
            <span className="text-xs font-normal text-slate-400">Mbps</span>
          </div>
        </div>
      </div>

      {latest && (
        <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-400 px-1">
          <span>
            Ping: <strong className="font-mono-num text-slate-200">{latest.ping_ms} ms</strong> • Jitter:{' '}
            <strong className="font-mono-num text-slate-200">{latest.jitter_ms} ms</strong>
          </span>
          <span className="truncate">{latest.server_name}</span>
        </div>
      )}

      {chartData.length >= 2 && (
        <div className="mt-3 h-[84px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData} margin={{ top: 4, right: 0, left: 0, bottom: 0 }}>
              <XAxis
                dataKey="label"
                tick={{ fill: '#64748b', fontSize: 10 }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#0f172a',
                  borderColor: '#334155',
                  borderRadius: 8,
                  fontSize: 11,
                }}
                formatter={(val: number, name: string) => [
                  `${val.toFixed(1)} Mbps`,
                  name === 'down' ? 'Download' : 'Upload',
                ]}
              />
              <Bar dataKey="down" fill="#10b981" radius={[3, 3, 0, 0]} />
              <Bar dataKey="up" fill="#38bdf8" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}
