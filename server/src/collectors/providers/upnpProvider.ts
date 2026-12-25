import dgram from 'node:dgram';
import { URL } from 'node:url';

export interface UpnpGatewayInfo {
  location: string;
  host: string;
  controlUrl: string;
  serviceType: string;
  friendlyName: string | null;
  manufacturer: string | null;
  modelName: string | null;
}

export interface UpnpByteCounters {
  rxBytes: number;
  txBytes: number;
  linkDownMbps: number | null;
  linkUpMbps: number | null;
}

const SSDP_ADDRESS = '239.255.255.250';
const SSDP_PORT = 1900;
const UINT32_MAX = 4294967296; // 2^32
const MAX_REASONABLE_BPS = 10 * 1024 * 1024 * 1024; // 10 Gbps sanity cap

/**
 * Calculates byte delta between two counter readings while handling 32-bit or 64-bit wraparound.
 * Returns null if the delta is negative/unrealistic (e.g. router reboot).
 */
export function calculateCounterDelta(
  prev: number,
  curr: number,
  bits: 32 | 64 = 32
): number | null {
  if (!Number.isFinite(prev) || !Number.isFinite(curr) || prev < 0 || curr < 0) {
    return null;
  }
  if (curr >= prev) {
    return curr - prev;
  }
  if (bits === 32 && prev <= UINT32_MAX) {
    const wrapped = UINT32_MAX - prev + curr;
    // If router rebooted instead of wrapping, wrapped value will be unreasonably huge
    if (wrapped > UINT32_MAX / 2) return null;
    return wrapped;
  }
  return null;
}

export function bytesDeltaToMbps(deltaBytes: number, elapsedSec: number): number | null {
  if (!Number.isFinite(deltaBytes) || !Number.isFinite(elapsedSec) || elapsedSec <= 0 || deltaBytes < 0) {
    return null;
  }
  const bps = (deltaBytes * 8) / elapsedSec;
  if (bps > MAX_REASONABLE_BPS) return null;
  return Number((bps / 1_000_000).toFixed(3));
}

export function formatUpnpDeviceName(info: UpnpGatewayInfo): string {
  const parts: string[] = [];
  if (info.manufacturer) parts.push(info.manufacturer);
  if (info.modelName && info.modelName !== info.manufacturer) parts.push(info.modelName);
  if (parts.length > 0) return parts.join(' ');
  return info.friendlyName || 'UPnP IGD Router';
}

export function selectUpnpGateway(
  candidates: UpnpGatewayInfo[],
  expectedGatewayIp: string | null,
  allowNonGateway = false
): { selected: UpnpGatewayInfo | null; ignored: UpnpGatewayInfo[] } {
  if (candidates.length === 0) {
    return { selected: null, ignored: [] };
  }
  if (expectedGatewayIp) {
    const match = candidates.find((c) => c.host === expectedGatewayIp);
    if (match) {
      return {
        selected: match,
        ignored: candidates.filter((c) => c !== match),
      };
    }
    if (!allowNonGateway) {
      return { selected: null, ignored: candidates };
    }
  }
  return {
    selected: candidates[0],
    ignored: candidates.slice(1),
  };
}

function extractXmlTag(xml: string, tag: string): string | null {
  const regex = new RegExp(`<(?:[\\w-]+:)?${tag}[^>]*>([^<]+)</(?:[\\w-]+:)?${tag}>`, 'i');
  const match = xml.match(regex);
  return match ? match[1].trim() : null;
}

async function fetchDeviceDescription(location: string): Promise<UpnpGatewayInfo | null> {
  try {
    const res = await fetch(location, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return null;
    const xml = await res.text();
    const friendlyName = extractXmlTag(xml, 'friendlyName');
    const manufacturer = extractXmlTag(xml, 'manufacturer');
    const modelName = extractXmlTag(xml, 'modelName');
    const host = new URL(location).hostname;

    // Locate WANCommonInterfaceConfig service block
    const serviceBlocks = xml.match(/<(?:[\w-]+:)?service>[\s\S]*?<\/(?:[\w-]+:)?service>/gi) ?? [];
    for (const block of serviceBlocks) {
      const serviceType = extractXmlTag(block, 'serviceType');
      const controlUrlRaw = extractXmlTag(block, 'controlURL');
      if (
        serviceType &&
        controlUrlRaw &&
        /WANCommonInterfaceConfig/i.test(serviceType)
      ) {
        const resolved = new URL(controlUrlRaw, location).toString();
        return {
          location,
          host,
          controlUrl: resolved,
          serviceType,
          friendlyName,
          manufacturer,
          modelName,
        };
      }
    }
    return null;
  } catch {
    return null;
  }
}

export async function discoverAllUpnpGateways(timeoutMs = 2500): Promise<UpnpGatewayInfo[]> {
  const locations = await new Promise<string[]>((resolve) => {
    const found = new Set<string>();
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });

    const targets = [
      'urn:schemas-upnp-org:device:InternetGatewayDevice:1',
      'urn:schemas-upnp-org:device:InternetGatewayDevice:2',
      'urn:schemas-upnp-org:service:WANCommonInterfaceConfig:1',
    ];

    const cleanup = () => {
      try {
        socket.close();
      } catch {
        // ignore
      }
      resolve(Array.from(found));
    };

    const timer = setTimeout(cleanup, timeoutMs);

    socket.on('error', () => {
      clearTimeout(timer);
      cleanup();
    });

    socket.on('message', (msg) => {
      const text = msg.toString('utf8');
      const locMatch = text.match(/^LOCATION:\s*(.+)$/im);
      if (locMatch) {
        found.add(locMatch[1].trim());
      }
    });

    socket.bind(0, () => {
      for (const st of targets) {
        const packet = Buffer.from(
          [
            'M-SEARCH * HTTP/1.1',
            `HOST: ${SSDP_ADDRESS}:${SSDP_PORT}`,
            'MAN: "ssdp:discover"',
            'MX: 2',
            `ST: ${st}`,
            '',
            '',
          ].join('\r\n')
        );
        socket.send(packet, SSDP_PORT, SSDP_ADDRESS, () => {});
      }
    });
  });

  const infos = await Promise.all(locations.map((loc) => fetchDeviceDescription(loc)));
  return infos.filter((item): item is UpnpGatewayInfo => item !== null);
}

export async function discoverUpnpGateway(
  timeoutMs = 2500,
  expectedGatewayIp: string | null = null,
  allowNonGateway = false
): Promise<UpnpGatewayInfo | null> {
  const all = await discoverAllUpnpGateways(timeoutMs);
  return selectUpnpGateway(all, expectedGatewayIp, allowNonGateway).selected;
}

async function callSoapAction(
  gateway: UpnpGatewayInfo,
  action: string
): Promise<string | null> {
  const body = `<?xml version="1.0"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">
  <s:Body>
    <u:${action} xmlns:u="${gateway.serviceType}"></u:${action}>
  </s:Body>
</s:Envelope>`;

  try {
    const res = await fetch(gateway.controlUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/xml; charset="utf-8"',
        SOAPAction: `"${gateway.serviceType}#${action}"`,
      },
      body,
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

export async function readUpnpCounters(gateway: UpnpGatewayInfo): Promise<UpnpByteCounters | null> {
  const [rxXml, txXml, linkXml] = await Promise.all([
    callSoapAction(gateway, 'GetTotalBytesReceived'),
    callSoapAction(gateway, 'GetTotalBytesSent'),
    callSoapAction(gateway, 'GetCommonLinkProperties'),
  ]);

  if (!rxXml || !txXml) return null;
  const rxRaw = extractXmlTag(rxXml, 'NewTotalBytesReceived');
  const txRaw = extractXmlTag(txXml, 'NewTotalBytesSent');
  if (!rxRaw || !txRaw) return null;

  const rxBytes = Number.parseFloat(rxRaw);
  const txBytes = Number.parseFloat(txRaw);
  if (!Number.isFinite(rxBytes) || !Number.isFinite(txBytes)) return null;

  let linkDownMbps: number | null = null;
  let linkUpMbps: number | null = null;
  if (linkXml) {
    const downRaw = extractXmlTag(linkXml, 'NewLayer1DownstreamMaxBitRate');
    const upRaw = extractXmlTag(linkXml, 'NewLayer1UpstreamMaxBitRate');
    if (downRaw && Number.isFinite(Number(downRaw)) && Number(downRaw) > 0) {
      linkDownMbps = Number((Number(downRaw) / 1_000_000).toFixed(1));
    }
    if (upRaw && Number.isFinite(Number(upRaw)) && Number(upRaw) > 0) {
      linkUpMbps = Number((Number(upRaw) / 1_000_000).toFixed(1));
    }
  }

  return { rxBytes, txBytes, linkDownMbps, linkUpMbps };
}

export class UpnpBandwidthProvider {
  private gateway: UpnpGatewayInfo | null = null;
  private ignoredGateways: UpnpGatewayInfo[] = [];
  private lastDiscoveryAttempt = 0;
  private lastFilterKey = '';
  private prevRx: number | null = null;
  private prevTx: number | null = null;
  private prevTs = 0;

  public getGatewayInfo(): UpnpGatewayInfo | null {
    return this.gateway;
  }

  public getIgnoredGateways(): UpnpGatewayInfo[] {
    return this.ignoredGateways;
  }

  public async poll(
    expectedGatewayIp: string | null = null,
    allowNonGateway = false
  ): Promise<{
    rxMbps: number;
    txMbps: number;
    linkDownMbps: number | null;
    linkUpMbps: number | null;
    deviceName: string;
    host: string;
  } | null> {
    const now = Date.now();
    const filterKey = `${expectedGatewayIp ?? ''}|${allowNonGateway}`;
    if (filterKey !== this.lastFilterKey) {
      this.lastFilterKey = filterKey;
      this.gateway = null;
      this.ignoredGateways = [];
      this.lastDiscoveryAttempt = 0;
      this.prevRx = null;
      this.prevTx = null;
      this.prevTs = 0;
    }

    if (!this.gateway) {
      // Retry discovery at most once every 60 seconds
      if (now - this.lastDiscoveryAttempt < 60_000) return null;
      this.lastDiscoveryAttempt = now;
      const candidates = await discoverAllUpnpGateways(2500);
      const { selected, ignored } = selectUpnpGateway(candidates, expectedGatewayIp, allowNonGateway);
      this.ignoredGateways = ignored;
      this.gateway = selected;
      this.prevRx = null;
      this.prevTx = null;
      if (!this.gateway) return null;
    }

    const counters = await readUpnpCounters(this.gateway);
    if (!counters) {
      this.gateway = null;
      this.prevRx = null;
      this.prevTx = null;
      return null;
    }

    const deviceName = formatUpnpDeviceName(this.gateway);
    const host = this.gateway.host;

    if (this.prevRx === null || this.prevTx === null || this.prevTs === 0) {
      this.prevRx = counters.rxBytes;
      this.prevTx = counters.txBytes;
      this.prevTs = now;
      return {
        rxMbps: 0,
        txMbps: 0,
        linkDownMbps: counters.linkDownMbps,
        linkUpMbps: counters.linkUpMbps,
        deviceName,
        host,
      };
    }

    const elapsedSec = (now - this.prevTs) / 1000;
    const rxDelta = calculateCounterDelta(this.prevRx, counters.rxBytes, 32);
    const txDelta = calculateCounterDelta(this.prevTx, counters.txBytes, 32);

    this.prevRx = counters.rxBytes;
    this.prevTx = counters.txBytes;
    this.prevTs = now;

    if (rxDelta === null || txDelta === null) {
      return null;
    }

    const rxMbps = bytesDeltaToMbps(rxDelta, elapsedSec);
    const txMbps = bytesDeltaToMbps(txDelta, elapsedSec);
    if (rxMbps === null || txMbps === null) {
      return null;
    }

    return {
      rxMbps,
      txMbps,
      linkDownMbps: counters.linkDownMbps,
      linkUpMbps: counters.linkUpMbps,
      deviceName,
      host,
    };
  }
}
