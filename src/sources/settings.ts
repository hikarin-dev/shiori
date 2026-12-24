// settings.ts — what the person chose of each installed source's settings (requests.md, Settings), kept beside what is
// installed (repositories.ts): one file a source, `settings/<id>.json`, of the choices alone, so a setting never touched
// follows its default. A choice the version installed now has no place for counts as none.
//
// A `secret` is never in that file, nor in any answer: the host keeps it where it keeps keys (Secrets), and all that is
// said of one is whether there is one.
import { fitsKind } from './manifest.ts';
import type { Json, Manifest, Setting } from './types.ts';

export interface Secrets {
  has(id: string, setting: string): Promise<boolean>;
  /** Keeps `key` in place of any before; null: keeps none. */
  set(id: string, setting: string, key: string | null): Promise<void>;
}
/** A setting as Settings draws it, with what it stands at and what it goes back to; a secret's `value`: whether one is kept. */
export interface Shown { setting: Setting; value: Json; default: Json }

type Files = { read(path: string): Promise<Uint8Array | null>; write(path: string, bytes: Uint8Array): Promise<void>; remove(path: string): Promise<void> };
const SECRET_MOST = 1000;
const fileOf = (id: string) => `settings/${id}.json`;

// The languages a source's chapters are listed in, never chosen: the app's own, where the source has it.
const NEAR: Record<string, string> = { 'zh-cn': 'zh', 'zh-tw': 'zh-hk' };
function inLanguage(setting: Setting, language: string): Json | undefined {
  if (setting.id !== 'languages' || setting.kind !== 'many') return undefined;
  const mine = language.toLowerCase(), ids = (setting.options ?? []).map((o) => (typeof o === 'string' ? o : o.id));
  const found = [mine, NEAR[mine], mine.split('-')[0]].find((code) => code && ids.includes(code));
  return found ? [found] : undefined;
}

/** `language`: the app's. */
export function sourceSettings(o: { store: Files; secrets: Secrets; language(): string | Promise<string> }) {
  const chosen = async (id: string): Promise<Record<string, Json>> => {
    const bytes = await o.store.read(fileOf(id));
    try { return bytes ? JSON.parse(new TextDecoder().decode(bytes)) as Record<string, Json> : {}; } catch { return {}; }
  };
  const untouched = async (setting: Setting) => inLanguage(setting, await o.language()) ?? setting.default;
  /** What setting `setting` of source `id` stands at; undefined where nothing says. */
  const value = async (id: string, setting: Setting): Promise<Json | undefined> => {
    const was = (await chosen(id))[setting.id];
    return was !== undefined && fitsKind(setting, was) ? was : untouched(setting);
  };
  return {
    value,
    shown: (id: string, settings: Setting[]): Promise<Shown[]> => Promise.all(settings.map(async (setting) => (setting.kind === 'secret'
      ? { setting, value: await o.secrets.has(id, setting.id), default: false } : { setting, value: await value(id, setting) ?? null, default: await untouched(setting) ?? null }))),
    /** Keeps `values`, by setting, each in place of any before (null: back to its default, or no key). False, and nothing
     * kept, where one doesn't fit its setting. */
    async set(id: string, settings: Setting[], values: Record<string, Json>): Promise<boolean> {
      const secrets: [string, string | null][] = [], next = await chosen(id);
      for (const [name, value] of Object.entries(values)) {
        const setting = settings.find((s) => s.id === name);
        if (!setting) return false;
        if (setting.kind === 'secret') {
          const key = typeof value === 'string' ? value.trim() : null;
          // (It goes in a header or an address: one line of plain characters.)
          if (value !== null && !(key && key.length <= SECRET_MOST && /^[\x21-\x7e]+$/.test(key))) return false;
          secrets.push([name, key]);
        } else if (value === null) delete next[name];
        else if (fitsKind(setting, value)) next[name] = value;
        else return false;
      }
      for (const [name, key] of secrets) await o.secrets.set(id, name, key);
      if (Object.keys(next).length) await o.store.write(fileOf(id), new TextEncoder().encode(JSON.stringify(next)));
      else await o.store.remove(fileOf(id));
      return true;
    },
    /** Source `id` is uninstalled: nothing chosen of it stays, its keys included. */
    async forget(id: string, settings: Setting[]): Promise<void> {
      for (const s of settings) if (s.kind === 'secret') await o.secrets.set(id, s.id, null);
      await o.store.remove(fileOf(id));
    },
  };
}
/** The settings of a manifest's text. */
export const settingsOf = (manifest: Partial<Manifest> | null): Setting[] => (Array.isArray(manifest?.settings) ? manifest.settings : []);
