// The faces a translation was lettered in, for the reader's own text. A face named in a page's study
// data is fetched once from the address given there, kept for good in Cache Storage, and added to
// the document under a family name of its own.

const CACHE = 'shiori-study-fonts';
const MOST_BYTES = 32 * 1024 * 1024;
const _faces = new Map();   // url -> { family, ready: Promise<boolean>, done, ok }

// The original text uses one of two local faces from reader.css. Ask
// before laying out a Study page so the first lines use their final metrics.
const originals = new Map();
export function studyOriginalFace(choice) {
  if (!globalThis.document?.fonts?.load) return null;
  const family = choice === 'kiwi' ? 'Kiwi Maru' : 'Yasashisa Antique';
  let face = originals.get(family);
  if (!face) {
    face = { done: false };
    face.ready = document.fonts.load(`16px "${family}"`, 'あ').catch(() => null)
      .then(() => { face.done = true; });
    originals.set(family, face);
  }
  return face;
}

async function _bytes(url) {
  const store = globalThis.caches ? await caches.open(CACHE).catch(() => null) : null;
  const held = store && await store.match(url).catch(() => null);
  if (held) return held.arrayBuffer();
  const res = await fetch(url, { mode: 'cors', credentials: 'omit' });
  if (!res.ok) throw new Error(`face ${res.status}`);
  const bytes = await res.arrayBuffer();
  if (!bytes.byteLength || bytes.byteLength > MOST_BYTES) throw new Error('face size');
  if (store) await store.put(url, new Response(bytes.slice(0))).catch(() => {});
  return bytes;
}

// The face `font` ({ name, url }) names, being made ready if it isn't yet; null for none.
export function studyFace(font) {
  if (!font || !font.name || typeof font.url !== 'string' || !/^https?:\/\//.test(font.url)) return null;
  let face = _faces.get(font.url);
  if (!face) {
    face = { family: `shiori-face-${_faces.size + 1}`, done: false, ok: false };
    face.ready = _bytes(font.url)
      .then(async (bytes) => { const loaded = await new FontFace(face.family, bytes).load(); document.fonts.add(loaded); return true; })
      .catch(() => false)
      .then((ok) => { face.done = true; face.ok = ok; return ok; });
    _faces.set(font.url, face);
  }
  return face;
}

// The faces fetched so far, by family and their bytes' address (where a worker reads them again, from the same cache)
export function studyFaceList() {
  return [..._faces].filter(([, f]) => f.ok).map(([url, f]) => ({ family: f.family, url }));
}
