// browse-accounts.js — who is signed in to the sources whose sites have accounts (the built-in ones, and those installed
// in the desktop app that sign in in its window), where this window can sign in to them (platform.js sourceSignIn: a
// window of the desktop app; nowhere else). What a site last said is kept in
// the app's own storage (kv 'sourceAccounts': { <source id>: { name } }, a source no one is signed in to absent), so
// Settings shows it without asking every site: a site is asked who is signed in (the engine's account(id)) when a
// sign-in window closes, and, when Settings shows the lines, again for the sources kept as signed in only (one that
// now answers no one is signed out). Signing out removes the site's cookies and what is kept.
import { kv as platformKv, sourceSignIn } from './platform.js';
import { account as engineAccount, all as engineAll } from './browse.js';
import { installed as sideInstalled } from './browse-installed.js';

const KEY = 'sourceAccounts';

// `ready()`: settles once the installed sources' first word is in (none: at once), so a source of theirs kept as
// signed in isn't taken for one no longer offered before they are listed.
export function createAccounts({ kv, account, sources, sign, ready = async () => {} }) {
  const heard = new Set();
  const kept = async () => (await kv.get(KEY))[KEY] || {};
  const tell = () => { for (const cb of [...heard]) { try { cb(); } catch {} } };
  // Changes what is kept, one change after another (each reads what the last one wrote): `answers` { id: who | null }.
  let writing = Promise.resolve();
  function keep(answers) {
    writing = writing.then(async () => {
      const all = { ...(await kept()) };
      for (const [id, who] of Object.entries(answers)) {
        if (who) all[id] = { name: String(who.name ?? '') }; else delete all[id];
      }
      kv.set({ [KEY]: all });
      tell();
    });
    return writing;
  }
  return {
    // Whether this window can sign in at all.
    offered: !!sign,
    // The sources with accounts, each with who is kept as signed in: [{ id, name, account: { name } | null }].
    async list() {
      if (!sign) return [];
      const all = await kept();
      return sources().filter((s) => s.signIn).map((s) => ({ id: s.id, name: s.name, account: all[s.id] ?? null }));
    },
    // Asks again the sources kept as signed in (and only those); a site that can't be reached keeps what it said.
    async refresh() {
      if (!sign) return;
      await ready();
      const all = await kept(), offered = new Set(sources().filter((s) => s.signIn).map((s) => s.id));
      const answers = {};
      await Promise.all(Object.keys(all).map(async (id) => {
        if (!offered.has(id)) { answers[id] = null; return; }
        try { answers[id] = await account(id); } catch { /* unreachable: kept as it was */ }
      }));
      if (Object.keys(answers).length) await keep(answers);
    },
    // Opens the source's sign-in window; once it is closed, asks the site who is signed in. Resolves that answer.
    async signIn(id) {
      if (!sign) throw new Error('no sign-in here');
      await sign.signIn(id);
      let who;
      try { who = await account(id); } catch { return (await kept())[id] ?? null; }
      await keep({ [id]: who });
      return who;
    },
    async signOut(id) {
      if (!sign) throw new Error('no sign-in here');
      await sign.signOut(id);
      await keep({ [id]: null });
    },
    // Told whenever what is kept changes, here or in another window. Returns what stops it.
    watch(cb) {
      heard.add(cb);
      const off = kv.watch?.((key) => { if (key === KEY || key === null) cb(); }) ?? (() => {});
      return () => { heard.delete(cb); off(); };
    },
  };
}

export const accounts = createAccounts({ kv: platformKv, account: engineAccount, sources: engineAll, sign: sourceSignIn,
  ready: async () => { await sideInstalled?.heard(); } });
