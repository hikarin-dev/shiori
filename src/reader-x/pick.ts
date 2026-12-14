// reader-x/pick.ts — which engine draws the reader: the current one (app/js/reader.js), or engine X where the
// person turned on "Experimental reader engine" (Settings → Reader, or the reader's own settings; this device
// only, off by default). Both take the same hosts and the same frame. Engine X hands a gallery or a control it
// can't do yet to the current engine (`handOff`), and the switch in reader settings changes engine in place:
// the engine running stops (it saves the place, and the address keeps the page), the frame is drawn again as
// new, and the other starts on the same page.
import { startReader } from '@lib/reader.js';
import { applyTranslations } from '@lib/i18n.js';
import * as platform from '@lib/platform.js';
import type { SettingsHost, SettingsValues, SettingsActions } from '@/routes/reader/settings-store';
import { FRAME } from '@/routes/reader/frame';
import { startReaderX, type Hosts } from './engine';

export const ENGINE_X_KEY = 'readerEngineX';
export const engineXOn = () => { try { return localStorage.getItem(`shiori:${ENGINE_X_KEY}`) === 'true'; } catch { return false; } };

export function startEngine(hosts: Hosts, frame: HTMLElement): { stop(): void } {
  let running: { stop(): void } | null = null;
  let x = false, stopped = false, replay: (() => void) | null = null;

  // Reader settings as either engine hands them, with the switch added.
  const settings: SettingsHost = {
    ...hosts.settings,
    show(values, actions) { hosts.settings.show(withSwitch(values), withAction(actions)); },
    update(values) { hosts.settings.update(withSwitch(values)); },
  };
  const withSwitch = (v: SettingsValues): SettingsValues => ({ ...v, engineX: x });
  const withAction = (a: SettingsActions): SettingsActions => ({ ...a, engineX: (on: boolean) => { platform.kv.set({ [ENGINE_X_KEY]: on }); if (on !== x) swap(on, null); } });

  function begin(useX: boolean) {
    x = useX;
    const own = { ...hosts, settings };
    let handed = false;
    // (later, never within the start: the engine handing over is the one running by then)
    const handOff = (_why: string, again?: () => void) => { if (!handed) { handed = true; setTimeout(() => { if (!stopped) swap(false, again || null); }); } };
    running = x ? startReaderX(own, handOff) : startReader(own);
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
  begin(engineXOn());
  return { stop() { stopped = true; running?.stop(); running = null; } };
}
