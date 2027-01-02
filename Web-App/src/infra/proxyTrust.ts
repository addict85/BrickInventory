import fs from 'node:fs';
import net from 'node:net';

/** Only explicitly named addresses: every trusted sender can state its client address freely
 * and thus bypass the login lock. A network spanning more than eight addresses only with `networkConfirmed`
 * (PROXY_NETWORK_CONFIRMED=1): it usually contains clients too. */
export function proxyTrust(
  value?: string,
  networkConfirmed = false,
): false | string[] | ((address: string) => boolean) {
  const v = (value ?? '').trim();
  if (!v) return onlyLoopback;
  if (/^(false|nein|no|off)$/i.test(v)) return false;
  const entries = v.split(/[\s,]+/).filter(Boolean);
  const wrong = entries.filter(e => !proxyEntryValid(e, networkConfirmed));
  if (wrong.length)
    throw new Error(
      proxyErrorText(
        wrong,
        wrong.every(e => proxyEntryValid(e, true)),
      ),
    );
  return entries;
}

function proxyErrorText(wrong: string[], onlyToWide: boolean): string {
  const list = wrong.map(f => `«${f}»`).join(', ');
  if (onlyToWide)
    return (
      `TRUST_PROXY contains ${list}: a network of more than 8 addresses (IPv4 wider than /29, IPv6 wider than /120). ` +
      'Prefer the fixed address of the proxy; whoever really needs the network sets PROXY_NETWORK_CONFIRMED=1 ' +
      '(UPGRADE.md#runde-24).'
    );
  return (
    `TRUST_PROXY contains ${list}. Allowed are only the fixed address ` +
    'of your own reverse proxy (e.g. 172.28.73.10) or a small network (IPv4 from /29, IPv6 from /120; ' +
    'up to /16 or /64 only with PROXY_NETWORK_CONFIRMED=1), several separated by commas, or "false" without a proxy. ' +
    '"docker", "true" and hop counts no longer exist — see README.md and docs/SECURITY-DESIGN.md.'
  );
}

/** Without confirmation at most eight addresses, with it at most /16 or /64. */
function proxyEntryValid(entry: string, networkConfirmed = false): boolean {
  const [address, prefix, rest] = entry.split('/');
  if (rest !== undefined || !address) return false;
  const kind = net.isIP(address);
  if (!kind) return false;
  if (prefix === undefined) return true;
  if (!/^\d{1,3}$/.test(prefix)) return false;
  const p = Number(prefix);
  const [eng, wide, max] = kind === 4 ? [29, 16, 32] : [120, 64, 128];
  return p <= max && p >= (networkConfirmed ? wide : eng);
}

export const withoutV4Shell = (address: string) => address.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '');

function onlyLoopback(address: string): boolean {
  const a = withoutV4Shell(address);
  return a === '::1' || /^127\.\d+\.\d+\.\d+$/.test(a);
}

export function inDockerNetwork(address: string): boolean {
  const a = withoutV4Shell(address);
  const v4 = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(a);
  if (v4) return Number(v4[1]) === 172 && Number(v4[2]) >= 16 && Number(v4[2]) <= 31;
  const first = parseInt(a.toLowerCase().split(':')[0] || '0', 16);
  return a.includes(':') && first >= 0xfc00 && first <= 0xfdff;
}

/** The first address of a Docker network is its gateway: x.y.0.1 in Docker's own /16 networks, 172.28.73.1 in the
 * /24 of compose.yaml. An operator can give the gateway another address; then the container's default route names it. */
export function isDockerGateway(address: string, gateway = containerGateway()): boolean {
  const a = withoutV4Shell(address);
  if (a === gateway) return true;
  if (!inDockerNetwork(a)) return false;
  return a.includes(':') ? a.toLowerCase().split(':').pop() === '1' : a.endsWith('.1');
}

/** The default route out of this container, or null outside of one: there it is the home router, which may well be
 * the operator's reverse proxy. Parameters only for tests.
 * @internal */
export function containerGateway(
  inContainer = fs.existsSync('/.dockerenv') || fs.existsSync('/run/.containerenv'),
  readRoutes = () => fs.readFileSync('/proc/net/route', 'utf8'),
): string | null {
  if (!inContainer) return null;
  try {
    for (const line of readRoutes().split('\n').slice(1)) {
      const [, destination, hex] = line.trim().split(/\s+/);
      // The kernel prints the address as one little-endian number.
      if (destination === '00000000' && hex && /^[0-9A-F]{8}$/i.test(hex) && hex !== '00000000')
        return [...Buffer.from(hex, 'hex')].reverse().join('.');
    }
  } catch {
    // No such file outside Linux: the address pattern above still counts.
  }
  return null;
}

/** Everything that reaches a published port arrives from the gateway, so trusting it lets every client choose its own
 * address and slip past the locks per address. A wide network the operator confirmed includes it knowingly. */
export function trustsGateway(value: string | undefined, networkConfirmed: boolean, gateway: string | null): boolean {
  if (!gateway) return false;
  return (value ?? '')
    .split(/[\s,]+/)
    .filter(e => proxyEntryValid(e, networkConfirmed))
    .some(entry => {
      const [address = '', prefix] = entry.split('/');
      if (prefix === undefined) return withoutV4Shell(address) === gateway;
      if (networkConfirmed || net.isIP(address) !== 4) return false;
      const list = new net.BlockList();
      list.addSubnet(address, Number(prefix), 'ipv4');
      return list.check(gateway, 'ipv4');
    });
}
