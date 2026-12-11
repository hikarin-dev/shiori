import test from 'node:test';
import assert from 'node:assert/strict';
import { declaredHosts, httpsAddress, isPrivateHost, pattern, patternFault } from '../hosts.ts';

test('S1.11 a pattern is a lower-case name with its last two labels written in full', () => {
  for (const good of ['example.org', 'api.example.org', '*.example.org', 'img*.example.org', 'a.*-cdn.example.org', 'example.org:8443', 'example.org:*']) {
    assert.equal(patternFault(good), null, good);
  }
  for (const bad of ['', 'Example.org', 'org', '*.org', 'example.*', '*.ex*mple.org', 'ex*mple.org', 'a.*.b*.example.org', 'i*g*.example.org',
    'example.org:0', 'example.org:abc', '10.0.0.1', 'exa_mple.org', '-a.example.org', 'https://example.org']) {
    assert.notEqual(patternFault(bad), null, bad);
  }
});

test('a pattern fits the hosts it says, and no other', () => {
  const fits = (p: string, host: string, port = '') => pattern(p).fits(host, port);
  assert.ok(fits('example.org', 'example.org'));
  assert.ok(!fits('example.org', 'a.example.org'));
  assert.ok(fits('*.example.org', 'a.example.org'));
  assert.ok(fits('*.example.org', 'a.b.example.org'));
  assert.ok(!fits('*.example.org', 'example.org'), 'never the bare name');
  assert.ok(!fits('*.example.org', 'evilexample.org'));
  assert.ok(fits('img*.example.org', 'img.example.org'), 'an empty run fits');
  assert.ok(fits('img*.example.org', 'img12.example.org'));
  assert.ok(!fits('img*.example.org', 'img.a.example.org'), 'a * stays inside its label');
  assert.ok(!fits('example.org', 'example.org', '8443'), 'with no port it is 443 alone');
  assert.ok(fits('example.org:8443', 'example.org', '8443'));
  assert.ok(fits('example.org:*', 'example.org', '6100'));
  assert.ok(fits('example.org:*', 'example.org'));
});

test('S1.11 a site\'s numbered domains: one # in the label before the last, a number of one to three digits', () => {
  for (const good of ['cdn#.net', '*.cdn#.net', 'img.cdn#.net:*', 'my-cdn#.net', 'cdn#x.net', '#cdn.net']) assert.equal(patternFault(good), null, good);
  for (const bad of ['cdn#.n#t', 'a#.net', 'ab#.net', '1#2.net', 'cdn##.net', 'cdn#.cdn#.net', 'cdn.n#t', 'a#b.cdn.net', '*.cdn#*.net', 'cdn#-.net', '-cdn#.net']) {
    assert.notEqual(patternFault(bad), null, bad);
  }
  const fits = (p: string, host: string) => pattern(p).fits(host, '');
  for (const host of ['a.cdn1.net', 'b.c.cdn2.net', 'a.cdn27.net', 'a.cdn999.net']) assert.ok(fits('*.cdn#.net', host), host);
  for (const host of ['a.cdn.net', 'a.cdnx.net', 'a.cdn1000.net', 'a.cdn1.org', 'cdn1.net', 'a.xcdn1.net', 'a.cdn1x.net']) assert.ok(!fits('*.cdn#.net', host), host);
});

test('L1.2 a private, loopback or link-local address is never asked', () => {
  for (const host of ['localhost', 'a.localhost', 'printer.local', 'printer.home.arpa', 'box.internal', 'intranet', '127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1',
    '169.254.1.1', '100.64.0.1', '0.0.0.0', '[::1]', '[::]', '[fc00::1]', '[fd12:3456::1]', '[fe80::1]', '[::ffff:127.0.0.1]', '[::ffff:7f00:1]']) {
    assert.ok(isPrivateHost(host), host);
  }
  for (const host of ['example.org', '8.8.8.8', '172.32.0.1', '[2606:4700::1]']) assert.ok(!isPrivateHost(host), host);
});

test('L1.1 only https addresses on declared hosts have a rule', () => {
  const hosts = declaredHosts(['example.org', { host: '*.example.net', referer: 'https://example.org/' }]);
  assert.deepEqual(hosts.ruleFor(new URL('https://example.org/a')), { host: 'example.org' });
  assert.equal(hosts.ruleFor(new URL('https://a.example.net/x'))?.referer, 'https://example.org/');
  assert.equal(hosts.ruleFor(new URL('http://example.org/a')), null);
  assert.equal(hosts.ruleFor(new URL('https://other.example/')), null);
  assert.equal(httpsAddress('https://user:pw@example.org/'), null);
  assert.equal(httpsAddress('example.org'), null);
  assert.equal(httpsAddress(5), null);
});
