import { detectDefaultGateway } from '../utils/network.js';
import {
  discoverAllUpnpGateways,
  formatUpnpDeviceName,
  readUpnpCounters,
} from '../collectors/providers/upnpProvider.js';
import { probeSnmp } from '../collectors/providers/snmpProvider.js';

async function main() {
  console.log('\n=== CHẨN ĐOÁN MODEM / ROUTER (HomeNet Pulse) ===\n');

  const gateway = await detectDefaultGateway(process.env.GATEWAY_IP);
  console.log(`• Default Gateway: ${gateway ?? 'Không tự phát hiện được'}`);

  console.log('\n[1/2] Đang dò toàn bộ thiết bị UPnP IGD (SSDP multicast 239.255.255.250:1900)...');
  const devices = await discoverAllUpnpGateways(3500);
  let matchedMainGateway = false;

  if (devices.length > 0) {
    for (const dev of devices) {
      const isMain = gateway ? dev.host === gateway : false;
      if (isMain) matchedMainGateway = true;
      const name = formatUpnpDeviceName(dev);
      const tag = isMain
        ? '[KHỚP GATEWAY CHÍNH]'
        : '[CẢNH BÁO: KHÔNG PHẢI GATEWAY CHÍNH — sẽ bị bỏ qua ở chế độ Tự động]';
      console.log(`  • ${name} (${dev.host}) ${tag}`);
      console.log(`    Location: ${dev.location}`);
      console.log(`    Control URL: ${dev.controlUrl}`);
      const counters = await readUpnpCounters(dev);
      if (counters) {
        console.log(
          `    Bộ đếm: RX=${(counters.rxBytes / 1024 / 1024).toFixed(2)} MB | TX=${(counters.txBytes / 1024 / 1024).toFixed(2)} MB`
        );
        if (counters.linkDownMbps || counters.linkUpMbps) {
          console.log(
            `    Tốc độ đường truyền báo cáo: Down=${counters.linkDownMbps ?? '?'} Mbps / Up=${counters.linkUpMbps ?? '?'} Mbps`
          );
        }
      } else {
        console.log('    ✗ Không đọc được bộ đếm GetTotalBytesReceived/Sent.');
      }
    }

    if (matchedMainGateway) {
      console.log('\n==> KẾT LUẬN: Modem chính hỗ trợ TẦNG 1 (UPnP IGD) — đo được băng thông tổng REALTIME!');
    } else {
      console.log(
        `\n==> KẾT LUẬN: Modem chính (${gateway ?? '?'}) KHÔNG mở UPnP IGD (chỉ thấy thiết bị phụ trong LAN).`
      );
      console.log('    HomeNet Pulse sẽ tự động bỏ qua thiết bị phụ và chuyển sang đo NIC máy chủ Linux/CasaOS.');
    }
  } else {
    console.log('  ✗ Không tìm thấy thiết bị UPnP IGD phản hồi trong mạng LAN.');
  }

  console.log('\n[2/2] Đang thử SNMP v2c (community: "public") trên Gateway chính...');
  if (gateway) {
    const snmpRes = await probeSnmp(gateway, 'public', 2500);
    if (snmpRes.supported) {
      console.log(`  ✓ SNMP v2c hoạt động! sysDescr: ${snmpRes.sysDescr ?? '(trống)'}`);
      console.log('\n==> KẾT LUẬN: Modem/Router hỗ trợ TẦNG 2 (SNMP v2c) — có thể bật trong phần Cài đặt!');
    } else {
      console.log('  ✗ SNMP v2c (community "public") không phản hồi hoặc đang tắt.');
    }
  } else {
    console.log('  - Bỏ qua (không xác định được Gateway).');
  }

  if (!matchedMainGateway) {
    console.log('\n==> GỢI Ý: Để đo tổng băng thông cả nhà qua NAT:');
    console.log(`    • Đăng nhập modem chính (${gateway ?? '192.168.1.1'}) 1 lần để bật UPnP IGD hoặc SNMP v2c.`);
    console.log('    • Nếu modem khóa cả hai, bạn có thể đo lưu lượng qua NIC máy chủ CasaOS hoặc gắn router phụ (OpenWrt/MikroTik/ASUS).');
  }
  console.log('');
}

main().catch((err) => {
  console.error('Lỗi khi kiểm tra router:', err);
  process.exit(1);
});
