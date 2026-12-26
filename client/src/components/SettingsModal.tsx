import { useEffect, useState } from 'react';
import { Bell, Check, Lock, Router, Send, Sliders, X } from 'lucide-react';
import { AppSettings } from '../types';

interface Props {
  open: boolean;
  onClose: () => void;
  adminPinRequired: boolean;
  adminPin: string;
  onSavePin: (pin: string) => void;
  apiFetch: <T>(url: string, init?: RequestInit) => Promise<T>;
}

export function SettingsModal({
  open,
  onClose,
  adminPinRequired,
  adminPin,
  onSavePin,
  apiFetch,
}: Props) {
  const [tab, setTab] = useState<'channels' | 'rules' | 'snmp'>('channels');
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [pinInput, setPinInput] = useState(adminPin);
  const [unlocked, setUnlocked] = useState(!adminPinRequired || Boolean(adminPin));
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState<string | null>(null);
  const [testingRouter, setTestingRouter] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    setFeedback(null);
    setPinInput(adminPin);
    setUnlocked(!adminPinRequired || Boolean(adminPin));
    apiFetch<{ settings: AppSettings }>('/api/settings')
      .then((d) => setSettings(d.settings))
      .catch(() => setFeedback({ type: 'err', text: 'Không tải được cấu hình' }));
  }, [open, apiFetch, adminPin, adminPinRequired]);

  if (!open) return null;

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/api/auth/verify-pin', {
        method: 'POST',
        body: JSON.stringify({ pin: pinInput }),
      });
      onSavePin(pinInput);
      setUnlocked(true);
    } catch {
      setFeedback({ type: 'err', text: 'Mã PIN không đúng.' });
    }
  };

  const handleSave = async () => {
    if (!settings) return;
    setSaving(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{ ok: boolean; settings: AppSettings }>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify(settings),
      });
      setSettings(res.settings);
      setFeedback({ type: 'ok', text: 'Đã lưu cấu hình thành công!' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Lỗi lưu cấu hình',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleTestRouter = async () => {
    if (!settings?.routerApi) return;
    setTestingRouter(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{ ok: boolean; message: string }>('/api/settings/test-router', {
        method: 'POST',
        body: JSON.stringify(settings.routerApi),
      });
      setFeedback({ type: 'ok', text: res.message });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Kết nối modem thất bại',
      });
    } finally {
      setTestingRouter(false);
    }
  };

  const handleTest = async (channel: 'telegram' | 'discord' | 'email') => {
    setTesting(channel);
    setFeedback(null);
    try {
      await handleSave();
      await apiFetch('/api/settings/test-channel', {
        method: 'POST',
        body: JSON.stringify({ channel }),
      });
      setFeedback({ type: 'ok', text: `Đã gửi thử thông báo qua ${channel.toUpperCase()}!` });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gửi thử thất bại',
      });
    } finally {
      setTesting(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-2xl border border-slate-700/80 bg-slate-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <h3 className="text-base font-semibold text-white">Cài đặt HomeNet Pulse</h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {!unlocked ? (
          <form onSubmit={handleUnlock} className="p-6 space-y-4">
            <div className="flex items-center gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-200">
              <Lock className="h-5 w-5 shrink-0 text-amber-400" />
              <span>Trang cài đặt đang được bảo vệ bằng biến môi trường <code>ADMIN_PIN</code>.</span>
            </div>
            <div>
              <label className="text-xs font-medium text-slate-300">Nhập mã PIN quản trị</label>
              <input
                type="password"
                required
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>
            {feedback && (
              <div className="text-xs text-rose-300">{feedback.text}</div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-slate-700 px-4 py-2 text-xs text-slate-300"
              >
                Đóng
              </button>
              <button
                type="submit"
                className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
              >
                Mở khóa
              </button>
            </div>
          </form>
        ) : !settings ? (
          <div className="p-8 text-center text-xs text-slate-400">Đang tải cấu hình...</div>
        ) : (
          <>
            <div className="flex gap-1 border-b border-slate-800 px-5 pt-3">
              {[
                { id: 'channels', label: 'Kênh cảnh báo', icon: Bell },
                { id: 'rules', label: 'Ngưỡng & Quy tắc', icon: Sliders },
                { id: 'snmp', label: 'Băng thông Router (SNMP)', icon: Router },
              ].map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTab(t.id as typeof tab)}
                    className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-xs font-medium transition ${
                      tab === t.id
                        ? 'border-emerald-400 text-emerald-300'
                        : 'border-transparent text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {t.label}
                  </button>
                );
              })}
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {tab === 'channels' && (
                <>
                  {/* Telegram */}
                  <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <label className="flex items-center gap-2 text-sm font-medium text-white cursor-pointer">
                        <input
                          type="checkbox"
                          checked={settings.channels.telegram.enabled}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              channels: {
                                ...settings.channels,
                                telegram: { ...settings.channels.telegram, enabled: e.target.checked },
                              },
                            })
                          }
                          className="h-4 w-4 accent-emerald-500"
                        />
                        Telegram Bot
                      </label>
                      <button
                        type="button"
                        disabled={testing === 'telegram'}
                        onClick={() => void handleTest('telegram')}
                        className="inline-flex items-center gap-1 rounded-lg border border-sky-500/35 bg-sky-500/10 px-2.5 py-1 text-[11px] font-medium text-sky-300 hover:bg-sky-500/20"
                      >
                        <Send className="h-3 w-3" />
                        {testing === 'telegram' ? 'Đang gửi...' : 'Gửi thử'}
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <input
                        placeholder="Bot Token (từ @BotFather)"
                        value={settings.channels.telegram.botToken}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            channels: {
                              ...settings.channels,
                              telegram: { ...settings.channels.telegram, botToken: e.target.value },
                            },
                          })
                        }
                        className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 font-mono-num text-xs text-white focus:border-emerald-500 focus:outline-none"
                      />
                      <input
                        placeholder="Chat ID (ví dụ: 123456789)"
                        value={settings.channels.telegram.chatId}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            channels: {
                              ...settings.channels,
                              telegram: { ...settings.channels.telegram, chatId: e.target.value },
                            },
                          })
                        }
                        className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 font-mono-num text-xs text-white focus:border-emerald-500 focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* Discord */}
                  <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <label className="flex items-center gap-2 text-sm font-medium text-white cursor-pointer">
                        <input
                          type="checkbox"
                          checked={settings.channels.discord.enabled}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              channels: {
                                ...settings.channels,
                                discord: { ...settings.channels.discord, enabled: e.target.checked },
                              },
                            })
                          }
                          className="h-4 w-4 accent-emerald-500"
                        />
                        Discord Webhook
                      </label>
                      <button
                        type="button"
                        disabled={testing === 'discord'}
                        onClick={() => void handleTest('discord')}
                        className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/35 bg-indigo-500/10 px-2.5 py-1 text-[11px] font-medium text-indigo-300 hover:bg-indigo-500/20"
                      >
                        <Send className="h-3 w-3" />
                        {testing === 'discord' ? 'Đang gửi...' : 'Gửi thử'}
                      </button>
                    </div>
                    <input
                      placeholder="https://discord.com/api/webhooks/..."
                      value={settings.channels.discord.webhookUrl}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          channels: {
                            ...settings.channels,
                            discord: { ...settings.channels.discord, webhookUrl: e.target.value },
                          },
                        })
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 font-mono-num text-xs text-white focus:border-emerald-500 focus:outline-none"
                    />
                  </div>

                  {/* Email SMTP */}
                  <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <label className="flex items-center gap-2 text-sm font-medium text-white cursor-pointer">
                        <input
                          type="checkbox"
                          checked={settings.channels.email.enabled}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              channels: {
                                ...settings.channels,
                                email: { ...settings.channels.email, enabled: e.target.checked },
                              },
                            })
                          }
                          className="h-4 w-4 accent-emerald-500"
                        />
                        Email (SMTP)
                      </label>
                      <button
                        type="button"
                        disabled={testing === 'email'}
                        onClick={() => void handleTest('email')}
                        className="inline-flex items-center gap-1 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-300 hover:bg-amber-500/20"
                      >
                        <Send className="h-3 w-3" />
                        {testing === 'email' ? 'Đang gửi...' : 'Gửi thử'}
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <input
                        placeholder="SMTP Host (smtp.gmail.com)"
                        value={settings.channels.email.host}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            channels: {
                              ...settings.channels,
                              email: { ...settings.channels.email, host: e.target.value },
                            },
                          })
                        }
                        className="sm:col-span-2 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
                      />
                      <input
                        type="number"
                        placeholder="Port (465)"
                        value={settings.channels.email.port}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            channels: {
                              ...settings.channels,
                              email: {
                                ...settings.channels.email,
                                port: Number.parseInt(e.target.value, 10) || 465,
                              },
                            },
                          })
                        }
                        className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 font-mono-num text-xs text-white focus:border-emerald-500 focus:outline-none"
                      />
                      <input
                        placeholder="Tài khoản SMTP / Gmail"
                        value={settings.channels.email.user}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            channels: {
                              ...settings.channels,
                              email: { ...settings.channels.email, user: e.target.value },
                            },
                          })
                        }
                        className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
                      />
                      <input
                        type="password"
                        placeholder="App Password"
                        value={settings.channels.email.pass}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            channels: {
                              ...settings.channels,
                              email: { ...settings.channels.email, pass: e.target.value },
                            },
                          })
                        }
                        className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
                      />
                      <input
                        placeholder="Email nhận cảnh báo"
                        value={settings.channels.email.to}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            channels: {
                              ...settings.channels,
                              email: { ...settings.channels.email, to: e.target.value },
                            },
                          })
                        }
                        className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
                      />
                    </div>
                  </div>
                </>
              )}

              {tab === 'rules' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <NumberField
                      label="Cooldown (phút)"
                      value={settings.alerts.cooldownMin}
                      min={1}
                      onChange={(v) => setSettings({ ...settings, alerts: { ...settings.alerts, cooldownMin: v } })}
                    />
                    <NumberField
                      label="Ngưỡng Ping (ms)"
                      value={settings.alerts.latencyThresholdMs}
                      min={20}
                      onChange={(v) =>
                        setSettings({ ...settings, alerts: { ...settings.alerts, latencyThresholdMs: v } })
                      }
                    />
                    <NumberField
                      label="Ngưỡng Loss (%)"
                      value={settings.alerts.packetLossThresholdPct}
                      min={1}
                      onChange={(v) =>
                        setSettings({ ...settings, alerts: { ...settings.alerts, packetLossThresholdPct: v } })
                      }
                    />
                    <NumberField
                      label="Speedtest (phút)"
                      value={settings.speedtest.intervalMin}
                      min={0}
                      onChange={(v) => setSettings({ ...settings, speedtest: { intervalMin: v } })}
                    />
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Mẹo: Đặt <strong>Speedtest (phút) = 0</strong> nếu muốn tắt tự động đo tốc độ và chỉ đo khi bấm nút thủ công.
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {(
                      [
                        ['onWanDown', 'Mất Internet / Lỗi Router & báo cáo phục hồi'],
                        ['onDegraded', 'Mạng chập chờn (Ping cao / Packet loss)'],
                        ['onServiceDown', 'Dịch vụ nội bộ ngừng phản hồi (Camera/NAS)'],
                        ['onCriticalDevice', 'Thiết bị LAN quan trọng offline'],
                        ['onUnknownDevice', 'Phát hiện thiết bị lạ (MAC mới)'],
                        ['onLowSpeed', 'Tốc độ Download dưới ngưỡng tối thiểu'],
                      ] as const
                    ).map(([key, label]) => (
                      <label
                        key={key}
                        className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5 cursor-pointer"
                      >
                        <span className="text-xs text-slate-200">{label}</span>
                        <input
                          type="checkbox"
                          checked={settings.alerts[key]}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              alerts: { ...settings.alerts, [key]: e.target.checked },
                            })
                          }
                          className="h-4 w-4 accent-emerald-500"
                        />
                      </label>
                    ))}
                  </div>
                </div>
              )}

              {tab === 'snmp' && (
                <div className="space-y-4">
                  <div className="rounded-xl border border-emerald-500/25 bg-emerald-950/20 p-3.5 text-xs text-emerald-200 leading-relaxed">
                    Khuyên dùng cho modem nhà mạng <strong>Viettel VHT ONT</strong> (tắt UPnP/SNMP): bật mục đọc <strong>cổng quang PON</strong> bên dưới để đo <strong>chính xác 100% tổng băng thông cả nhà qua NAT</strong>. Mật khẩu chỉ lưu cục bộ trong SQLite trên máy chủ của bạn.
                  </div>

                  <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-2.5">
                    <label className="text-xs font-medium text-slate-200">
                      Chế độ chọn nguồn đo băng thông
                    </label>
                    <select
                      value={settings.bandwidth?.mode ?? 'auto'}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          bandwidth: {
                            mode: e.target.value as 'auto' | 'router_api' | 'nic' | 'upnp_any',
                          },
                        })
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
                    >
                      <option value="auto">
                        Tự động (Khuyên dùng): Modem Viettel PON → SNMP → UPnP Gateway → NIC
                      </option>
                      <option value="router_api">
                        Chỉ đo từ Modem Viettel VHT ONT (Cổng quang PON)
                      </option>
                      <option value="nic">
                        Chỉ đo card mạng máy chủ (NIC Linux / CasaOS)
                      </option>
                      <option value="upnp_any">
                        Cho phép UPnP bất kỳ trong LAN (kể cả thiết bị khác IP Gateway)
                      </option>
                    </select>
                  </div>

                  {/* Viettel VHT ONT (PON Optical Port) */}
                  <div className="rounded-xl border border-emerald-500/30 bg-slate-950/70 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="flex items-center gap-2 text-sm font-medium text-white cursor-pointer">
                        <input
                          type="checkbox"
                          checked={settings.routerApi?.enabled ?? false}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              routerApi: {
                                type: 'viettel_vht',
                                host: settings.routerApi?.host ?? '192.168.1.1',
                                port: settings.routerApi?.port ?? 443,
                                useHttps: settings.routerApi?.useHttps ?? true,
                                username: settings.routerApi?.username ?? 'admin',
                                password: settings.routerApi?.password ?? '',
                                enabled: e.target.checked,
                              },
                            })
                          }
                          className="h-4 w-4 accent-emerald-500"
                        />
                        Modem Viettel VHT ONT (Cổng quang PON)
                      </label>
                      <button
                        type="button"
                        disabled={testingRouter}
                        onClick={() => void handleTestRouter()}
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50"
                      >
                        <Check className="h-3 w-3" />
                        {testingRouter ? 'Đang kiểm tra...' : 'Kiểm tra kết nối'}
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <div>
                        <label className="text-[11px] text-slate-300">IP Modem chính</label>
                        <input
                          placeholder="192.168.1.1"
                          value={settings.routerApi?.host ?? '192.168.1.1'}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              routerApi: {
                                enabled: settings.routerApi?.enabled ?? false,
                                type: 'viettel_vht',
                                host: e.target.value,
                                port: settings.routerApi?.port ?? 443,
                                useHttps: settings.routerApi?.useHttps ?? true,
                                username: settings.routerApi?.username ?? 'admin',
                                password: settings.routerApi?.password ?? '',
                              },
                            })
                          }
                          className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 font-mono-num text-xs text-white focus:border-emerald-500 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] text-slate-300">Cổng (Port)</label>
                        <input
                          type="number"
                          min={1}
                          max={65535}
                          value={settings.routerApi?.port ?? 443}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              routerApi: {
                                enabled: settings.routerApi?.enabled ?? false,
                                type: 'viettel_vht',
                                host: settings.routerApi?.host ?? '192.168.1.1',
                                port: Number.parseInt(e.target.value, 10) || 443,
                                useHttps: settings.routerApi?.useHttps ?? true,
                                username: settings.routerApi?.username ?? 'admin',
                                password: settings.routerApi?.password ?? '',
                              },
                            })
                          }
                          className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 font-mono-num text-xs text-white focus:border-emerald-500 focus:outline-none"
                        />
                      </div>
                      <label className="flex items-end pb-2 gap-2 text-xs text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={settings.routerApi?.useHttps ?? true}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              routerApi: {
                                enabled: settings.routerApi?.enabled ?? false,
                                type: 'viettel_vht',
                                host: settings.routerApi?.host ?? '192.168.1.1',
                                port: e.target.checked ? 443 : 80,
                                useHttps: e.target.checked,
                                username: settings.routerApi?.username ?? 'admin',
                                password: settings.routerApi?.password ?? '',
                              },
                            })
                          }
                          className="h-4 w-4 accent-emerald-500"
                        />
                        Dùng HTTPS (tự bỏ qua SSL tự ký)
                      </label>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="text-[11px] text-slate-300">Tài khoản modem</label>
                        <input
                          placeholder="admin"
                          value={settings.routerApi?.username ?? 'admin'}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              routerApi: {
                                enabled: settings.routerApi?.enabled ?? false,
                                type: 'viettel_vht',
                                host: settings.routerApi?.host ?? '192.168.1.1',
                                port: settings.routerApi?.port ?? 443,
                                useHttps: settings.routerApi?.useHttps ?? true,
                                username: e.target.value,
                                password: settings.routerApi?.password ?? '',
                              },
                            })
                          }
                          className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] text-slate-300">Mật khẩu modem</label>
                        <input
                          type="password"
                          placeholder="Nhập mật khẩu đăng nhập modem"
                          value={settings.routerApi?.password ?? ''}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              routerApi: {
                                enabled: settings.routerApi?.enabled ?? false,
                                type: 'viettel_vht',
                                host: settings.routerApi?.host ?? '192.168.1.1',
                                port: settings.routerApi?.port ?? 443,
                                useHttps: settings.routerApi?.useHttps ?? true,
                                username: settings.routerApi?.username ?? 'admin',
                                password: e.target.value,
                              },
                            })
                          }
                          className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
                        />
                      </div>
                    </div>
                  </div>

                  <label className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-3 cursor-pointer">
                    <div>
                      <div className="text-sm font-medium text-white">Bật SNMP v2c đọc băng thông Router</div>
                      <div className="text-xs text-slate-400">Ưu tiên SNMP hơn UPnP khi đã bật</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.snmp.enabled}
                      onChange={(e) =>
                        setSettings({ ...settings, snmp: { ...settings.snmp, enabled: e.target.checked } })
                      }
                      className="h-4 w-4 accent-sky-500"
                    />
                  </label>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="text-xs text-slate-300">IP Router / Modem</label>
                      <input
                        placeholder="192.168.1.1"
                        value={settings.snmp.host}
                        onChange={(e) =>
                          setSettings({ ...settings, snmp: { ...settings.snmp, host: e.target.value } })
                        }
                        className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono-num text-xs text-white focus:border-sky-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="text-xs text-slate-300">Community String</label>
                      <input
                        placeholder="public"
                        value={settings.snmp.community}
                        onChange={(e) =>
                          setSettings({ ...settings, snmp: { ...settings.snmp, community: e.target.value } })
                        }
                        className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono-num text-xs text-white focus:border-sky-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="text-xs text-slate-300">Interface Index (để trống = tự dò)</label>
                      <input
                        type="number"
                        min={1}
                        placeholder="Tự động"
                        value={settings.snmp.interfaceIndex ?? ''}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            snmp: {
                              ...settings.snmp,
                              interfaceIndex: e.target.value ? Number.parseInt(e.target.value, 10) : null,
                            },
                          })
                        }
                        className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono-num text-xs text-white focus:border-sky-500 focus:outline-none"
                      />
                    </div>
                  </div>
                </div>
              )}

              {feedback && (
                <div
                  className={`flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
                    feedback.type === 'ok'
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                      : 'border-rose-500/35 bg-rose-500/10 text-rose-300'
                  }`}
                >
                  {feedback.type === 'ok' && <Check className="h-4 w-4 shrink-0" />}
                  <span>{feedback.text}</span>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-slate-800 px-5 py-3.5">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
              >
                Đóng
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave()}
                className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                {saving ? 'Đang lưu...' : 'Lưu cài đặt'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function NumberField({
  label,
  value,
  min,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  onChange: (val: number) => void;
}) {
  return (
    <div>
      <label className="text-[11px] font-medium text-slate-300">{label}</label>
      <input
        type="number"
        min={min}
        value={value}
        onChange={(e) => onChange(Number.parseInt(e.target.value, 10) || min)}
        className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 font-mono-num text-xs text-white focus:border-emerald-500 focus:outline-none"
      />
    </div>
  );
}
