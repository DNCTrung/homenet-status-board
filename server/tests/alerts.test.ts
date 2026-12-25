import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppDatabase } from '../src/db/index.js';
import { saveSettings } from '../src/config.js';
import { AlertManager } from '../src/alerts/alertManager.js';
import { AlertEvent, DEFAULT_SETTINGS, InternetSample } from '../src/types.js';

describe('AlertManager hysteresis & outage recovery queue', () => {
  let db: AppDatabase;
  let emitted: AlertEvent[];
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    db = new AppDatabase(':memory:');
    emitted = [];
    saveSettings(db, {
      ...DEFAULT_SETTINGS,
      channels: {
        ...DEFAULT_SETTINGS.channels,
        telegram: { enabled: true, botToken: '123:TESTTOKEN', chatId: '99999' },
      },
    });
    fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    db.close();
  });

  const makeSample = (ts: number, status: InternetSample['status']): InternetSample => ({
    ts,
    gateway_ip: '192.168.1.1',
    gateway_ms: status === 'gateway_down' ? null : 2,
    wan_ms: status === 'online' ? 18 : status === 'degraded' ? 180 : null,
    jitter_ms: 1,
    packet_loss: status === 'wan_down' || status === 'gateway_down' ? 100 : 0,
    dns_ms: status === 'online' ? 12 : null,
    status,
  });

  it('requires 2 consecutive failures before firing outage and sends duration summary on recovery', async () => {
    const manager = new AlertManager(db, (ev) => emitted.push(ev));

    // Single transient failure -> should NOT alert yet
    await manager.handleInternetSample(makeSample(1000, 'wan_down'));
    expect(emitted).toHaveLength(0);

    // Second consecutive failure -> opens outage & emits critical alert
    await manager.handleInternetSample(makeSample(11_000, 'wan_down'));
    expect(emitted).toHaveLength(1);
    expect(emitted[0].severity).toBe('critical');
    expect(emitted[0].category).toBe('wan_down');

    const openOutage = db.get<{ ended_at: number | null }>(
      'SELECT ended_at FROM outage_queue LIMIT 1'
    );
    expect(openOutage?.ended_at).toBeNull();

    // Recovery 135 seconds later -> closes outage & emits summary report
    await manager.handleInternetSample(makeSample(146_000, 'online'));
    expect(emitted).toHaveLength(2);
    expect(emitted[1].severity).toBe('recovery');
    expect(emitted[1].message).toContain('2 phút 15 giây');
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const closedOutage = db.get<{ ended_at: number | null; sent: number }>(
      'SELECT ended_at, sent FROM outage_queue LIMIT 1'
    );
    expect(closedOutage?.ended_at).toBe(146_000);
    expect(closedOutage?.sent).toBe(1);
  });

  it('alerts on new unknown device and respects toggle', async () => {
    const manager = new AlertManager(db, (ev) => emitted.push(ev));
    await manager.handleNewUnknownDevice({
      mac: 'AA:BB:CC:DD:EE:FF',
      ip: '192.168.1.88',
      hostname: 'mystery-box',
      vendor: null,
      custom_name: null,
      category: 'unknown',
      is_trusted: 0,
      is_critical: 0,
      is_online: 1,
      first_seen: Date.now(),
      last_seen: Date.now(),
    });
    expect(emitted).toHaveLength(1);
    expect(emitted[0].category).toBe('new_device');
    expect(emitted[0].delivered).toBe(1);
  });
});
