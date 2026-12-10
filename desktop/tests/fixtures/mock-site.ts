// mock-site.ts — a stand-in site over https on loopback, for a test whose pages must be the site's own (a page's
// cookies, its origin): a certificate made here for the names set aside for examples, signed by its own key and
// trusted by the test's own session alone (its main script says so), and a server that answers by path.
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { createServer, type Server } from 'node:https';
import type { IncomingMessage, ServerResponse } from 'node:http';

// DER, as much of it as one certificate needs.
const length = (n: number) => (n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255]);
const tlv = (tag: number, ...parts: Buffer[]) => { const body = Buffer.concat(parts); return Buffer.concat([Buffer.from([tag, ...length(body.length)]), body]); };
const seq = (...parts: Buffer[]) => tlv(0x30, ...parts);
const oid = (text: string) => {
  const [a, b, ...rest] = text.split('.').map(Number);
  const bytes = [a! * 40 + b!];
  for (const arc of rest) {
    const out = [arc & 127];
    for (let n = arc >> 7; n; n >>= 7) out.unshift((n & 127) | 128);
    bytes.push(...out);
  }
  return tlv(0x06, Buffer.from(bytes));
};
const utf8 = (text: string) => tlv(0x0c, Buffer.from(text));
const time = (date: Date) => tlv(0x17, Buffer.from(`${date.toISOString().slice(2, 19).replace(/[-:T]/g, '')}Z`));
const name = (common: string) => seq(tlv(0x31, seq(oid('2.5.4.3'), utf8(common))));

/** A key and a certificate for `names`, signed by that key, good for a day either side of now. */
export function certificate(names: string[]): { key: string; cert: string } {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const algorithm = seq(oid('1.2.840.10045.4.3.2'));
  const now = Date.now();
  const san = seq(oid('2.5.29.17'), tlv(0x04, seq(...names.map((n) => tlv(0x82, Buffer.from(n))))));
  const serial = createHash('sha256').update(String(now)).digest().subarray(0, 8);
  serial[0] = (serial[0]! & 0x7f) | 0x01;   // positive, with no byte of padding
  const tbs = seq(
    tlv(0xa0, tlv(0x02, Buffer.from([2]))),
    tlv(0x02, serial),
    algorithm, name(names[0]!), seq(time(new Date(now - 86_400_000)), time(new Date(now + 86_400_000))), name(names[0]!),
    publicKey.export({ type: 'spki', format: 'der' }),
    tlv(0xa3, seq(san)),
  );
  const der = seq(tbs, algorithm, tlv(0x03, Buffer.from([0]), sign('sha256', tbs, privateKey)));
  return {
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
    cert: `-----BEGIN CERTIFICATE-----\n${der.toString('base64').match(/.{1,64}/g)!.join('\n')}\n-----END CERTIFICATE-----\n`,
  };
}

/** The stand-in site on a free port of loopback, answering every request by `answer`. */
export async function mockSite(answer: (req: IncomingMessage, res: ServerResponse) => void): Promise<{ server: Server; port: number }> {
  const server = createServer(certificate(['example.org', '*.example.org', '*.example.net']), answer);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, port: (server.address() as { port: number }).port };
}
