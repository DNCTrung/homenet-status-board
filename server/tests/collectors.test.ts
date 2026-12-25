import { describe, expect, it } from 'vitest';
import {
  bytesDeltaToMbps,
  calculateCounterDelta,
  selectUpnpGateway,
  type UpnpGatewayInfo,
} from '../src/collectors/providers/upnpProvider.js';
import {
  isUnicastLanMac,
  normalizeMac,
  parsePingOutput,
  validateHostOrIp,
} from '../src/utils/network.js';
import {
  parseArpScanOutput,
  parseIpNeighOutput,
  parseWindowsArpOutput,
} from '../src/collectors/lanScanner.js';
import { lookupVendor } from '../src/utils/ouiLookup.js';

describe('UPnP counter calculations', () => {
  it('computes normal positive byte delta', () => {
    expect(calculateCounterDelta(1000, 2500, 32)).toBe(1500);
  });

  it('handles 32-bit unsigned counter wraparound accurately', () => {
    const prev = 4_294_967_000;
    const curr = 500;
    expect(calculateCounterDelta(prev, curr, 32)).toBe(4_294_967_296 - prev + curr);
  });

  it('discards unrealistic delta on router reboot', () => {
    expect(calculateCounterDelta(1_500_000_000, 1000, 32)).toBeNull();
  });

  it('converts bytes delta to Mbps correctly and guards spikes', () => {
    // 1,250,000 bytes in 1 second = 10 Mbps
    expect(bytesDeltaToMbps(1_250_000, 1)).toBe(10);
    // 100 GB in 1 second should be rejected as unrealistic spike
    expect(bytesDeltaToMbps(100_000_000_000, 1)).toBeNull();
    expect(bytesDeltaToMbps(1000, 0)).toBeNull();
  });
});

describe('Network utilities & ping parsers', () => {
  it('parses Windows ping replies including <1ms', () => {
    const output = `
Pinging 192.168.1.1 with 32 bytes of data:
Reply from 192.168.1.1: bytes=32 time<1ms TTL=64
Reply from 192.168.1.1: bytes=32 time=3ms TTL=64
`;
    const res = parsePingOutput(output, 2);
    expect(res.alive).toBe(true);
    expect(res.received).toBe(2);
    expect(res.avgMs).toBe(2);
    expect(res.jitterMs).toBe(2);
    expect(res.packetLoss).toBe(0);
  });

  it('parses Linux ping replies with partial packet loss', () => {
    const output = `
PING 1.1.1.1 (1.1.1.1) 56(84) bytes of data.
64 bytes from 1.1.1.1: icmp_seq=1 ttl=57 time=14.5 ms
`;
    const res = parsePingOutput(output, 2);
    expect(res.alive).toBe(true);
    expect(res.received).toBe(1);
    expect(res.avgMs).toBe(14.5);
    expect(res.packetLoss).toBe(50);
  });

  it('handles 100% packet loss gracefully', () => {
    const res = parsePingOutput('Request timed out.\nRequest timed out.', 2);
    expect(res.alive).toBe(false);
    expect(res.avgMs).toBeNull();
    expect(res.packetLoss).toBe(100);
  });

  it('rejects command injection in host/IP validator', () => {
    expect(validateHostOrIp('192.168.1.1')).toBe('192.168.1.1');
    expect(validateHostOrIp('nas.local')).toBe('nas.local');
    expect(() => validateHostOrIp('1.1.1.1; rm -rf /')).toThrow();
    expect(() => validateHostOrIp('8.8.8.8 && whoami')).toThrow();
  });
});

describe('LAN ARP parsers & OUI lookup', () => {
  it('normalizes MAC addresses and rejects multicast/broadcast', () => {
    expect(normalizeMac('a4-83-e7-1-2-3')).toBe('A4:83:E7:01:02:03');
    expect(isUnicastLanMac('FF:FF:FF:FF:FF:FF')).toBe(false);
    expect(isUnicastLanMac('01:00:5E:00:00:16')).toBe(false);
    expect(isUnicastLanMac('A4:83:E7:12:34:56')).toBe(true);
  });

  it('parses Linux arp-scan output', () => {
    const out = `
192.168.1.1\ta0:65:18:11:22:33\tVNPT Technology
192.168.1.10\tdc:a6:32:aa:bb:cc\tRaspberry Pi Trading Ltd
`;
    const devices = parseArpScanOutput(out);
    expect(devices).toHaveLength(2);
    expect(devices[0].mac).toBe('A0:65:18:11:22:33');
    expect(devices[0].vendor).toBe('VNPT Technology');
  });

  it('parses Linux ip neigh output ignoring FAILED entries', () => {
    const out = `
192.168.1.1 dev eth0 lladdr 18:fd:74:aa:bb:cc REACHABLE
192.168.1.99 dev eth0  FAILED
192.168.1.25 dev eth0 lladdr 24:6f:28:11:22:33 STALE
`;
    const devices = parseIpNeighOutput(out);
    expect(devices).toHaveLength(2);
    expect(devices[0].vendor).toBe('MikroTik');
    expect(devices[1].vendor).toBe('Espressif (ESP)');
  });

  it('parses Windows arp -a output and filters multicast', () => {
    const out = `
Interface: 192.168.1.15 --- 0xc
  Internet Address      Physical Address      Type
  192.168.1.1           00-1f-a4-11-22-33     dynamic
  224.0.0.22            01-00-5e-00-00-16     static
  255.255.255.255       ff-ff-ff-ff-ff-ff     static
`;
    const devices = parseWindowsArpOutput(out);
    expect(devices).toHaveLength(1);
    expect(devices[0].ip).toBe('192.168.1.1');
    expect(devices[0].vendor).toBe('VNPT Technology');
  });

  it('detects randomized private Wi-Fi MACs', () => {
    expect(lookupVendor('DE:AD:BE:EF:00:01')).toContain('MAC Ẩn danh');
  });
});

describe('UPnP Gateway selection', () => {
  const meshNode: UpnpGatewayInfo = {
    location: 'http://192.168.1.16:52869/gatedesc.xml',
    host: '192.168.1.16',
    controlUrl: 'http://192.168.1.16:52869/upnp/control/WANCommonIFC1',
    serviceType: 'urn:schemas-upnp-org:service:WANCommonInterfaceConfig:1',
    friendlyName: 'UPNP IGD',
    manufacturer: 'ZTE',
    modelName: 'ZXHN E1600',
  };
  const mainRouter: UpnpGatewayInfo = {
    location: 'http://192.168.1.1:5000/rootDesc.xml',
    host: '192.168.1.1',
    controlUrl: 'http://192.168.1.1:5000/ctl/CmnIfCfg',
    serviceType: 'urn:schemas-upnp-org:service:WANCommonInterfaceConfig:1',
    friendlyName: 'Viettel ONT',
    manufacturer: 'Viettel',
    modelName: 'ONT',
  };

  it('ignores non-gateway UPnP mesh node in strict auto mode', () => {
    const res = selectUpnpGateway([meshNode], '192.168.1.1', false);
    expect(res.selected).toBeNull();
    expect(res.ignored).toEqual([meshNode]);
  });

  it('selects main gateway even when mesh node responds first', () => {
    const res = selectUpnpGateway([meshNode, mainRouter], '192.168.1.1', false);
    expect(res.selected?.host).toBe('192.168.1.1');
    expect(res.ignored).toEqual([meshNode]);
  });

  it('allows non-gateway UPnP node when allowNonGateway is true', () => {
    const res = selectUpnpGateway([meshNode], '192.168.1.1', true);
    expect(res.selected?.host).toBe('192.168.1.16');
    expect(res.ignored).toHaveLength(0);
  });
});
