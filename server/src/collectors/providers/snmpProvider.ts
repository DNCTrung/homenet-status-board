import snmp, { type SnmpSession, type Varbind } from 'net-snmp';
import { bytesDeltaToMbps, calculateCounterDelta } from './upnpProvider.js';

export interface SnmpConfig {
  host: string;
  community: string;
  interfaceIndex: number | null;
}

const OID_SYS_DESCR = '1.3.6.1.2.1.1.1.0';
const OID_IF_DESCR_PREFIX = '1.3.6.1.2.1.2.2.1.2';
const OID_IF_OPER_PREFIX = '1.3.6.1.2.1.2.2.1.8';
const OID_IF_IN_OCTETS = '1.3.6.1.2.1.2.2.1.10';
const OID_IF_OUT_OCTETS = '1.3.6.1.2.1.2.2.1.16';
const OID_IF_HC_IN_OCTETS = '1.3.6.1.2.1.31.1.1.1.6';
const OID_IF_HC_OUT_OCTETS = '1.3.6.1.2.1.31.1.1.1.10';

function parseCounterValue(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (Buffer.isBuffer(val)) {
    let acc = 0n;
    for (const byte of val) {
      acc = (acc << 8n) | BigInt(byte);
    }
    return Number(acc);
  }
  return null;
}

export async function probeSnmp(
  host: string,
  community = 'public',
  timeoutMs = 2000
): Promise<{ supported: boolean; sysDescr: string | null }> {
  return new Promise((resolve) => {
    let session: ReturnType<typeof snmp.createSession> | null = null;
    let settled = false;
    const finish = (result: { supported: boolean; sysDescr: string | null }) => {
      if (settled) return;
      settled = true;
      try {
        session?.close();
      } catch {
        // ignore
      }
      resolve(result);
    };

    try {
      session = snmp.createSession(host, community, {
        version: snmp.Version2c,
        timeout: timeoutMs,
        retries: 0,
      });

      session.get([OID_SYS_DESCR], (err, varbinds) => {
        if (err || !varbinds || !varbinds[0] || snmp.isVarbindError(varbinds[0])) {
          finish({ supported: false, sysDescr: null });
          return;
        }
        finish({ supported: true, sysDescr: String(varbinds[0].value ?? '').trim() || null });
      });
    } catch {
      finish({ supported: false, sysDescr: null });
    }
  });
}

function getOids(
  session: SnmpSession,
  oids: string[]
): Promise<Varbind[] | null> {
  return new Promise((resolve) => {
    session.get(oids, (err, varbinds) => {
      if (err || !varbinds) return resolve(null);
      resolve(varbinds);
    });
  });
}

function subtreeOid(
  session: SnmpSession,
  oid: string
): Promise<Varbind[]> {
  return new Promise((resolve) => {
    const results: Varbind[] = [];
    session.subtree(
      oid,
      20,
      (varbinds) => {
        for (const vb of varbinds) {
          if (!snmp.isVarbindError(vb)) results.push(vb);
        }
      },
      () => resolve(results)
    );
  });
}

export class SnmpBandwidthProvider {
  private prevRx: number | null = null;
  private prevTx: number | null = null;
  private prevTs = 0;
  private prevKey = '';
  private selectedIndex: number | null = null;
  private selectedName: string | null = null;
  private is64Bit = true;

  public reset(): void {
    this.prevRx = null;
    this.prevTx = null;
    this.prevTs = 0;
    this.prevKey = '';
    this.selectedIndex = null;
    this.selectedName = null;
  }

  public async poll(config: SnmpConfig): Promise<{
    rxMbps: number;
    txMbps: number;
    interfaceName: string;
  } | null> {
    if (!config.host || !config.community) return null;
    const key = `${config.host}|${config.community}|${config.interfaceIndex ?? 'auto'}`;
    if (key !== this.prevKey) {
      this.reset();
      this.prevKey = key;
    }

    let session: ReturnType<typeof snmp.createSession> | null = null;
    try {
      session = snmp.createSession(config.host, config.community, {
        version: snmp.Version2c,
        timeout: 2000,
        retries: 0,
      });

      let ifIndex = config.interfaceIndex ?? this.selectedIndex;
      if (!ifIndex) {
        const [descrVbs, operVbs] = await Promise.all([
          subtreeOid(session, OID_IF_DESCR_PREFIX),
          subtreeOid(session, OID_IF_OPER_PREFIX),
        ]);
        const upIndices = new Set<number>();
        for (const vb of operVbs) {
          if (Number(vb.value) === 1) {
            const idx = Number(vb.oid.split('.').pop());
            if (Number.isFinite(idx)) upIndices.add(idx);
          }
        }
        let bestIdx: number | null = null;
        let bestName: string | null = null;
        for (const vb of descrVbs) {
          const idx = Number(vb.oid.split('.').pop());
          const name = String(vb.value ?? '');
          if (!Number.isFinite(idx) || !upIndices.has(idx)) continue;
          if (/^(lo|loopback)/i.test(name)) continue;
          if (/wan|pppoe|eth0|ether1/i.test(name)) {
            bestIdx = idx;
            bestName = name;
            break;
          }
          if (bestIdx === null) {
            bestIdx = idx;
            bestName = name;
          }
        }
        if (bestIdx === null) return null;
        ifIndex = bestIdx;
        this.selectedIndex = bestIdx;
        this.selectedName = bestName || `if#${bestIdx}`;
      }

      const hcVbs = await getOids(session, [
        `${OID_IF_HC_IN_OCTETS}.${ifIndex}`,
        `${OID_IF_HC_OUT_OCTETS}.${ifIndex}`,
      ]);

      let rxVal: number | null = null;
      let txVal: number | null = null;

      if (hcVbs && hcVbs.length === 2 && !snmp.isVarbindError(hcVbs[0]) && !snmp.isVarbindError(hcVbs[1])) {
        rxVal = parseCounterValue(hcVbs[0].value);
        txVal = parseCounterValue(hcVbs[1].value);
        this.is64Bit = true;
      }

      if (rxVal === null || txVal === null) {
        const stdVbs = await getOids(session, [
          `${OID_IF_IN_OCTETS}.${ifIndex}`,
          `${OID_IF_OUT_OCTETS}.${ifIndex}`,
        ]);
        if (!stdVbs || stdVbs.length !== 2 || snmp.isVarbindError(stdVbs[0]) || snmp.isVarbindError(stdVbs[1])) {
          return null;
        }
        rxVal = parseCounterValue(stdVbs[0].value);
        txVal = parseCounterValue(stdVbs[1].value);
        this.is64Bit = false;
      }

      if (rxVal === null || txVal === null) return null;

      const now = Date.now();
      const interfaceName = this.selectedName || `if#${ifIndex}`;
      if (this.prevRx === null || this.prevTx === null || this.prevTs === 0) {
        this.prevRx = rxVal;
        this.prevTx = txVal;
        this.prevTs = now;
        return { rxMbps: 0, txMbps: 0, interfaceName };
      }

      const elapsedSec = (now - this.prevTs) / 1000;
      const bits: 32 | 64 = this.is64Bit ? 64 : 32;
      const rxDelta = calculateCounterDelta(this.prevRx, rxVal, bits);
      const txDelta = calculateCounterDelta(this.prevTx, txVal, bits);

      this.prevRx = rxVal;
      this.prevTx = txVal;
      this.prevTs = now;

      if (rxDelta === null || txDelta === null) return null;
      const rxMbps = bytesDeltaToMbps(rxDelta, elapsedSec);
      const txMbps = bytesDeltaToMbps(txDelta, elapsedSec);
      if (rxMbps === null || txMbps === null) return null;

      return { rxMbps, txMbps, interfaceName };
    } catch {
      return null;
    } finally {
      try {
        session?.close();
      } catch {
        // ignore
      }
    }
  }
}
