import { detectDefaultGateway } from '../utils/network.js';
import { discoverUpnpGateway, readUpnpCounters } from '../collectors/providers/upnpProvider.js';
import { probeSnmp } from '../collectors/providers/snmpProvider.js';

async function main() {
  console.log('\n=== CHẨN ĐOÁN MODEM / ROUTER (HomeNet Pulse) ===\n');

  const gateway = await detectDefaultGateway(process.env.GATEWAY_IP);
  console.log(`• Default Gateway: ${gateway ?? 'Không tự phát hiện được'}`);

  console.log('\n[1/2] Đang dò UPnP IGD (SSDP multicast 239.255.255.250:1900)...');
  const upnp = await discoverUpnpGateway(3500);
  if (upnp) {
    console.log(`  ✓ Tìm thấy UPnP Gateway: ${upnp.friendlyName ?? 'Unknown'}`);
    console.log(`    Location: ${upnp.location}`);
    console.log(`    Control URL: ${upnp.controlUrl}`);
    const counters = await readUpnpCounters(upnp);
    if (counters) {
      console.log(
        `  ✓ Đọc được bộ đếm băng thông tổng! RX=${(counters.rxBytes / 1024 / 1024).toFixed(2)} MB | TX=${(counters.txBytes / 1024 / 1024).toFixed(2)} MB`
      );
      if (counters.linkDownMbps || counters.linkUpMbps) {
        console.log(
          `    Tốc độ đường truyền báo cáo: Down=${counters.linkDownMbps ?? '?'} Mbps / Up=${counters.linkUpMbps ?? '?'} Mbps`
        );
      }
      console.log('\n==> KẾT LUẬN: Modem hỗ trợ TẦNG 1 (UPnP IGD) — đo được băng thông tổng REALTIME mà KHÔNG cần đăng nhập router!');
    } else {
      console.log('  ✗ Router phản hồi SSDP nhưng không trả bộ đếm GetTotalBytesReceived/Sent.');
    }
  } else {
    console.log('  ✗ Không tìm thấy thiết bị UPnP IGD phản hồi trong mạng LAN.');
  }

  console.log('\n[2/2] Đang thử SNMP v2c (community: "public") trên Gateway...');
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

  if (!upnp) {
    console.log('\n==> GỢI Ý: Nếu cả UPnP và SNMP đều tắt trên modem nhà mạng:');
    console.log('    • Dashboard vẫn theo dõi đầy đủ Ping, Jitter, Packet Loss, DNS, Speedtest, Thiết bị LAN & Dịch vụ nội bộ.');
    console.log('    • Riêng biểu đồ băng thông sẽ tự chuyển sang TẦNG 3 (lưu lượng NIC của máy Linux chạy dashboard).');
    console.log('    • Nếu muốn đo băng thông tổng cả nhà, hãy bật UPnP/SNMP 1 lần trên modem hoặc gắn thêm router phụ (OpenWrt/MikroTik/ASUS).');
  }
  console.log('');
}

main().catch((err) => {
  console.error('Lỗi khi kiểm tra router:', err);
  process.exit(1);
});
