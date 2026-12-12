// source-keys.test.ts — the keys people enter for installed sources (source-library/keys.ts): kept encrypted, one
// file a source's setting, read back as entered, never in plain text, nothing kept where the system can't encrypt,
// and a source's keys removed together. A stand-in encrypts here; the key is a made-up one.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { forgetKeys, hasKey, keyFile, sourceKeys, type Crypt } from '../source-library/keys.ts';

const scratch = mkdtempSync(join(tmpdir(), 'shiori-source-keys-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
let n = 0;
const folder = () => join(scratch, String(++n));
// A stand-in for the system's store: the text turned round and shifted, so the plain key is never the file.
const crypt = (available = true): Crypt => ({
  isEncryptionAvailable: () => available,
  encryptString: (text) => Buffer.from([...Buffer.from(text, 'utf8').reverse()].map((b) => b ^ 0x5a)),
  decryptString: (data) => Buffer.from([...data].map((b) => b ^ 0x5a)).reverse().toString('utf8'),
});
const KEY = 'made-up-key-0123456789';

test('a key is kept encrypted and read back as entered', async () => {
  const dir = folder();
  const keys = sourceKeys(dir, crypt());
  assert.equal(hasKey(dir, 'example.org', 'key'), false);
  assert.equal(await keys.get('example.org', 'key'), undefined);
  await keys.set('example.org', 'key', KEY);
  assert.equal(hasKey(dir, 'example.org', 'key'), true);
  assert.equal(await keys.get('example.org', 'key'), KEY);
  assert.ok(!readFileSync(keyFile(dir, 'example.org', 'key')).toString('latin1').includes(KEY), 'never in plain text');
  assert.deepEqual(readdirSync(join(dir, 'example.org')), ['key.key'], 'nothing beside it');
  await keys.set('example.org', 'key', 'another-made-up-key');
  assert.equal(await keys.get('example.org', 'key'), 'another-made-up-key', 'entered again, it replaces the one before');
  assert.equal(await keys.get('example.org', 'other'), undefined, 'by the setting it was entered for');
  assert.equal(await keys.get('other.org', 'key'), undefined, 'and by its source');
});

test('nothing is kept where the system can\'t encrypt, and a key that can\'t be read here is none', async () => {
  const dir = folder();
  await assert.rejects(sourceKeys(dir, crypt(false)).set('example.org', 'key', KEY), /can't encrypt/);
  assert.equal(hasKey(dir, 'example.org', 'key'), false);
  await assert.rejects(sourceKeys(dir, crypt()).set('example.org', 'key', ''), /no key/);
  const unreadable = sourceKeys(dir, { ...crypt(), decryptString: () => { throw new Error('another user\'s'); } });
  await sourceKeys(dir, crypt()).set('example.org', 'key', KEY);
  assert.equal(await unreadable.get('example.org', 'key'), undefined);
});

test('a source\'s keys are removed together, and only by a name a manifest can have', async () => {
  const dir = folder();
  const keys = sourceKeys(dir, crypt());
  await keys.set('example.org', 'key', KEY);
  await keys.set('example.org', 'token', KEY);
  await keys.set('other.org', 'key', KEY);
  assert.equal(forgetKeys(dir, 'example.org'), true);
  assert.equal(hasKey(dir, 'example.org', 'key'), false);
  assert.equal(hasKey(dir, 'example.org', 'token'), false);
  assert.equal(hasKey(dir, 'other.org', 'key'), true, 'another source\'s stays');
  assert.equal(forgetKeys(dir, 'example.org'), false, 'none left');
  writeFileSync(join(scratch, 'outside.key'), 'x');
  assert.equal(forgetKeys(dir, '..'), false);
  assert.throws(() => keyFile(dir, '../x', 'key'));
  assert.throws(() => keyFile(dir, 'example.org', '../key'));
  assert.equal(readFileSync(join(scratch, 'outside.key'), 'utf8'), 'x');
});
