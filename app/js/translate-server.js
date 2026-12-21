// translate-server.js — where translation runs: Shiori Translate. Its address is the one used when
// the settings hold none. A server of one's own (an address and an access token typed in Settings)
// is offered in developer mode only (app/js/dev-mode.js); otherwise linking an account is how
// translation is set up.

// While developing (npm run dev), VITE_TRANSLATE_SERVER (a .env.development.local at the repo's root, or the
// dev server's environment) is filled in here by vite.config.ts: it replaces the default and counts as set up
// (translate.js hasConfiguredServer). A build never has it.
export const DEV_TRANSLATE_SERVER = '';
export const TRANSLATE_SERVER = DEV_TRANSLATE_SERVER || 'https://translate.shiori.cc';
