import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import {
  extractSessionCookie,
  parseVhtStatisticsJson,
  VhtOntBandwidthProvider,
} from '../src/collectors/providers/vhtOntProvider.js';

describe('Viettel VHT ONT provider', () => {
  let server: http.Server | null = null;

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = null;
    }
  });

  it('extracts SESSIONID cookie cleanly', () => {
    expect(
      extractSessionCookie([
        'SESSIONID=nica5t17ayc22yxtakamscmgaeg52tda ; path=/; httpOnly; secure ;',
      ])
    ).toBe('SESSIONID=nica5t17ayc22yxtakamscmgaeg52tda');
    expect(extractSessionCookie(undefined)).toBeNull();
  });

  it('parses real Viettel VHT ONT PON 64-bit counters and rejects HTML redirects', () => {
    const sampleJson = JSON.stringify({
      tx_frames: '235981109',
      rx_frames: '257970034',
      tx_bytes_pon: '157826697684',
      rx_bytes_pon: '859666477107',
    });
    const parsed = parseVhtStatisticsJson(sampleJson);
    expect(parsed?.txBytes).toBe(157826697684n);
    expect(parsed?.rxBytes).toBe(859666477107n);
    expect(parseVhtStatisticsJson('<HTML><script>top.window.location="/cgi-bin/login.asp";</script></HTML>')).toBeNull();
  });

  it('logs in, calculates live Mbps delta, and re-authenticates after session expiry', async () => {
    let validToken = 'token1';
    let loginCount = 0;
    let rxBytes = 859_666_477_107n;
    let txBytes = 157_826_697_684n;
    let forceExpireOnce = false;

    server = http.createServer((req, res) => {
      const cookie = req.headers.cookie || '';

      if (req.method === 'GET' && req.url === '/') {
        res.writeHead(200, { 'Set-Cookie': `SESSIONID=init-${loginCount}; path=/` });
        res.end('<html>login</html>');
        return;
      }

      if (req.method === 'POST' && req.url === '/cgi-bin/login.asp') {
        const chunks: Buffer[] = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          const body = Buffer.concat(chunks).toString('utf8');
          if (body.includes('Username=admin') && body.includes('Password=secret')) {
            loginCount += 1;
            validToken = `token${loginCount}`;
            res.writeHead(200, { 'Set-Cookie': `SESSIONID=${validToken}; path=/` });
            res.end('<html>ok</html>');
          } else {
            res.writeHead(200);
            res.end('<html>bad login</html>');
          }
        });
        return;
      }

      if (req.url?.startsWith('/cgi-bin/get-sta-statistics.cgi')) {
        if (forceExpireOnce || !cookie.includes(`SESSIONID=${validToken}`)) {
          forceExpireOnce = false;
          res.writeHead(200, { 'Content-Type': 'text/html' });
          res.end("<HTML><script>top.window.location='/cgi-bin/login.asp';</script></HTML>");
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            rx_bytes_pon: rxBytes.toString(),
            tx_bytes_pon: txBytes.toString(),
          })
        );
        return;
      }

      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };

    const cfg = {
      enabled: true,
      type: 'viettel_vht' as const,
      host: '127.0.0.1',
      port: addr.port,
      useHttps: false,
      username: 'admin',
      password: 'secret',
    };

    const provider = new VhtOntBandwidthProvider();
    const first = await provider.poll(cfg);
    expect(first).toEqual({ rxMbps: 0, txMbps: 0, host: '127.0.0.1' });
    expect(loginCount).toBe(1);

    // Wait ~250ms and add 1 MB rx / 0.5 MB tx
    await new Promise((r) => setTimeout(r, 250));
    rxBytes += 1_000_000n;
    txBytes += 500_000n;

    const second = await provider.poll(cfg);
    expect(second).not.toBeNull();
    expect(second!.rxMbps).toBeGreaterThan(5);
    expect(second!.txMbps).toBeGreaterThan(2);

    // Simulate session timeout -> must re-login automatically
    forceExpireOnce = true;
    await new Promise((r) => setTimeout(r, 150));
    rxBytes += 200_000n;
    const third = await provider.poll(cfg);
    expect(third).not.toBeNull();
    expect(loginCount).toBe(2);

    // Wrong password should fail gracefully with error message
    const badProvider = new VhtOntBandwidthProvider();
    const badRes = await badProvider.poll({ ...cfg, password: 'wrong' });
    expect(badRes).toBeNull();
    expect(badProvider.getLastError()).toBeTruthy();
  });
});
