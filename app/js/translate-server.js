// translate-server.js — where translation runs: Shiori Translate. Its address is the one used when
// the settings hold none. A server of one's own (an address and an access token typed in Settings)
// is closed for now: CUSTOM_SERVER is the one switch that offers those fields again, and while it
// is off linking an account is how translation is set up.

// While developing (npm run dev), VITE_TRANSLATE_SERVER in a .env.development.local at the repo's root
// replaces this default (vite.config.ts); a build never reads it.
export const TRANSLATE_SERVER = 'https://translate.shiori.cc';
export const CUSTOM_SERVER = false;
