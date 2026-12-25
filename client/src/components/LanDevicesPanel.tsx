import { useMemo, useState } from 'react';
import {
  Bell,
  Camera,
  CheckCircle2,
  Cpu,
  HardDrive,
  Laptop,
  Monitor,
  Printer,
  RefreshCw,
  Router,
  Search,
  ShieldAlert,
  Smartphone,
  Tv,
  Wifi,
  X,
} from 'lucide-react';
import { LanDevice } from '../types';
import { formatRelativeTime } from '../hooks/useLiveStatus';

interface Props {
  devices: LanDevice[];
  onScanNow: () => Promise<void>;
  onUpdateDevice: (
    mac: string,
    patch: {
      custom_name?: string | null;
      category?: string;
      is_trusted?: boolean;
      is_critical?: boolean;
    }
  ) => Promise<void>;
}

const CATEGORY_OPTIONS = [
  { value: 'unknown', label: 'Chưa phân loại' },
  { value: 'router', label: 'Router / Mesh' },
  { value: 'phone', label: 'Điện thoại' },
  { value: 'laptop', label: 'Laptop' },
  { value: 'pc', label: 'Máy tính bàn (PC)' },
  { value: 'camera', label: 'Camera IP' },
  { value: 'nas', label: 'NAS / Lưu trữ' },
  { value: 'iot', label: 'Thiết bị IoT / Smart Home' },
  { value: 'tv', label: 'Smart TV' },
  { value: 'printer', label: 'Máy in' },
  { value: 'server', label: 'Server / Raspberry Pi' },
];

function CategoryIcon({ category }: { category: string }) {
  const cls = 'h-4 w-4 text-slate-300';
  switch (category) {
    case 'router':
      return <Router className={cls} />;
    case 'phone':
      return <Smartphone className={cls} />;
    case 'laptop':
      return <Laptop className={cls} />;
    case 'pc':
      return <Monitor className={cls} />;
    case 'camera':
      return <Camera className={cls} />;
    case 'nas':
    case 'server':
      return <HardDrive className={cls} />;
    case 'iot':
      return <Cpu className={cls} />;
    case 'tv':
      return <Tv className={cls} />;
    case 'printer':
      return <Printer className={cls} />;
    default:
      return <Wifi className={cls} />;
  }
}

export function LanDevicesPanel({ devices, onScanNow, onUpdateDevice }: Props) {
  const [tab, setTab] = useState<'all' | 'online' | 'unknown' | 'critical'>('all');
  const [query, setQuery] = useState('');
  const [scanning, setScanning] = useState(false);
  const [editing, setEditing] = useState<LanDevice | null>(null);
  const [editName, setEditName] = useState('');
  const [editCategory, setEditCategory] = useState('unknown');
  const [editTrusted, setEditTrusted] = useState(true);
  const [editCritical, setEditCritical] = useState(false);
  const [saving, setSaving] = useState(false);

  const counts = useMemo(
    () => ({
      all: devices.length,
      online: devices.filter((d) => d.is_online === 1).length,
      unknown: devices.filter((d) => d.is_trusted === 0).length,
      critical: devices.filter((d) => d.is_critical === 1).length,
    }),
    [devices]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return devices
      .filter((d) => {
        if (tab === 'online' && d.is_online !== 1) return false;
        if (tab === 'unknown' && d.is_trusted !== 0) return false;
        if (tab === 'critical' && d.is_critical !== 1) return false;
        if (!q) return true;
        return (
          d.ip.toLowerCase().includes(q) ||
          d.mac.toLowerCase().includes(q) ||
          (d.custom_name ?? '').toLowerCase().includes(q) ||
          (d.hostname ?? '').toLowerCase().includes(q) ||
          (d.vendor ?? '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        // Unknown devices float to the very top
        if (a.is_trusted !== b.is_trusted) return a.is_trusted - b.is_trusted;
        if (a.is_online !== b.is_online) return b.is_online - a.is_online;
        return b.last_seen - a.last_seen;
      });
  }, [devices, tab, query]);

  const handleScan = async () => {
    setScanning(true);
    try {
      await onScanNow();
    } finally {
      setScanning(false);
    }
  };

  const openEdit = (d: LanDevice) => {
    setEditing(d);
    setEditName(d.custom_name ?? '');
    setEditCategory(d.category);
    setEditTrusted(d.is_trusted === 1);
    setEditCritical(d.is_critical === 1);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    try {
      await onUpdateDevice(editing.mac, {
        custom_name: editName.trim() || null,
        category: editCategory,
        is_trusted: editTrusted,
        is_critical: editCritical,
      });
      setEditing(null);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-2xl border border-slate-800/80 bg-slate-900/55 p-5 backdrop-blur-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <Wifi className="h-4 w-4 text-sky-400" />
            Thiết bị trong mạng LAN
            {counts.unknown > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-300">
                <ShieldAlert className="h-3 w-3" />
                {counts.unknown} thiết bị lạ
              </span>
            )}
          </h3>
          <p className="mt-0.5 text-xs text-slate-400">
            Quét ARP theo địa chỉ MAC — phát hiện máy mới và theo dõi thiết bị quan trọng
          </p>
        </div>

        <button
          type="button"
          onClick={handleScan}
          disabled={scanning}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-600 hover:text-white disabled:opacity-50 transition"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${scanning ? 'animate-spin' : ''}`} />
          {scanning ? 'Đang quét...' : 'Quét ngay'}
        </button>
      </div>

      <div className="mt-4 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="inline-flex flex-wrap gap-1 rounded-xl border border-slate-800 bg-slate-950/70 p-1">
          {(
            [
              ['all', `Tất cả (${counts.all})`],
              ['online', `Online (${counts.online})`],
              ['unknown', `Thiết bị lạ (${counts.unknown})`],
              ['critical', `Quan trọng (${counts.critical})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                tab === id
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-56">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tìm IP, MAC, tên, hãng..."
            className="w-full rounded-xl border border-slate-800 bg-slate-950/70 py-1.5 pl-8 pr-3 text-xs text-slate-200 placeholder:text-slate-500 focus:border-sky-500/60 focus:outline-none"
          />
        </div>
      </div>

      <div className="mt-3 max-h-[380px] overflow-y-auto divide-y divide-slate-800/70 rounded-xl border border-slate-800/75 bg-slate-950/45">
        {filtered.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-400">
            Không có thiết bị nào khớp bộ lọc hiện tại.
          </div>
        ) : (
          filtered.map((d) => {
            const name = d.custom_name || d.hostname || d.vendor || 'Thiết bị chưa đặt tên';
            const isUnknown = d.is_trusted === 0;
            return (
              <div
                key={d.mac}
                className={`flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 transition hover:bg-slate-900/70 ${
                  isUnknown ? 'bg-amber-950/20' : ''
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-800 bg-slate-900/90">
                    <CategoryIcon category={d.category} />
                    <span
                      className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-slate-950 ${
                        d.is_online === 1 ? 'bg-emerald-400' : 'bg-slate-600'
                      }`}
                    />
                  </div>

                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-sm font-medium text-slate-100">{name}</span>
                      {isUnknown && (
                        <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                          Mới / Lạ
                        </span>
                      )}
                      {d.is_critical === 1 && (
                        <span
                          title="Cảnh báo khi thiết bị này offline"
                          className="inline-flex items-center gap-0.5 rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300"
                        >
                          <Bell className="h-2.5 w-2.5" /> Quan trọng
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2.5 font-mono-num text-[11px] text-slate-400">
                      <span className="text-slate-300">{d.ip}</span>
                      <span>{d.mac}</span>
                      {d.vendor && <span className="font-sans text-slate-500">{d.vendor}</span>}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 ml-auto">
                  <span className="text-[11px] text-slate-500 hidden sm:inline">
                    {d.is_online === 1 ? 'Online' : formatRelativeTime(d.last_seen)}
                  </span>
                  {isUnknown && (
                    <button
                      type="button"
                      onClick={() => void onUpdateDevice(d.mac, { is_trusted: true })}
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2 py-1 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/20 transition"
                    >
                      <CheckCircle2 className="h-3 w-3" /> Tin cậy
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openEdit(d)}
                    className="rounded-lg border border-slate-700/80 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:border-slate-600 hover:text-white transition"
                  >
                    Sửa
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-slate-700/80 bg-slate-900 p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <h4 className="text-base font-semibold text-white">Cấu hình thiết bị LAN</h4>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-2 font-mono-num text-xs text-slate-400">
              {editing.ip} • {editing.mac} {editing.vendor ? `• ${editing.vendor}` : ''}
            </div>

            <form onSubmit={handleSaveEdit} className="mt-4 space-y-3.5">
              <div>
                <label className="text-xs font-medium text-slate-300">Tên gợi nhớ</label>
                <input
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  placeholder="Ví dụ: iPhone của Nam, TV phòng khách..."
                  className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="text-xs font-medium text-slate-300">Loại thiết bị</label>
                <select
                  value={editCategory}
                  onChange={(e) => setEditCategory(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                >
                  {CATEGORY_OPTIONS.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>

              <label className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5 cursor-pointer">
                <div>
                  <div className="text-xs font-medium text-slate-200">Thiết bị tin cậy</div>
                  <div className="text-[11px] text-slate-500">Không đánh dấu là thiết bị lạ</div>
                </div>
                <input
                  type="checkbox"
                  checked={editTrusted}
                  onChange={(e) => setEditTrusted(e.target.checked)}
                  className="h-4 w-4 accent-emerald-500"
                />
              </label>

              <label className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5 cursor-pointer">
                <div>
                  <div className="text-xs font-medium text-slate-200">Thiết bị quan trọng</div>
                  <div className="text-[11px] text-slate-500">Gửi cảnh báo khi thiết bị này offline</div>
                </div>
                <input
                  type="checkbox"
                  checked={editCritical}
                  onChange={(e) => setEditCritical(e.target.checked)}
                  className="h-4 w-4 accent-sky-500"
                />
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditing(null)}
                  className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
                >
                  {saving ? 'Đang lưu...' : 'Lưu thay đổi'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
