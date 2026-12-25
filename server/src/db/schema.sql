-- HomeNet Pulse SQLite Schema (WAL Mode)

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS internet_samples (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  gateway_ip TEXT,
  gateway_ms REAL,
  wan_ms REAL,
  jitter_ms REAL,
  packet_loss REAL NOT NULL,
  dns_ms REAL,
  status TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_internet_samples_ts ON internet_samples(ts);

CREATE TABLE IF NOT EXISTS bandwidth_samples (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  rx_mbps REAL NOT NULL,
  tx_mbps REAL NOT NULL,
  source TEXT NOT NULL,
  link_down_mbps REAL,
  link_up_mbps REAL
);
CREATE INDEX IF NOT EXISTS idx_bandwidth_samples_ts ON bandwidth_samples(ts);

CREATE TABLE IF NOT EXISTS speedtest_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  download_mbps REAL NOT NULL,
  upload_mbps REAL NOT NULL,
  ping_ms REAL NOT NULL,
  jitter_ms REAL NOT NULL,
  server_name TEXT,
  status TEXT NOT NULL,
  error TEXT
);
CREATE INDEX IF NOT EXISTS idx_speedtest_runs_ts ON speedtest_runs(ts);

CREATE TABLE IF NOT EXISTS lan_devices (
  mac TEXT PRIMARY KEY,
  ip TEXT NOT NULL,
  hostname TEXT,
  vendor TEXT,
  custom_name TEXT,
  category TEXT NOT NULL DEFAULT 'unknown',
  is_trusted INTEGER NOT NULL DEFAULT 0,
  is_critical INTEGER NOT NULL DEFAULT 0,
  is_online INTEGER NOT NULL DEFAULT 1,
  first_seen INTEGER NOT NULL,
  last_seen INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS services (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  target TEXT NOT NULL,
  port INTEGER,
  interval_sec INTEGER NOT NULL DEFAULT 30,
  timeout_ms INTEGER NOT NULL DEFAULT 3000,
  fail_threshold INTEGER NOT NULL DEFAULT 2,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS service_checks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  service_id INTEGER NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  ts INTEGER NOT NULL,
  ok INTEGER NOT NULL,
  latency_ms REAL,
  status_code INTEGER,
  error TEXT
);
CREATE INDEX IF NOT EXISTS idx_service_checks_service_ts ON service_checks(service_id, ts);

CREATE TABLE IF NOT EXISTS alert_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  severity TEXT NOT NULL,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  delivered INTEGER NOT NULL DEFAULT 0,
  channels_sent TEXT
);
CREATE INDEX IF NOT EXISTS idx_alert_events_ts ON alert_events(ts);

CREATE TABLE IF NOT EXISTS outage_queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  category TEXT NOT NULL,
  details TEXT,
  sent INTEGER NOT NULL DEFAULT 0
);
