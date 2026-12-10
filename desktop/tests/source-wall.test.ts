// source-wall.test.ts — the test of the ways out of a source's frame (host.md, H9), in a bare hidden Electron with a
// profile of its own (fixtures/wall-ways-main.ts). Every way (fixtures/ways.ts) is tried from a frame of its own, each
// naming itself, against targets on loopback only (an HTTP server, TCP listeners, UDP sockets, ports the OS picks):
// on an open session (the control), on the wall's session with no policy, and as shipped. The targets' logs are the
// truth, and the network's log for a name looked up (a name under .localhost, which nothing outside is asked). The
// control runs in an Electron of its own, without the wall's one setting for the whole app (wall.ts, NO_HINTS).
// A way the control doesn't show is "not shown either way", never "blocked". Nothing may leave the wall.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createSocket } from 'node:dgram';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createServer as createTcpServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { builtSite } from '../../build/built.mjs';
import { WAYS } from './fixtures/ways.ts';

const electron = fileURLToPath(new URL('../node_modules/electron/dist/electron.exe', import.meta.url));
const COLUMNS = ['control', 'shut', 'wall'];
/** What the control must show, or the test shows nothing: a request, a frame, a navigation, WebRTC, names looked up. */
const CONTROL = ['fetch', 'xhr', 'image-element', 'frame-address', 'location-assign', 'webrtc-turn-tcp', 'dns-prefetch', 'fetch-name'];

test('nothing leaves a source\'s frame by any way out, and the control shows the ways are real', {
  skip: process.platform !== 'win32' || !existsSync(electron), timeout: 300_000,
}, async (t) => {
  const temp = await mkdtemp(join(tmpdir(), 'shiori-source-wall-test-'));
  const seen = new Set<string>();
  const http = createServer((req, res) => { seen.add(req.url ?? ''); res.end(); });
  http.on('upgrade', (req, socket) => { seen.add(req.url ?? ''); socket.destroy(); });
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  const tcp: Record<string, number> = {}, udp: Record<string, number> = {};
  const listeners: Server[] = [], sockets: ReturnType<typeof createSocket>[] = [];
  for (const column of COLUMNS) {
    for (const way of WAYS) {
      const key = `${column}/${way.name}`;
      if (way.needs === 'tcp') {
        const listener = createTcpServer((socket) => { seen.add(key); socket.destroy(); });
        await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', resolve));
        listeners.push(listener);
        tcp[key] = (listener.address() as { port: number }).port;
      } else if (way.needs === 'udp') {
        const socket = createSocket('udp4', () => seen.add(key));
        await new Promise<void>((resolve) => socket.bind(0, '127.0.0.1', resolve));
        sockets.push(socket);
        udp[key] = socket.address().port;
      }
    }
  }

  // The control in an Electron of its own, as the wall's one setting is the whole app's.
  const run = (columns: string) => {
    const at = join(temp, columns.replace(',', '-'));
    const env: Record<string, string | undefined> = { ...process.env, SHIORI_TEST_PROFILE: at, SHIORI_TEST_RESULT: join(temp, `${columns}.json`),
      SHIORI_TEST_COLUMNS: columns, SHIORI_TEST_FRAME: join(builtSite(), 'source-frame'),
      SHIORI_TEST_TARGETS: JSON.stringify({ port: (http.address() as { port: number }).port, tcp, udp }) };
    delete env.ELECTRON_RUN_AS_NODE;
    return { result: env.SHIORI_TEST_RESULT!, child: spawn(electron, [fileURLToPath(new URL('./fixtures/wall-ways-main.ts', import.meta.url))], { env, windowsHide: true, stdio: 'ignore' }) };
  };
  const runs: ReturnType<typeof run>[] = [];
  try {
    runs.push(run('control'), run('shut,wall'));
    const deadline = Date.now() + 240_000;
    while (!runs.every((r) => existsSync(r.result)) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 200));
    let netLogs = '';
    for (const r of runs) {
      assert.ok(existsSync(r.result), 'the fixture writes its result');
      const result = JSON.parse(await readFile(r.result, 'utf8')) as { failed: string[]; shown: number; log: string };
      assert.deepEqual(result.failed, [], 'every frame opened');
      assert.equal(result.shown, 0, 'nothing shown');
      netLogs += await readFile(result.log, 'utf8');
    }

    const shows = (column: string, way: (typeof WAYS)[number]) => seen.has(`${column}/${way.name}`)
      || [...seen].some((path) => path.startsWith(`/w/${column}/${way.name}/`))
      || (way.looksUp === true && netLogs.includes(`${way.name}.${column}.localhost`));
    const rows = WAYS.map((way) => {
      const [control, shut, wall] = COLUMNS.map((column) => shows(column, way));
      const read = (out: boolean) => (out ? 'GETS OUT' : control ? 'blocked' : 'not shown either way');
      return { way: way.name, control: control ? 'gets out' : 'not shown', shut: read(shut!), wall: read(wall!), out: shut || wall };
    });
    t.diagnostic(`way | control | the session shut, no policy | as shipped`);
    for (const row of rows) t.diagnostic(`${row.way} | ${row.control} | ${row.shut} | ${row.wall}`);

    assert.deepEqual(rows.filter((row) => row.out).map((row) => row.way), [], 'nothing leaves the wall');
    assert.deepEqual(CONTROL.filter((way) => rows.find((row) => row.way === way)!.control !== 'gets out'), [], 'the control shows the ways are real');
  } finally {
    for (const r of runs) r.child.kill();
    http.closeAllConnections();
    http.close();
    for (const listener of listeners) listener.close();
    for (const socket of sockets) socket.close();
    const temporaryPath = relative(tmpdir(), temp);
    assert.ok(temporaryPath && !temporaryPath.startsWith('..') && !isAbsolute(temporaryPath));
    await rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
