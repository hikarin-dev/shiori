// addresses.ts — what the address of a repository a person wrote means: where its index may be, and its name. Kept with
// the hosts and handed to the installer (src/sources/repositories.ts), as the app's own code knows no site.
const INDEX = 'index.json';

/**
 * Where the index of the repository a person wrote may be, in the order to try: the address itself where it is a
 * `.json`; for a repository on GitHub, its `repo` branch, then its default one (or the branch the address names); else
 * `index.json` under the address. Empty where it isn't an https address.
 */
export function indexAddresses(text: string): string[] {
  const written = text.trim();
  const url = URL.parse(/^[a-z][a-z0-9+.-]*:/i.test(written) ? written : `https://${written}`);
  if (!url || url.protocol !== 'https:' || url.username || url.password || !url.hostname.includes('.')) return [];
  url.hash = '';
  const parts = url.pathname.split('/').filter(Boolean);
  if (/^(www\.)?github\.com$/.test(url.hostname) && parts.length >= 2) {
    const [owner, repo, kind, ...rest] = parts as [string, string, ...string[]];
    const raw = (path: string) => `https://raw.githubusercontent.com/${owner}/${repo.replace(/\.git$/, '')}/${path}`;
    if ((kind === 'blob' || kind === 'raw') && url.pathname.endsWith('.json')) return [raw(rest.join('/'))];
    if (kind === 'tree' && rest.length) return [raw(`${rest.join('/')}/${INDEX}`)];
    return [raw(`repo/${INDEX}`), raw(`HEAD/${INDEX}`)];
  }
  if (url.pathname.endsWith('.json')) return [url.href];
  return [new URL(INDEX, `${url.origin}${url.pathname.replace(/\/*$/, '/')}`).href];
}

/** A repository's name, from its index's address: the owner's and the repository's on GitHub, else the site and folder. */
export function nameOf(url: string): string {
  const { hostname, pathname } = new URL(url);
  const parts = pathname.split('/').filter(Boolean);
  return hostname === 'raw.githubusercontent.com' ? parts.slice(0, 2).join('/') : [hostname, ...parts.slice(0, -1)].join('/');
}
