import { useState } from 'react';
import { Plus, Server, Trash2, X } from 'lucide-react';
import { ServiceType, ServiceWithStats } from '../types';
import { formatTimeShort } from '../hooks/useLiveStatus';

interface Props {
  services: ServiceWithStats[];
  onCreate: (payload: {
    name: string;
    type: ServiceType;
    target: string;
    port: number | null;
    interval_sec: number;
    fail_threshold: number;
  }) => Promise<void>;
  onDelete: (id: number) => Promise<void>;
}

const PRESETS: Array<{ label: string; name: string; type: ServiceType; target: string; port: number | null }> = [
  { label: 'Camera RTSP', name: 'Camera cổng trước', type: 'tcp', target: '192.168.1.100', port: 554 },
  { label: 'NAS SMB', name: 'NAS gia đình', type: 'tcp', target: '192.168.1.50', port: 445 },
  { label: 'Home Assistant', name: 'Home Assistant', type: 'http', target: 'http://192.168.1.20:8123', port: null },
  { label: 'Wi-Fi Mesh', name: 'Mesh Node tầng 2', type: 'icmp', target: '192.168.1.2', port: null },
];

export function ServicesPanel({ services, onCreate, onDelete }: Props) {
  const [showAdd, setShowAdd] = useState(false);
  const [name, setName] = useState('');
  const [type, setType] = useState<ServiceType>('icmp');
  const [target, setTarget] = useState('');
  const [port, setPort] = useState('');
  const [intervalSec, setIntervalSec] = useState('30');
  const [failThreshold, setFailThreshold] = useState('2');
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErr(null);
    try {
      await onCreate({
        name: name.trim(),
        type,
        target: target.trim(),
        port: type === 'tcp' ? Number.parseInt(port, 10) : null,
        interval_sec: Number.parseInt(intervalSec, 10) || 30,
        fail_threshold: Number.parseInt(failThreshold, 10) || 2,
      });
      setName('');
      setTarget('');
      setPort('');
      setShowAdd(false);
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Không thêm được dịch vụ');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="rounded-2xl border border-slate-800/80 bg-slate-900/55 p-5 backdrop-blur-sm">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <Server className="h-4 w-4 text-indigo-400" />
            Dịch vụ & Thiết bị nội bộ
          </h3>
          <p className="mt-0.5 text-xs text-slate-400">
            Theo dõi Camera IP, NAS, Home Assistant, Wi-Fi Mesh (ICMP / TCP / HTTP)
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowAdd(true)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-500/35 bg-indigo-500/15 px-3 py-1.5 text-xs font-medium text-indigo-300 hover:bg-indigo-500/25 transition"
        >
          <Plus className="h-3.5 w-3.5" />
          Thêm dịch vụ
        </button>
      </div>

      <div className="mt-4 space-y-3">
        {services.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 bg-slate-950/40 p-6 text-center text-xs text-slate-400">
            Chưa có dịch vụ nào. Bấm <strong>Thêm dịch vụ</strong> để giám sát Camera, NAS hoặc Home Assistant.
          </div>
        ) : (
          services.map((svc) => {
            const bars = svc.heartbeats;
            const padded = Math.max(0, 45 - bars.length);
            const isUp = svc.latest ? svc.latest.ok === 1 : true;
            return (
              <div
                key={svc.id}
                className="rounded-xl border border-slate-800/75 bg-slate-950/55 p-3.5 transition hover:border-slate-700/80"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                        !svc.latest
                          ? 'bg-slate-500'
                          : isUp
                            ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]'
                            : 'bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.8)]'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium text-slate-100">
                          {svc.name}
                        </span>
                        <span className="rounded border border-slate-700/70 bg-slate-800/70 px-1.5 py-0.5 font-mono-num text-[10px] uppercase text-slate-300">
                          {svc.type}
                        </span>
                      </div>
                      <div className="truncate font-mono-num text-[11px] text-slate-500">
                        {svc.target}
                        {svc.port ? `:${svc.port}` : ''}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <div className="text-right">
                      <div className="font-mono-num text-xs font-semibold text-emerald-300">
                        {svc.uptime24h !== null ? `${svc.uptime24h.toFixed(1)}%` : '—'}
                      </div>
                      <div className="font-mono-num text-[10px] text-slate-400">
                        {svc.latest?.latency_ms !== null && svc.latest?.latency_ms !== undefined
                          ? `${svc.latest.latency_ms} ms`
                          : svc.latest?.ok === 0
                            ? svc.latest.error ?? 'Lỗi'
                            : 'Chờ đo'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void onDelete(svc.id)}
                      title="Xóa dịch vụ"
                      className="rounded-lg p-1.5 text-slate-500 hover:bg-rose-500/15 hover:text-rose-300 transition"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* Heartbeat 45-bar strip */}
                <div className="mt-2.5 flex items-center gap-[3px]" aria-label="Biểu đồ Heartbeat">
                  {Array.from({ length: padded }).map((_, idx) => (
                    <span
                      key={`empty-${idx}`}
                      className="h-5 flex-1 rounded-[2px] bg-slate-800/50"
                    />
                  ))}
                  {bars.map((b, idx) => (
                    <span
                      key={b.id ?? idx}
                      title={`${formatTimeShort(b.ts)} • ${
                        b.ok === 1
                          ? `OK${b.latency_ms !== null ? ` (${b.latency_ms} ms)` : ''}`
                          : `LỖI (${b.error ?? 'Timeout'})`
                      }`}
                      className={`h-5 flex-1 rounded-[2px] transition-transform hover:scale-y-125 ${
                        b.ok === 1 ? 'bg-emerald-500/85' : 'bg-rose-500/90'
                      }`}
                    />
                  ))}
                </div>
              </div>
            );
          })
        )}
      </div>

      {showAdd && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-slate-700/80 bg-slate-900 p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <h4 className="text-base font-semibold text-white">Thêm dịch vụ cần giám sát</h4>
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3 flex flex-wrap gap-1.5">
              {PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => {
                    setName(p.name);
                    setType(p.type);
                    setTarget(p.target);
                    setPort(p.port ? String(p.port) : '');
                  }}
                  className="rounded-full border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-[11px] text-slate-300 hover:border-indigo-500/50 hover:text-indigo-200 transition"
                >
                  + {p.label}
                </button>
              ))}
            </div>

            <form onSubmit={handleSubmit} className="mt-4 space-y-3">
              <div>
                <label className="text-xs font-medium text-slate-300">Tên hiển thị</label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ví dụ: Camera sân trước"
                  className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="text-xs font-medium text-slate-300">Loại kiểm tra</label>
                  <select
                    value={type}
                    onChange={(e) => setType(e.target.value as ServiceType)}
                    className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="icmp">ICMP Ping</option>
                    <option value="tcp">TCP Port</option>
                    <option value="http">HTTP(S)</option>
                  </select>
                </div>
                <div className={type === 'tcp' ? 'col-span-1' : 'col-span-2'}>
                  <label className="text-xs font-medium text-slate-300">
                    {type === 'http' ? 'URL đầy đủ' : 'IP / Hostname'}
                  </label>
                  <input
                    required
                    value={target}
                    onChange={(e) => setTarget(e.target.value)}
                    placeholder={type === 'http' ? 'http://192.168.1.20:8123' : '192.168.1.100'}
                    className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono-num text-sm text-white focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                {type === 'tcp' && (
                  <div>
                    <label className="text-xs font-medium text-slate-300">Cổng (Port)</label>
                    <input
                      required
                      type="number"
                      min={1}
                      max={65535}
                      value={port}
                      onChange={(e) => setPort(e.target.value)}
                      placeholder="554"
                      className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono-num text-sm text-white focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="text-xs font-medium text-slate-300">Chu kỳ đo (giây)</label>
                  <input
                    type="number"
                    min={10}
                    max={3600}
                    value={intervalSec}
                    onChange={(e) => setIntervalSec(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono-num text-sm text-white focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-300">Báo lỗi sau N lần fail</label>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={failThreshold}
                    onChange={(e) => setFailThreshold(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono-num text-sm text-white focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              {err && (
                <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                  {err}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAdd(false)}
                  className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                >
                  {submitting ? 'Đang lưu...' : 'Lưu & Kiểm tra ngay'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
