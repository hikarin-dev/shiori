// reader-x/pick.ts — which engine draws the reader: the current one (app/js/reader.js), or engine X where the
// person turned on "Experimental reader engine" (Settings → Reader, or the reader's own settings; this device
// only, off by default). It is developer mode's: without that the current one draws, whatever was turned on.
// Both take the same hosts and the same frame. Engine X hands a gallery or a control it can't do yet to the
// current engine (`handOff`), and the switch in reader settings changes engine in place: the engine running
// stops (it saves the place, and the address keeps the page), the frame is drawn again as new, and the other
// starts on the same page.
import { startReader } from '@lib/reader.js';
import { applyTranslations } from '@lib/i18n.js';
import * as platform from '@lib/platform.js';
import { devMode } from '@lib/dev-mode.js';
import type { SettingsHost, SettingsValues, SettingsActions } from '@/routes/reader/settings-store';
import { FRAME } from '@/routes/reader/frame';
import type { Hosts } from './engine';
import { setStatsHost } from '@lib/reader-stats.js';
import { showStats, statsOpen, statsShown, setStat, clearStats } from './stats';
import { t } from '@lib/i18n.js';
import { GPU_KEY, RAM_KEY } from './budget';

export const ENGINE_X_KEY = 'readerEngineX';
export const engineXOn = () => { try { return devMode() && localStorage.getItem(`shiori:${ENGINE_X_KEY}`) === 'true'; } catch { return false; } };

const ADVANCED = { threads: 'readerEngineXThreads', gpu: GPU_KEY, ram: RAM_KEY } as const;
const advanced = () => {
  const read = (key: string) => { const n = Number(localStorage.getItem(`shiori:${key}`)); return Number.isInteger(n) && n > 0 ? String(n) : 'auto'; };
  return { threads: read(ADVANCED.threads), gpu: read(ADVANCED.gpu), ram: read(ADVANCED.ram) };
};

export function startEngine(hosts: Hosts, frame: HTMLElement): { stop(): void } {
  let running: { stop(): void } | null = null;
  let x = false, stopped = false, replay: (() => void) | null = null, why = '';

  // Stats for nerds: the page menu's item and the Y key, while the experimental engine is turned on.
  const statsChanged = () => window.dispatchEvent(new Event('rx-stats'));
  const toggleStats = () => { showStats(!statsOpen(), () => { showStats(false, () => {}); statsChanged(); }); labelEngine(); statsChanged(); };
  const labelEngine = () => { if (!x) clearStats(); setStat('engine', x ? t('stats.engine_x') : why ? t('stats.engine_own_why', { why }) : t('stats.engine_own')); };
  const dropHost = setStatsHost({ offered: engineXOn, toggle: toggleStats });
  const onKey = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || (e.key !== 'y' && e.key !== 'Y') || !engineXOn()) return;
    const el = e.target as HTMLElement | null;
    if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
    e.preventDefault();
    toggleStats();
  };
  document.addEventListener('keydown', onKey);

  // Reader settings as either engine hands them, with the switch added.
  const settings: SettingsHost = {
    ...hosts.settings,
    show(values, actions) { hosts.settings.show(withSwitch(values), withAction(actions)); },
    update(values) { hosts.settings.update(withSwitch(values)); },
  };
  // (the setting, not the engine running: one handed over to the current engine is still turned on)
  // (and its advanced settings: taken the next time a gallery opens)
  let lastValues: SettingsValues | null = null;
  const withSwitch = (v: SettingsValues): SettingsValues => (lastValues = { ...v, engineX: engineXOn(), engineXAdvanced: advanced() });
  const withAction = (a: SettingsActions): SettingsActions => ({ ...a,
    engineX: (on: boolean) => { platform.kv.set({ [ENGINE_X_KEY]: on }); if (on !== x) swap(on, null); },
    engineXAdvanced: (key, value) => { platform.kv.set({ [ADVANCED[key]]: value === 'auto' ? null : Number(value) }); if (lastValues) hosts.settings.update(withSwitch(lastValues)); } });

  function begin(useX: boolean) {
    x = useX;
    const own = { ...hosts, settings };
    let handed = false;
    // (later, never within the start: the engine handing over is the one running by then)
    const handOff = (reason: string, again?: () => void) => { if (!handed) { handed = true; why = reason; setTimeout(() => { if (!stopped) swap(false, again || null); }); } };
    if (x) why = '';
    // (a view turned on or off under engine X: it starts again in the view, on the same page)
    // (the frame's loading screen, new with it, lets presses through meanwhile: a second view pressed as the first
    // comes is taken, as the current engine takes it at once)
    const restart = () => setTimeout(() => {
      if (stopped) return;
      swap(true, null);
      const ls = document.getElementById('loadingScreen');
      if (ls) ls.style.pointerEvents = 'none';
    });
    if (!x) running = startReader(own);
    else {
      // Keep the optional renderer out of the default reader's startup and offline install.
      let cancelled = false;
      running = { stop() { cancelled = true; } };
      void import('./engine').then(({ startReaderX }) => {
        if (!cancelled) running = startReaderX(own, handOff, restart);
      }).catch(() => { if (!cancelled) handOff('failed to load the renderer'); });
    }
    labelEngine();
    if (replay && !x) {
      const again = replay;
      replay = null;
      // pressed again once the current engine shows its first page
      const t0 = performance.now();
      const wait = () => {
        if (stopped) return;
        if ((document.getElementById('loadingScreen')?.style.display === 'none') || performance.now() - t0 > 8000) again();
        else setTimeout(wait, 50);
      };
      setTimeout(wait, 50);
    }
  }
  function swap(useX: boolean, again: (() => void) | null) {
    running?.stop();
    running = null;
    frame.innerHTML = FRAME.__html;   // a frame as new for the engine starting
    applyTranslations(frame as unknown as Document);
    replay = again;
    begin(useX);
  }
  if (engineXOn() && statsShown()) showStats(true, () => { showStats(false, () => {}); statsChanged(); });
  begin(engineXOn());
  return { stop() {
    stopped = true; running?.stop(); running = null;
    document.removeEventListener('keydown', onKey); dropHost();
    if (statsOpen()) { showStats(false, () => {}); try { localStorage.setItem('shiori:readerStats', 'true'); } catch {} }
  } };
}
