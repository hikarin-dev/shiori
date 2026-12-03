// start.mjs — Shiori Desktop run from this checkout (`npm start`, once the site is built). A terminal or
// runner that is itself built on Electron hands ELECTRON_RUN_AS_NODE on to what it starts, and under it
// Electron runs as plain Node, where main.js can't load (even an empty value does it: it has to be gone).
// It is taken out here, so the app starts whatever started this. Arguments are passed on to Electron.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const electron = createRequire(import.meta.url)('electron');   // outside Electron, the path of its program
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
spawn(electron, ['.', ...process.argv.slice(2)], { cwd: desktop, env, stdio: 'inherit' })
  .on('exit', (code) => process.exit(code ?? 1));
