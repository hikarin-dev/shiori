// hosts.ts — host patterns, and the addresses no source may ask (L1.1, L1.2).
//
// A pattern is a host name in lower case. It may start with `*.` for one or more whole labels in front, may
// hold one `*` inside a label for any run of letters, digits and hyphens, writes its last two labels in full,
// and may end with a port (`:8443`) or `:*` for any; with none it is 443 alone. Requests are https only.
// For a site that spreads its servers over numbered domains, the label before the last may hold one `#`, a
// number of one to three digits, beside at least three letters of its own: `*.cdn#.net` fits `a.cdn1.net`
// and `a.cdn27.net`, never `a.cdn.net` or `a.cdnx.net`.
import type { HostPattern, HostRule, Manifest } from './types.ts';

const LABEL = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const STARRED = /^[a-z0-9-]*\*[a-z0-9-]*$/;
const numbered = (label: string) => label.split('#').length === 2 && LABEL.test(label.replace('#', '0')) && (label.match(/[a-z]/g)?.length ?? 0) >= 3;

export interface Pattern { text: HostPattern; fits(host: string, port: string): boolean }

/** What is wrong with a pattern, in words, or null where it is well made. */
export function patternFault(text: unknown): string | null {
  if (typeof text !== 'string' || !text) return 'a pattern is text';
  if (text !== text.toLowerCase()) return 'a pattern is in lower case';
  const [host = '', port, ...rest] = text.split(':');
  if (rest.length || (port !== undefined && port !== '*' && !/^[1-9][0-9]{0,4}$/.test(port))) return 'a port is a number, or * for any';
  const labels = host.split('.');
  const lead = labels[0] === '*';
  const named = lead ? labels.slice(1) : labels;
  if (named.length < 2) return 'a pattern names at least two labels';
  if (/^[0-9.]+$/.test(named.join('.'))) return 'a pattern is a name, never a numeric address';
  if (named.filter((l) => l.includes('*')).length > 1 || named.some((l) => l.split('*').length > 2)) return 'one * inside a label at most';
  if (text.split('#').length > 2) return 'one # at most';
  for (const [i, label] of named.entries()) {
    const last = i >= named.length - 2;
    if (label.includes('#')) {
      if (i !== named.length - 2) return 'a # is for the label before the last';
      if (!numbered(label)) return 'a # stands beside at least three letters of its label';
      continue;
    }
    if (label.includes('*') ? last || !STARRED.test(label) : !LABEL.test(label)) {
      return last && label.includes('*') ? 'the last two labels are written in full' : `"${label}" is not a label`;
    }
  }
  return null;
}

/** A well-made pattern as a matcher. Throws on one that isn't (a manifest is checked before this is asked). */
export function pattern(text: HostPattern): Pattern {
  const fault = patternFault(text);
  if (fault) throw new Error(`host pattern "${text}": ${fault}`);
  const [host = '', port = '443'] = text.split(':');
  const lead = host.startsWith('*.');
  const body = (lead ? host.slice(2) : host).split('.')
    .map((label) => label.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace('*', '[a-z0-9-]*').replace('#', '[0-9]{1,3}')).join('\\.');
  const re = new RegExp(`^${lead ? '(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\\.)+' : ''}${body}$`);
  return { text, fits: (h, p) => (port === '*' || port === (p || '443')) && re.test(h) };
}

/** An address as the gate reads it: https, a host name, a port. Null for anything else. */
export function httpsAddress(address: unknown): URL | null {
  if (typeof address !== 'string') return null;
  let url: URL;
  try { url = new URL(address); } catch { return null; }
  return url.protocol === 'https:' && !url.username && !url.password && url.hostname ? url : null;
}

/** A name or a numeric address that is the machine itself, its network, or a link-local one (L1.2). */
export function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')
    || host.endsWith('.home.arpa') || !host.includes('.') && !host.includes(':') && !host.startsWith('[')) return true;
  if (host.startsWith('[')) {
    const v6 = host.slice(1, -1);
    if (v6 === '::' || v6 === '::1') return true;
    const mapped = /^::ffff:(?:(\d+\.\d+\.\d+\.\d+)|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/.exec(v6);
    if (mapped) {
      if (mapped[1]) return isPrivateHost(mapped[1]);
      const hi = parseInt(mapped[2]!, 16), lo = parseInt(mapped[3]!, 16);
      return isPrivateHost(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
    }
    const first = parseInt(v6.split(':')[0] || '0', 16);
    return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80;   // unique local, link-local
  }
  const v4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(host);
  if (!v4) return false;
  const [a, b] = [Number(v4[1]), Number(v4[2])];
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

export interface DeclaredHosts {
  /** The rule of the first declared host an address fits, or null: the address isn't one the source may ask. */
  ruleFor(url: URL): HostRule | null;
  fits(url: URL): boolean;
  /** Every pattern, as text. */
  patterns: HostPattern[];
}

/** A manifest's `hosts`, ready to ask. An entry that is only a pattern is a rule with nothing else in it. */
export function declaredHosts(hosts: Manifest['hosts']): DeclaredHosts {
  const rules = hosts.map((entry) => (typeof entry === 'string' ? { host: entry } : entry));
  const made = rules.map((rule) => ({ rule, match: pattern(rule.host) }));
  const ruleFor = (url: URL) => (url.protocol !== 'https:' || isPrivateHost(url.hostname) ? null
    : made.find(({ match }) => match.fits(url.hostname, url.port))?.rule ?? null);
  return { ruleFor, fits: (url) => ruleFor(url) !== null, patterns: rules.map((r) => r.host) };
}

/** Whether an address fits one of these patterns (a sign's `on`, a token's, a key's). */
export function fitsAny(patterns: HostPattern[], url: URL): boolean {
  return patterns.some((text) => pattern(text).fits(url.hostname, url.port));
}
