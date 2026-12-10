// session-at-rest-main.ts — a bare, hidden Electron for source-session-at-rest.test.ts: a cookie with the value the
// test names set on a persistent session in a profile of its own, prepared as the sources' session is, and written
// to disk; the profile is left as the session left it, for the test to read. Writes SHIORI_TEST_RESULT when done.
import { app, session } from 'electron';
import { writeFile } from 'node:fs/promises';
import { prepareSession } from '../../source-sign-in.js';

const env = (name: string) => process.env[name]!;
app.setPath('userData', env('SHIORI_TEST_PROFILE'));

app.whenReady().then(async () => {
  let result: Record<string, unknown>;
  try {
    const sources = session.fromPartition('persist:sources');
    prepareSession(sources);
    await sources.cookies.set({ url: 'https://www.example.org/', name: env('SHIORI_TEST_NAME'), value: env('SHIORI_TEST_VALUE'),
      secure: true, httpOnly: true, expirationDate: Math.floor(Date.now() / 1000) + 86_400 });
    await sources.cookies.flushStore();
    result = { set: (await sources.cookies.get({ name: env('SHIORI_TEST_NAME') })).map((c) => c.value) };
  } catch (e) {
    result = { error: String((e as Error)?.stack ?? e) };
  }
  await writeFile(env('SHIORI_TEST_RESULT'), JSON.stringify(result));
  app.exit(0);
});
