import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertEvent,
  BandwidthSample,
  BandwidthState,
  InternetSample,
  LanDevice,
  OverviewData,
  PublicIpInfo,
  ServiceWithStats,
  SpeedtestRun,
} from '../types';

const PIN_STORAGE_KEY = 'homenet_admin_pin';

export function formatTimeShort(ts: number): string {
  return new Date(ts).toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatRelativeTime(ts: number): string {
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diffSec < 10) return 'Vừa xong';
  if (diffSec < 60) return `${diffSec} giây trước`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} phút trước`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} giờ trước`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay} ngày trước`;
}

export function useLiveStatus() {
  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [internetHistory, setInternetHistory] = useState<InternetSample[]>([]);
  const [bandwidthLive, setBandwidthLive] = useState<BandwidthSample[]>([]);
  const [bandwidthState, setBandwidthState] = useState<BandwidthState | null>(null);
  const [devices, setDevices] = useState<LanDevice[]>([]);
  const [speedtestRuns, setSpeedtestRuns] = useState<SpeedtestRun[]>([]);
  const [services, setServices] = useState<ServiceWithStats[]>([]);
  const [alerts, setAlerts] = useState<AlertEvent[]>([]);
  const [internetRange, setInternetRange] = useState<'15m' | '1h' | '6h' | '24h'>('1h');
  const [sseConnected, setSseConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [adminPin, setAdminPinState] = useState<string>(() => sessionStorage.getItem(PIN_STORAGE_KEY) || '');

  const rangeRef = useRef(internetRange);
  rangeRef.current = internetRange;

  const setAdminPin = useCallback((pin: string) => {
    setAdminPinState(pin);
    if (pin) sessionStorage.setItem(PIN_STORAGE_KEY, pin);
    else sessionStorage.removeItem(PIN_STORAGE_KEY);
  }, []);

  const apiFetch = useCallback(
    async <T,>(url: string, init: RequestInit = {}): Promise<T> => {
      const headers = new Headers(init.headers);
      if (init.body && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      if (adminPin) {
        headers.set('x-admin-pin', adminPin);
      }
      const res = await fetch(url, { ...init, headers });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const message = (data as { error?: string }).error || `Lỗi HTTP ${res.status}`;
        const err = new Error(message) as Error & { status?: number };
        err.status = res.status;
        throw err;
      }
      return data as T;
    },
    [adminPin]
  );

  const loadInternetHistory = useCallback(async (range: '15m' | '1h' | '6h' | '24h') => {
    try {
      const data = await apiFetch<{ samples: InternetSample[] }>(`/api/metrics/internet?range=${range}`);
      setInternetHistory(data.samples);
    } catch {
      // keep existing
    }
  }, [apiFetch]);

  const refreshAll = useCallback(async () => {
    try {
      const [ov, devData, stData, bwData, intData] = await Promise.all([
        apiFetch<OverviewData>('/api/overview'),
        apiFetch<{ devices: LanDevice[] }>('/api/devices'),
        apiFetch<{ isRunning: boolean; runs: SpeedtestRun[] }>('/api/metrics/speedtest?limit=15'),
        apiFetch<{ state: BandwidthState; samples: BandwidthSample[] }>('/api/metrics/bandwidth?range=15m'),
        apiFetch<{ samples: InternetSample[] }>(`/api/metrics/internet?range=${rangeRef.current}`),
      ]);
      setOverview(ov);
      setBandwidthState(ov.bandwidth);
      setBandwidthLive(bwData.samples.slice(-60));
      setInternetHistory(intData.samples);
      setDevices(devData.devices);
      setSpeedtestRuns(stData.runs);
      setServices(ov.services);
      setAlerts(ov.recentAlerts);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không kết nối được tới server HomeNet Pulse');
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    void loadInternetHistory(internetRange);
  }, [internetRange, loadInternetHistory]);

  const addSpeedtestRun = useCallback((run: SpeedtestRun) => {
    setSpeedtestRuns((prev) => {
      const next = run.id !== undefined ? prev.filter((item) => item.id !== run.id) : prev;
      return [run, ...next].slice(0, 15);
    });
    if (run.status === 'ok') {
      setOverview((prev) =>
        prev ? { ...prev, speedtest: { latest: run, isRunning: false } } : prev
      );
    }
  }, []);

  // SSE realtime stream
  useEffect(() => {
    const es = new EventSource('/api/events');

    es.onopen = () => setSseConnected(true);
    es.onerror = () => setSseConnected(false);

    es.addEventListener('connected', () => setSseConnected(true));

    es.addEventListener('internet', (ev) => {
      try {
        const { sample, publicIp } = JSON.parse((ev as MessageEvent).data) as {
          sample: InternetSample;
          publicIp: PublicIpInfo;
        };
        setOverview((prev) =>
          prev
            ? {
                ...prev,
                gatewayIp: sample.gateway_ip ?? prev.gatewayIp,
                publicIp,
                internet: {
                  ...prev.internet,
                  latest: sample,
                },
              }
            : prev
        );
        setInternetHistory((prev) => [...prev.slice(-360), sample]);
      } catch {
        // ignore parse error
      }
    });

    es.addEventListener('bandwidth', (ev) => {
      try {
        const state = JSON.parse((ev as MessageEvent).data) as BandwidthState;
        setBandwidthState(state);
        if (state.current && state.source !== 'unavailable') {
          setBandwidthLive((prev) => [...prev.slice(-59), state.current!]);
        }
      } catch {
        // ignore
      }
    });

    es.addEventListener('speedtest', (ev) => {
      try {
        const run = JSON.parse((ev as MessageEvent).data) as SpeedtestRun;
        addSpeedtestRun(run);
      } catch {
        // ignore
      }
    });

    es.addEventListener('devices', (ev) => {
      try {
        const list = JSON.parse((ev as MessageEvent).data) as LanDevice[];
        setDevices(list);
        setOverview((prev) =>
          prev
            ? {
                ...prev,
                devices: {
                  total: list.length,
                  online: list.filter((d) => d.is_online === 1).length,
                  unknown: list.filter((d) => d.is_trusted === 0).length,
                  criticalOffline: list.filter((d) => d.is_critical === 1 && d.is_online === 0).length,
                },
              }
            : prev
        );
      } catch {
        // ignore
      }
    });

    es.addEventListener('services', (ev) => {
      try {
        const list = JSON.parse((ev as MessageEvent).data) as ServiceWithStats[];
        setServices(list);
      } catch {
        // ignore
      }
    });

    es.addEventListener('alert', (ev) => {
      try {
        const alert = JSON.parse((ev as MessageEvent).data) as AlertEvent;
        setAlerts((prev) => [alert, ...prev].slice(0, 50));
      } catch {
        // ignore
      }
    });

    return () => {
      es.close();
      setSseConnected(false);
    };
  }, [addSpeedtestRun]);

  return {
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
  };
}
