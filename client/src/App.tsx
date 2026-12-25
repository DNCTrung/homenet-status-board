import { useState } from 'react';
import { Activity, RefreshCw, Settings } from 'lucide-react';
import { useLiveStatus } from './hooks/useLiveStatus';
import { HeroStatusBanner } from './components/HeroStatusBanner';
import { BandwidthCard } from './components/BandwidthCard';
import { InternetHealthCard } from './components/InternetHealthCard';
import { SpeedtestCard } from './components/SpeedtestCard';
import { ServicesPanel } from './components/ServicesPanel';
import { LanDevicesPanel } from './components/LanDevicesPanel';
import { AlertLogPanel } from './components/AlertLogPanel';
import { SettingsModal } from './components/SettingsModal';
import { ServiceType, SpeedtestRun } from './types';

export default function App() {
  const {
    overview,
    internetHistory,
    internetRange,
    setInternetRange,
    bandwidthLive,
    bandwidthState,
    devices,
    speedtestRuns,
    services,
    alerts,
    sseConnected,
    loading,
    error,
    adminPin,
    setAdminPin,
    apiFetch,
    refreshAll,
    addSpeedtestRun,
  } = useLiveStatus();

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [kioskMode, setKioskMode] = useState(false);

  const handleRunSpeedtest = async () => {
    const run = await apiFetch<SpeedtestRun>('/api/metrics/speedtest/run', { method: 'POST' });
    addSpeedtestRun(run);
  };

  const handleScanNow = async () => {
    await apiFetch('/api/devices/scan', { method: 'POST' });
  };

  const handleUpdateDevice = async (
    mac: string,
    patch: {
      custom_name?: string | null;
      category?: string;
      is_trusted?: boolean;
      is_critical?: boolean;
    }
  ) => {
    await apiFetch(`/api/devices/${encodeURIComponent(mac)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  };

  const handleCreateService = async (payload: {
    name: string;
    type: ServiceType;
    target: string;
    port: number | null;
    interval_sec: number;
    fail_threshold: number;
  }) => {
    await apiFetch('/api/services', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  };

  const handleDeleteService = async (id: number) => {
    await apiFetch(`/api/services/${id}`, { method: 'DELETE' });
  };

  const devicesOnline = devices.filter((d) => d.is_online === 1).length;
  const devicesUnknown = devices.filter((d) => d.is_trusted === 0).length;

  return (
    <div className="min-h-screen text-slate-100">
      {!kioskMode && (
        <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-slate-950/80 backdrop-blur-md">
          <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3 sm:px-6">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-sky-500 shadow-lg shadow-emerald-500/20">
                <Activity className="h-5 w-5 text-slate-950 stroke-[2.5]" />
              </div>
              <div>
                <h1 className="text-sm font-bold tracking-tight text-white sm:text-base">
                  HomeNet Pulse
                </h1>
                <p className="text-[11px] text-slate-400">
                  Bảng theo dõi tình trạng mạng gia đình
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void refreshAll()}
                title="Làm mới dữ liệu"
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-2 text-xs font-medium text-slate-300 hover:border-slate-700 hover:text-white transition"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Làm mới</span>
              </button>
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-2 text-xs font-medium text-white hover:bg-slate-700/80 transition"
              >
                <Settings className="h-3.5 w-3.5" />
                <span>Cài đặt</span>
              </button>
            </div>
          </div>
        </header>
      )}

      <main className={`mx-auto max-w-7xl px-4 sm:px-6 ${kioskMode ? 'py-5' : 'py-6'} space-y-5`}>
        {loading && !overview && (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-10 text-center text-sm text-slate-400">
            Đang tải dữ liệu mạng gia đình...
          </div>
        )}

        {error && !overview && (
          <div className="rounded-2xl border border-rose-500/40 bg-rose-950/30 p-6 text-center text-sm text-rose-200">
            {error}
          </div>
        )}

        {overview && (
          <>
            <HeroStatusBanner
              latest={overview.internet.latest}
              uptime24h={overview.internet.uptime24h}
              gatewayIp={overview.gatewayIp}
              publicIp={overview.publicIp}
              devicesOnline={devicesOnline}
              devicesUnknown={devicesUnknown}
              sseConnected={sseConnected}
              kioskMode={kioskMode}
              onToggleKiosk={() => setKioskMode((k) => !k)}
            />

            <section className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <BandwidthCard state={bandwidthState} samples={bandwidthLive} />
              <InternetHealthCard
                samples={internetHistory}
                range={internetRange}
                onRangeChange={setInternetRange}
              />
            </section>

            <section className="grid grid-cols-1 gap-5 xl:grid-cols-3">
              <div className="xl:col-span-2 space-y-5">
                <ServicesPanel
                  services={services}
                  onCreate={handleCreateService}
                  onDelete={handleDeleteService}
                />
                <LanDevicesPanel
                  devices={devices}
                  onScanNow={handleScanNow}
                  onUpdateDevice={handleUpdateDevice}
                />
              </div>

              <div className="space-y-5">
                <SpeedtestCard runs={speedtestRuns} onRunSpeedtest={handleRunSpeedtest} />
                <AlertLogPanel alerts={alerts} />
              </div>
            </section>
          </>
        )}
      </main>

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        adminPinRequired={overview?.adminPinRequired ?? false}
        adminPin={adminPin}
        onSavePin={setAdminPin}
        apiFetch={apiFetch}
      />
    </div>
  );
}
