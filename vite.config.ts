import path from 'node:path';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { ROOT, servedModules, contentSecurityPolicy, firstPaint, siteFiles, sourceFrame, installedSources, devPages, routeDependencies } from './build/plugins.ts';

// What every page runs as it starts is one chunk ('start'). Left to itself the bundler splits it by
// which of the lazily loaded parts also use each piece, so a page's start fetched more files the more
// lazy parts the app had (6c's added six: the last of them came about 7 ms later on a hard load of the
// library), though every one of them loads at the start anyway. What the entry imports statically (the
// address's check) is a chunk of its own ('entry'); what the entry imports itself stays a chunk of its
// own each, so the entry runs them in its order (the notice store first, then the start-up modules and
// the app together). Worked out once a build, from the module graph.
const ENTRY = path.join(ROOT, 'src', 'main.tsx').split(path.sep).join('/');
type Info = { importedIds: readonly string[]; dynamicallyImportedIds: readonly string[] } | null;
let parts: { early: Set<string>; start: Set<string> } | null = null;
function startChunk(id: string, info: (id: string) => Info) {
  if (!parts) {
    // (The bundler writes a module's id with the drive's letter as it found it.)
    const entry = [ENTRY, ENTRY.replace(/^[a-z]:/, (d) => d.toUpperCase())].find((m) => info(m));
    const own = entry ? info(entry)!.importedIds : [], lazy = entry ? info(entry)!.dynamicallyImportedIds : [];
    const reach = (from: readonly string[]) => {
      const seen = new Set<string>(), queue = [...from];
      while (queue.length) {
        const next = queue.pop()!;
        if (seen.has(next)) continue;
        seen.add(next);
        queue.push(...(info(next)?.importedIds ?? []));
      }
      return seen;
    };
    const early = reach(own);
    parts = { early, start: new Set([...reach(lazy.flatMap((m) => info(m)?.importedIds ?? []))].filter((m) => !early.has(m) && !lazy.includes(m))) };
  }
  return parts.early.has(id) ? 'entry' : parts.start.has(id) ? 'start' : null;
}

// While developing, VITE_TRANSLATE_SERVER (in a .env.development.local) replaces the default translation server
// (app/js/translate-server.js). Only the dev server fills it in: a build never has it.
let devServerUrl = '';
const devTranslateServer: Plugin = {
  name: 'shiori:dev-translate-server', apply: 'serve', enforce: 'pre',
  configResolved: (c) => { devServerUrl = loadEnv(c.mode, ROOT, 'VITE_').VITE_TRANSLATE_SERVER || ''; },
  transform: (code, id) => (devServerUrl && id.endsWith('/app/js/translate-server.js')
    ? code.replace("DEV_TRANSLATE_SERVER = ''", `DEV_TRANSLATE_SERVER = ${JSON.stringify(devServerUrl)}`) : null),
};

export default defineConfig({
  // Relative, so the built site works at a domain's root and under a folder alike.
  base: './',
  publicDir: false,
  plugins: [servedModules(), devTranslateServer, react(), tailwindcss(), contentSecurityPolicy(), firstPaint(), siteFiles(), sourceFrame(), installedSources(), devPages()],
  resolve: {
    alias: {
      '@': path.join(ROOT, 'src'),
      '@lib': path.join(ROOT, 'app/js'),
    },
  },
  // Each checkout's own pre-bundled dependencies: a worktree shares the main checkout's node_modules (a junction),
  // and two dev servers writing one node_modules/.vite gave a page two copies of React.
  cacheDir: path.join(ROOT, '.vite-cache'),
  // The repo's root is the site's root, and it also holds folders that are no part of the site.
  optimizeDeps: { entries: ['index.html'] },
  server: {
    watch: { ignored: ['**/manga-image-translator/**', '**/desktop/**', '**/extension/**', '**/plans/**', '**/graphify-out/**', '**/dist/**'] },
  },
  build: {
    outDir: 'dist', emptyOutDir: true,
    // (The start's one chunk is over the 500 kB the bundler warns of, by design: it was that much in
    // several files before.)
    chunkSizeWarningLimit: 1024,
    // A route's chunk comes with the app's served modules it runs (build/plugins.ts).
    modulePreload: { resolveDependencies: routeDependencies },
    rolldownOptions: { output: { codeSplitting: { groups: [
      { debugName: 'entry', priority: 2, name: (id, ctx) => (startChunk(id, (m) => ctx.getModuleInfo(m)) === 'entry' ? 'entry' : null) },
      { debugName: 'start', priority: 1, name: (id, ctx) => (startChunk(id, (m) => ctx.getModuleInfo(m)) === 'start' ? 'start' : null) },
    ] } } },
  },
});
