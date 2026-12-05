#!/usr/bin/env node
/**
 * Automated Exposure & Security Auditor for jkool.dev + local NixOS host.
 * Zero-dependency CLI mirroring forensics.mjs and telemetry-report.mjs.
 *
 * Usage:
 *   node scripts/security-audit.mjs --live --local
 *   node scripts/security-audit.mjs --live
 *   node scripts/security-audit.mjs --local
 */
import { execFileSync } from 'node:child_process';

const args = new Set(process.argv.slice(2));
const runLive = args.has('--live') || (!args.has('--live') && !args.has('--local'));
const runLocal = args.has('--local') || (!args.has('--live') && !args.has('--local'));

const HOSTS = [
  'jkool.dev',
  'www.jkool.dev',
  'blog.jkool.dev',
  'play.jkool.dev',
  'forcechains.jkool.dev',
  'mail.jkool.dev'
];

// Known Cloudflare proxy IPv4/IPv6 prefixes (sufficient to detect origin/home IP leaks)
function isCloudflareIp(ip) {
  if (ip.includes(':')) {
    return ip.toLowerCase().startsWith('2606:4700:') || ip.toLowerCase().startsWith('2a06:98c1:');
  }
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some(Number.isNaN)) return false;
  const [a, b] = parts;
  return (
    (a === 104 && b >= 16 && b <= 31) ||
    (a === 172 && b >= 64 && b <= 71) ||
    (a === 162 && (b === 158 || b === 159)) ||
    (a === 188 && b === 114) ||
    (a === 190 && b === 93) ||
    (a === 197 && b === 234) ||
    (a === 198 && b === 41) ||
    (a === 173 && b === 245) ||
    (a === 103 && (b === 21 || b === 22 || b === 31)) ||
    (a === 141 && b === 101) ||
    (a === 108 && b === 162) ||
    (a === 131 && b === 0)
  );
}

async function doh(name, type) {
  const res = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${type}`, {
    headers: { Accept: 'application/dns-json' }
  });
  if (!res.ok) throw new Error(`DoH HTTP ${res.status}`);
  const data = await res.json();
  return (data.Answer || []).map(a => a.data);
}

const results = [];
let failures = 0;
let warnings = 0;

function record(scope, check, status, detail) {
  results.push({ Scope: scope, Check: check, Status: status, Detail: detail });
  if (status === 'FAIL') failures++;
  if (status === 'WARN') warnings++;
}

async function auditLive() {
  for (const host of HOSTS) {
    try {
      const [aRecs, aaaaRecs] = await Promise.all([doh(host, 'A'), doh(host, 'AAAA')]);
      const allIps = [...aRecs, ...aaaaRecs];
      if (!allIps.length) {
        record('live:dns', host, 'WARN', 'No A/AAAA records resolved');
      } else {
        const nonCf = allIps.filter(ip => !isCloudflareIp(ip));
        if (nonCf.length) {
          record('live:dns', host, 'FAIL', `Non-Cloudflare IP(s) exposed: ${nonCf.join(', ')}`);
        } else {
          record('live:dns', host, 'PASS', `${allIps.length} Cloudflare proxy IP(s)`);
        }
      }
    } catch (err) {
      record('live:dns', host, 'FAIL', `DoH lookup error: ${err.message}`);
    }

    for (const probe of ['/.git/HEAD', '/.env']) {
      try {
        const res = await fetch(`https://${host}${probe}`, { redirect: 'manual' });
        if (res.status === 403 || res.status === 404) {
          record('live:leak', `${host}${probe}`, 'PASS', `HTTP ${res.status}`);
        } else {
          record('live:leak', `${host}${probe}`, 'FAIL', `Unexpected HTTP ${res.status}`);
        }
      } catch (err) {
        record('live:leak', `${host}${probe}`, 'FAIL', err.message);
      }
    }
  }

  for (const appHost of ['play.jkool.dev', 'forcechains.jkool.dev']) {
    try {
      const res = await fetch(`https://${appHost}/`, { method: 'HEAD' });
      const csp = res.headers.get('content-security-policy') || '';
      const nosniff = res.headers.get('x-content-type-options') || '';
      const hsts = res.headers.get('strict-transport-security') || '';
      const ok = csp.includes("default-src 'none'") && nosniff.toLowerCase() === 'nosniff';
      record('live:headers', appHost, ok ? 'PASS' : 'FAIL', ok ? 'CSP + nosniff present' : `CSP="${csp.slice(0, 40)}" nosniff="${nosniff}"`);
      record('live:hsts', appHost, hsts ? 'PASS' : 'WARN', hsts || 'No Strict-Transport-Security header (enable HSTS in Cloudflare SSL/TLS)');
    } catch (err) {
      record('live:headers', appHost, 'FAIL', err.message);
    }
  }

  // Honest check on mail.jkool.dev login exposure (should be gated by Cloudflare Access)
  try {
    const mailRes = await fetch('https://mail.jkool.dev/', { redirect: 'manual' });
    const loc = mailRes.headers.get('location') || '';
    if (loc.includes('cloudflareaccess.com')) {
      record('live:access', 'mail.jkool.dev', 'PASS', 'Gated by Cloudflare Access');
    } else if (mailRes.status >= 300 && mailRes.status < 400 && loc.includes('/login')) {
      record('live:access', 'mail.jkool.dev', 'WARN', `Public login exposed (HTTP ${mailRes.status} -> ${loc}); put behind Cloudflare Access`);
    } else {
      record('live:access', 'mail.jkool.dev', 'WARN', `HTTP ${mailRes.status} (location="${loc}")`);
    }
  } catch (err) {
    record('live:access', 'mail.jkool.dev', 'FAIL', err.message);
  }

  // Verify /api/telemetry auth & cross-origin rejection
  try {
    const getRes = await fetch('https://play.jkool.dev/api/telemetry');
    record('live:api', 'GET /api/telemetry (unauth)', getRes.status === 401 ? 'PASS' : 'FAIL', `HTTP ${getRes.status}`);
  } catch (err) {
    record('live:api', 'GET /api/telemetry (unauth)', 'FAIL', err.message);
  }

  try {
    const postRes = await fetch('https://play.jkool.dev/api/telemetry', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      body: JSON.stringify({ events: [{ type: 'session_start', sid: 'audit-probe-1234' }] })
    });
    if (postRes.status === 403) {
      record('live:api', 'POST /api/telemetry (spoofed origin)', 'PASS', 'HTTP 403 (blocked)');
    } else {
      record('live:api', 'POST /api/telemetry (spoofed origin)', 'WARN', `HTTP ${postRes.status} (deploy hardened telemetry.js to enforce 403)`);
    }
  } catch (err) {
    record('live:api', 'POST /api/telemetry (spoofed origin)', 'FAIL', err.message);
  }
}

const ALLOWED_NON_LOOPBACK_PORTS = new Set([
  '22000', // Syncthing sync (TLS + device-ID mutual auth)
  '21027', // Syncthing LAN discovery
  '1716',  // KDE Connect (LAN paired)
  '5353',  // mDNS
  '5355',  // systemd-resolved LLMNR
  '41641'  // Tailscale WireGuard
]);

function isLoopbackOrTailscale(addr) {
  return (
    addr.startsWith('127.') ||
    addr.startsWith('[::1]') ||
    addr.startsWith('::1') ||
    addr.startsWith('100.') ||
    addr.startsWith('[fd7a:115c:a1e0:')
  );
}

function auditLocal() {
  for (const [proto, flag] of [['tcp', '-tln'], ['udp', '-uln']]) {
    let out = '';
    try {
      out = execFileSync('ss', [flag, '--no-header'], { encoding: 'utf8' });
    } catch (err) {
      record('local:ss', `${proto} listeners`, 'FAIL', err.message);
      continue;
    }
    const unexpected = [];
    for (const line of out.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const cols = trimmed.split(/\s+/);
      const localAddr = cols[3] || '';
      const lastColon = localAddr.lastIndexOf(':');
      if (lastColon < 0) continue;
      const hostPart = localAddr.slice(0, lastColon);
      const port = localAddr.slice(lastColon + 1);
      if (isLoopbackOrTailscale(hostPart)) continue;
      if (ALLOWED_NON_LOOPBACK_PORTS.has(port)) continue;
      // Ignore ephemeral high-numbered UDP client sockets (browsers/QUIC >= 32768)
      if (proto === 'udp' && Number(port) >= 32768) continue;
      unexpected.push(localAddr);
    }
    if (unexpected.length) {
      record('local:ss', `${proto} non-loopback`, 'FAIL', `Unexpected listeners: ${unexpected.join(', ')}`);
    } else {
      record('local:ss', `${proto} non-loopback`, 'PASS', 'Only loopback, Tailscale, or allowlisted LAN ports');
    }
  }
}

if (runLive) await auditLive();
if (runLocal) auditLocal();

console.log(`Security Audit (${new Date().toISOString()})`);
console.table(results);
console.log(`Summary: ${failures} failed, ${warnings} warnings.`);
process.exit(failures > 0 ? 1 : 0);
