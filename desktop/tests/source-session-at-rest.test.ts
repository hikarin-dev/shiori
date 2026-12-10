// source-session-at-rest.test.ts — what a signed-in session leaves on disk (host.md H2: secrets kept where the host
// keeps secrets). A cookie with a value made for this run is set on a persistent session in a profile of its own and
// written out (fixtures/session-at-rest-main.ts); then every file of the profile is searched for that value as it was
// set. The cookie's name is found, so the search reads what the session wrote.
//
// Cookies are kept encrypted by the operating system only in the built program, whose cookie-encryption fuse the build
// sets (package.json, build.electronFuses; package.test.mjs keeps it there); the development program keeps them as
// set. So the test runs on the program SHIORI_TEST_ELECTRON names: a copy of the development one with that fuse on.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const electron = process.env.SHIORI_TEST_ELECTRON;

// Every file under `dir` that holds `text`, as UTF-8 or as UTF-16.
async function holding(dir: string, text: string): Promise<string[]> {
  const found: string[] = [];
  const wanted = [Buffer.from(text, 'utf8'), Buffer.from(text, 'utf16le')];
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    const bytes = await readFile(path).catch(() => null);
    if (bytes && wanted.some((w) => bytes.includes(w))) found.push(relative(dir, path));
  }
  return found;
}

test('a cookie of the sources\' session at rest: its value is not in the profile\'s files as it was set', {
  skip: process.platform !== 'win32' ? 'Windows only'
    : !electron || !existsSync(electron) ? 'SHIORI_TEST_ELECTRON names no Electron program with its cookie-encryption fuse on' : false,
  timeout: 60_000,
}, async (t) => {
  const temp = await mkdtemp(join(tmpdir(), 'shiori-session-at-rest-test-'));
  const name = `at-rest-${randomBytes(6).toString('hex')}`, value = randomBytes(24).toString('hex');
  let child: ChildProcess | undefined;
  try {
    const profile = join(temp, 'profile'), resultPath = join(temp, 'result.json');
    const env: Record<string, string | undefined> = { ...process.env, SHIORI_TEST_PROFILE: profile, SHIORI_TEST_RESULT: resultPath,
      SHIORI_TEST_NAME: name, SHIORI_TEST_VALUE: value };
    delete env.ELECTRON_RUN_AS_NODE;
    child = spawn(electron!, [fileURLToPath(new URL('./fixtures/session-at-rest-main.ts', import.meta.url))], { env, windowsHide: true, stdio: 'ignore' });
    const exited = new Promise((resolve) => child!.once('exit', resolve));
    const deadline = Date.now() + 45_000;
    while (!existsSync(resultPath) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 100));
    assert.ok(existsSync(resultPath), 'the fixture writes its result');
    const r = JSON.parse(await readFile(resultPath, 'utf8'));
    assert.equal(r.error, undefined);
    assert.deepEqual(r.set, [value], 'the cookie was set');
    await exited;

    assert.ok((await holding(profile, name)).length > 0, 'the session wrote the cookie to the profile');
    const plain = await holding(profile, value);
    t.diagnostic(`the value as set, found in: ${plain.join(', ') || 'none'}`);
    assert.deepEqual(plain, [], 'no file holds the value as it was set');
  } finally {
    child?.kill();
    const temporaryPath = relative(tmpdir(), temp);
    assert.ok(temporaryPath && !temporaryPath.startsWith('..') && !isAbsolute(temporaryPath));
    await rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
