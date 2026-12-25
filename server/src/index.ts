import { EventEmitter } from 'node:events';
import { AppDatabase } from './db/index.js';
import { loadEnvConfig } from './config.js';
import { detectDefaultGateway } from './utils/network.js';
import { InternetCollector } from './collectors/internetCollector.js';
import { BandwidthCollector } from './collectors/bandwidthCollector.js';
import { SpeedtestCollector } from './collectors/speedtestCollector.js';
import { LanScanner } from './collectors/lanScanner.js';
import { ServiceMonitor } from './collectors/serviceMonitor.js';
import { AlertManager } from './alerts/alertManager.js';
import { buildApp } from './app.js';

async function main() {
  const config = loadEnvConfig();
  const db = new AppDatabase(config.dbPath);
  const events = new EventEmitter();
  events.setMaxListeners(100);

  const alerts = new AlertManager(db, (event) => {
    events.emit('alert', event);
  });

  const internet = new InternetCollector(
    db,
    config.pingIntervalSec,
    config.gatewayIp,
    (sample, publicIp) => {
      events.emit('internet', { sample, publicIp });
      void alerts.handleInternetSample(sample);
    }
  );

  const bandwidth = new BandwidthCollector(
    db,
    config.bandwidthIntervalSec,
    (state) => {
      events.emit('bandwidth', state);
    },
    () => internet.getGatewayIp()
  );

  const speedtest = new SpeedtestCollector(db, config.speedtestIntervalMin, (run) => {
    events.emit('speedtest', run);
    void alerts.handleSpeedtestRun(run);
  });

  const lan = new LanScanner(db, config.lanScanIntervalSec, (scan) => {
    events.emit('devices', scan.devices);
    for (const d of scan.newUnknownDevices) {
      void alerts.handleNewUnknownDevice(d);
    }
    for (const d of scan.criticalOffline) {
      void alerts.handleCriticalDeviceTransition(d, 'offline');
    }
    for (const d of scan.criticalRecovered) {
      void alerts.handleCriticalDeviceTransition(d, 'online');
    }
  });

  const services = new ServiceMonitor(db, (changes) => {
    events.emit('services', services.getServicesWithStats());
    void alerts.handleServiceChanges(changes);
  });

  // Seed default gateway monitor on first boot so Heartbeat panel is live immediately
  const initialGateway = await detectDefaultGateway(config.gatewayIp);
  services.seedDefaultGateway(initialGateway);

  // Retention cleanup immediately + every 6 hours
  db.pruneOldData(config.retentionDays);
  const pruneTimer = setInterval(() => {
    const result = db.pruneOldData(config.retentionDays);
    console.log('[retention] Cleaned old rows:', result);
  }, 6 * 60 * 60_000);

  const app = await buildApp(
    { db, config, events, internet, bandwidth, speedtest, lan, services, alerts },
    true
  );

  await app.listen({ port: config.port, host: config.host });
  console.log(`\n🚀 HomeNet Pulse đang chạy tại http://localhost:${config.port}`);
  console.log(`   Database: ${config.dbPath}`);
  console.log(`   Gateway:  ${initialGateway ?? 'Đang dò...'}`);
  console.log(`   PIN bảo vệ cài đặt: ${config.adminPin ? 'ĐÃ BẬT' : 'TẮT (mở tự do trong LAN)'}\n`);

  // Start background collectors after server is listening
  internet.start();
  bandwidth.start();
  speedtest.start();
  lan.start();
  services.start();

  const shutdown = async () => {
    console.log('\nĐang tắt HomeNet Pulse...');
    clearInterval(pruneTimer);
    internet.stop();
    bandwidth.stop();
    speedtest.stop();
    lan.stop();
    services.stop();
    await app.close();
    db.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

main().catch((err) => {
  console.error('Lỗi khởi động HomeNet Pulse:', err);
  process.exit(1);
});
