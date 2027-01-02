// identity.js — what a page of the website knows this computer by when it connects from another device
// (rtc.js): a certificate made here once and kept, whose fingerprint the page is handed by the
// connecting link and holds the connection to, and the key that link carries. Nobody has to have issued
// the certificate, or to trust it but that page.
import fs from 'node:fs';
import crypto from 'node:crypto';

const der = (tag, ...parts) => {
  const body = Buffer.concat(parts.map((p) => Buffer.from(p))), n = body.length;
  return Buffer.concat([Buffer.from([tag, ...(n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255])]), body]);
};
const SEQUENCE = 0x30, SET = 0x31, INTEGER = 0x02, BITS = 0x03, TEXT = 0x0c, UTC_TIME = 0x17, TIME = 0x18;
const ECDSA_SHA256 = der(SEQUENCE, Buffer.from('06082a8648ce3d040302', 'hex'));
const COMMON_NAME = Buffer.from('0603550403', 'hex');

// A certificate signed by its own key (X.509 v3, P-256): Node makes keys, but no certificates.
function makeCertificate() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const name = der(SEQUENCE, der(SET, der(SEQUENCE, COMMON_NAME, der(TEXT, 'Shiori'))));
  const serial = crypto.randomBytes(16);
  serial[0] = (serial[0] & 0x7f) | 0x40;   // (positive, its first byte not zero)
  const body = der(SEQUENCE, der(0xa0, der(INTEGER, [2])), der(INTEGER, serial), ECDSA_SHA256, name,
    der(SEQUENCE, der(UTC_TIME, '250101000000Z'), der(TIME, '20991231235959Z')), name, publicKey.export({ type: 'spki', format: 'der' }));
  const cert = der(SEQUENCE, body, ECDSA_SHA256, der(BITS, [0], crypto.sign('sha256', body, privateKey)));
  return { privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    certificate: `-----BEGIN CERTIFICATE-----\n${cert.toString('base64').replace(/.{1,64}/g, '$&\n')}-----END CERTIFICATE-----\n` };
}

// { privateKey, certificate, linkKey, fingerprint }: kept in `file`, made the first time (and again when
// what is there can't be read: the devices connected then need the link again).
export function identityIn(file) {
  let kept = null;
  try {
    kept = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (typeof kept.linkKey !== 'string' || !new crypto.X509Certificate(kept.certificate).checkPrivateKey(crypto.createPrivateKey(kept.privateKey))) kept = null;
  } catch { kept = null; }
  if (!kept) {
    kept = { ...makeCertificate(), linkKey: crypto.randomBytes(24).toString('base64url') };
    fs.writeFileSync(file, JSON.stringify(kept));
  }
  return { ...kept, fingerprint: crypto.createHash('sha256').update(new crypto.X509Certificate(kept.certificate).raw).digest('base64url') };
}
