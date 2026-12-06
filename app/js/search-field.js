// search-field.js — the library's search box. The query is typed as plain text, and each finished
// filter in it (`artist:"ann"`) shows as a solid block. A list under the box helps with the syntax:
// the filters first, then the library's tags matching the word being typed — or, once inside a
// filter, that filter's values, most used first. Plain words keep searching as they're typed. The page
// that hosts the box draws the list (the one page's SearchField): this works out what it shows. A host
// may take fewer filters (`allowed`: the Browse page's, the kinds of tag its sources' searches take): a
// key it doesn't take is neither offered nor made a block, and stays the words it was typed as.

import * as api from './api.js';
import { t } from './i18n.js';
import { escHtml } from './sanitize.js';
import { formatCompact } from './format.js';
import { siteMap, siteName } from './sites.js';
import { TAG_TYPE_LABEL, TAG_VALUES, LANG_TAG_NAME } from './tag-editor.js';

// The filters, in the order the list offers them: the key typed before the colon, and the tag
// type (or gallery state) it searches.
const FILTERS = [
  ['tag', 'tag'], ['artist', 'artist'], ['group', 'group'], ['parody', 'parody'],
  ['character', 'character'], ['female', 'tag:female'], ['male', 'tag:male'],
  ['language', 'language'], ['category', 'category'], ['rating', 'rating'],
  ['source', 'source'], ['translated', 'translated'], ['favorite', 'favorite'],
].map(([key, type]) => ({ key, type }));
const FILTER_OF = new Map(FILTERS.map((f) => [f.key, f]));
const KEY_OF = new Map(FILTERS.map((f) => [f.type, f.key]));   // 'tag:female' → 'female'
// Every type a filter searches, as the search parser names them.
export const SEARCH_TYPES = new Set(FILTERS.map((f) => f.type));

// A finished filter: `key:"value"` (the key may be a tag type such as tag:female).
const TOKEN = /([a-z]+(?::[a-z]+)?):"([^"]+)"/gi;
// A filter typed without quotes and finished by a space: `artist:ann ` (only a known filter's key —
// a word like `re:zero` stays a word).
const BARE = /(^|\s)([a-z]+(?::(?:fe)?male)?):([^\s"]+)(?=\s)/gi;
const SUGGEST_MAX = 12;

const _keyOf = (typed) => {
  const lower = typed.toLowerCase();
  return FILTER_OF.has(lower) ? lower : (KEY_OF.get(lower) ?? lower);
};
const _label = (f) => t(TAG_TYPE_LABEL[f.type]
  || { source: 'page.source', translated: 'search.f_translated', favorite: 'search.f_favorite' }[f.type]);
// A filter's fixed values, or null when they come from the library's tags.
function _fixedValues(f) {
  if (f.type === 'language') return [...new Set(Object.values(LANG_TAG_NAME))];
  if (f.type === 'translated' || f.type === 'favorite') return ['yes', 'no'];
  if (f.type === 'source') return Object.keys(siteMap());
  return TAG_VALUES[f.type] || null;
}
// What a filter's value looks like, under its name in the list.
function _hint(f) {
  if (f.type === 'source') return t('search.hint_site');
  const values = _fixedValues(f);
  if (!values) return t('search.hint_name');
  return values.length > 3 ? `${values.slice(0, 3).join(', ')}, …` : values.join(', ');
}
const _display = (key, value) => key === 'source' ? siteName(value) : value;

function _chip(key, value) {
  const chip = document.createElement('span');
  chip.className = `search-chip ${_host.chipClass}`;
  chip.contentEditable = 'false';
  chip.dataset.token = `${key}:"${value}"`;
  chip.innerHTML = `<span class="search-chip-key ${_host.chipKeyClass}">${escHtml(key)}:</span>${escHtml(_display(key, value))}`;
  return chip;
}

let _el = null;
// The page that draws the list (the one page's SearchField) is the box's host: it is handed what the
// list shows (null: nothing), it answers the list's keys, and it gives the blocks their look
// (chipClass, chipKeyClass); `allowed(key)`, where it takes only some filters, and `enter()`, told of
// an Enter once the filter being typed is finished. See initSearchField.
let _host = null;
const _takes = (key) => !_host?.allowed || _host.allowed(key);

// ── The query ──
export function searchQuery() {
  if (!_el) return '';
  let q = '';
  for (const node of _el.childNodes) q += node.dataset?.token ? ` ${node.dataset.token} ` : node.textContent;
  return q.replace(/\s+/g, ' ').trim();
}

// Show `q` in the box, its finished filters as blocks. A block is always followed by text, so the
// caret has somewhere to go after it.
export function setSearchQuery(q) {
  if (!_el) return;
  const text = String(q || '');
  const nodes = [];
  let last = 0;
  for (const m of text.matchAll(TOKEN)) {
    if (!_takes(_keyOf(m[1]))) continue;
    if (m.index > last) nodes.push(document.createTextNode(text.slice(last, m.index)));
    nodes.push(_chip(_keyOf(m[1]), m[2]));
    last = m.index + m[0].length;
  }
  const tail = text.slice(last);
  if (tail || nodes.length) nodes.push(document.createTextNode(tail || ' '));
  _el.replaceChildren(...nodes);
  if (document.activeElement === _el) _setCaret(_el, _el.childNodes.length);
}

export function appendSearchToken(token) {
  const q = searchQuery();
  setSearchQuery(q ? `${q} ${token}` : token);
}

function _setCaret(node, offset) {
  const r = document.createRange();
  r.setStart(node, offset);
  r.collapse(true);
  const sel = getSelection();
  sel.removeAllRanges();
  sel.addRange(r);
}

// Filters finished by hand — a closing quote, or a space after a bare one — become blocks, with
// the caret after the last one made. Line breaks (from a paste) become spaces.
function _convertTyped() {
  let caret = null;
  for (let node of [..._el.childNodes]) {
    if (node.nodeType !== Node.TEXT_NODE) continue;
    if (node.data.includes('\n')) node.data = node.data.replace(/\n/g, ' ');
    for (;;) {
      const quoted = [...node.data.matchAll(TOKEN)].find((m) => _takes(_keyOf(m[1])));
      const bare = [...node.data.matchAll(BARE)].find((m) => FILTER_OF.has(_keyOf(m[2])) && _takes(_keyOf(m[2])));
      const found = [
        quoted && { at: quoted.index, len: quoted[0].length, key: _keyOf(quoted[1]), value: quoted[2] },
        bare && { at: bare.index + bare[1].length, len: bare[0].length - bare[1].length, key: _keyOf(bare[2]), value: bare[3].toLowerCase() },
      ].filter(Boolean).sort((a, b) => a.at - b.at)[0];
      if (!found) break;
      const after = node.splitText(found.at);
      after.deleteData(0, found.len);
      if (!/^\s/.test(after.data)) after.insertData(0, ' ');
      after.before(_chip(found.key, found.value));
      node = caret = after;
    }
  }
  if (caret) _setCaret(caret, 1);
}

// An emptied box goes back to truly empty (browsers leave a <br> behind), so its placeholder shows.
function _tidy() {
  if (!_el.querySelector('.search-chip') && !_el.textContent.trim()) _el.replaceChildren();
}

// ── Suggestions ──
let _tags = [];          // the library's tags, [{ type, name, n }], read when the box gains focus
let _tagsSeq = 0;
let _raf = 0;
// The list was closed (Escape, Enter, focus gone): a key, a move of the caret or focus opens it again;
// the tags coming in do not (read as the box gains focus, they can come back after the Escape).
let _closed = false;

async function _loadTags() {
  const seq = ++_tagsSeq;
  const counts = await api.galleries.tagCounts();
  if (seq !== _tagsSeq) return;
  _tags = [...counts].map(([key, n]) => {
    const two = /^tag:(?:fe)?male:/.exec(key);
    const at = two ? two[0].length - 1 : key.indexOf(':');
    return { type: key.slice(0, at), name: key.slice(at + 1), n };
  });
  if (!_closed) _schedule();
}

// What the caret is in: a filter's value being typed (`artist:an`, `tag:"big br`), or a plain word.
// `start`–`end` is the typed text in `node` that a pick replaces.
function _caretContext() {
  const sel = getSelection();
  const node = sel.rangeCount && sel.isCollapsed ? sel.anchorNode : null;
  if (!node || node.nodeType !== Node.TEXT_NODE || !_el.contains(node)) return { node: null, filter: null, term: '' };
  const end = sel.anchorOffset, before = node.data.slice(0, end);
  const m = before.match(/(?:^|\s)([a-z]+(?::(?:fe)?male)?):("?)([^"]*)$/i);
  const filter = m && (m[2] || !/\s/.test(m[3])) && _takes(_keyOf(m[1])) && FILTER_OF.get(_keyOf(m[1]));
  if (filter) return { node, start: end - m[0].trimStart().length, end, filter, term: m[3] };
  const word = before.match(/\S*$/)[0];
  return { node, start: end - word.length, end, filter: null, term: word.replace(/"/g, '') };
}

// Best matches first: names starting with the term, then with a word starting with it, then
// containing it; the most used first within each.
function _ranked(entries, term) {
  const scored = [];
  for (const e of entries) {
    const at = term ? e.name.indexOf(term) : 0;
    if (at < 0) continue;
    scored.push([at === 0 ? 0 : /[\s\-_(/]/.test(e.name[at - 1]) ? 1 : 2, e]);
  }
  return scored.sort((a, b) => a[0] - b[0] || b[1].n - a[1].n || a[1].name.localeCompare(b[1].name)).map(([, e]) => e);
}

function _valueRows(filter, term) {
  const fixed = _fixedValues(filter);
  if (!fixed) return _ranked(_tags.filter((e) => e.type === filter.type), term).map((e) => ({ filter, value: e.name, n: e.n }));
  const counts = new Map(_tags.filter((e) => e.type === filter.type).map((e) => [e.name, e.n]));
  return fixed
    .filter((v) => !term || v.includes(term) || _display(filter.key, v).toLowerCase().includes(term))
    .map((value) => ({ filter, value, n: counts.get(value) || 0 }));
}

function _render() {
  _raf = 0;
  if (document.activeElement !== _el) return _close();
  const ctx = _caretContext();
  const term = ctx.term.toLowerCase();
  const inQuery = new Set([..._el.querySelectorAll('.search-chip')].map((c) => c.dataset.token));
  const fresh = (r) => !inQuery.has(`${r.filter.key}:"${r.value}"`);
  const sections = [];
  if (ctx.filter) {
    // A fixed vocabulary is listed whole; the library's own tags only the best few.
    const rows = _valueRows(ctx.filter, term).filter(fresh);
    sections.push([_label(ctx.filter), _fixedValues(ctx.filter) ? rows : rows.slice(0, SUGGEST_MAX)]);
  } else {
    sections.push([t('search.filters'), FILTERS
      .filter((f) => _takes(f.key) && (!term || f.key.startsWith(term) || _label(f).toLowerCase().includes(term)))
      .map((filter) => ({ filter }))]);
    if (term) sections.push([t('search.tags'), _ranked(_tags, term)
      .map((e) => ({ filter: FILTER_OF.get(KEY_OF.get(e.type)) || { key: e.type, type: e.type }, value: e.name, n: e.n }))
      .filter((r) => _takes(r.filter.key) && fresh(r)).slice(0, SUGGEST_MAX)]);
  }
  const shown = sections.filter(([, rows]) => rows.length);
  _host.show(shown.length ? shown.map(([head, rows]) => ({ head, rows: rows.map(_shownRow) })) : null);
}

// A row as the host draws it: a filter (its name, its key and what its values look like) or a value
// (its key, how it reads, how many carry it); `row` is what pickSuggestion takes.
const _shownRow = (r) => (r.value == null
  ? { row: r, key: r.filter.key, title: _label(r.filter), hint: _hint(r.filter) }
  : { row: r, key: r.filter.key, label: _display(r.filter.key, r.value), count: r.n ? formatCompact(r.n) : null });

function _schedule() {
  _closed = false;
  if (!_raf) _raf = requestAnimationFrame(_render);
}

function _close() {
  _closed = true;
  if (_raf) { cancelAnimationFrame(_raf); _raf = 0; }
  _host.show(null);
}

// The text node and range a pick replaces — one is made at the caret when it sits between blocks.
function _typed(ctx) {
  if (ctx.node) return ctx;
  const node = document.createTextNode('');
  const sel = getSelection();
  const range = sel.rangeCount ? sel.getRangeAt(0) : null;
  if (range && _el.contains(range.startContainer)) range.insertNode(node);
  else _el.append(node);
  return { ...ctx, node, start: 0, end: 0 };
}

// A filter starts its value (`artist:`); a value finishes the filter as a block. (The host picks a row
// it was shown by pickSuggestion, and closes the list by closeSuggestions: a drawing already asked for
// is called off with it.)
export function pickSuggestion(row) { _pick(row); }
export function closeSuggestions() { _close(); }
function _pick(row) {
  const ctx = _typed(_caretContext());
  if (row.value == null) {
    const text = `${row.filter.key}:`;
    ctx.node.replaceData(ctx.start, ctx.end - ctx.start, text);
    _setCaret(ctx.node, ctx.start + text.length);
  } else {
    const after = ctx.node.splitText(ctx.start);
    after.deleteData(0, ctx.end - ctx.start);
    if (!/^\s/.test(after.data)) after.insertData(0, ' ');
    after.before(_chip(row.filter.key, row.value));
    _setCaret(after, 1);
  }
  _el.dispatchEvent(new Event('input', { bubbles: true }));
}

// `host`: the page that draws the list (above). Returns what stops it (its listeners gone), for a page
// that is left without a load.
/** @param {HTMLElement} el @param {{ show: (groups: any) => void, chipClass: string, chipKeyClass: string, allowed?: (key: string) => boolean, enter?: () => void }} host */
export function initSearchField(el, host) {
  _el = el;
  _host = host;
  const stop = new AbortController();
  const on = { signal: stop.signal };

  el.addEventListener('input', (e) => {
    if (!e.isComposing) _convertTyped();
    _tidy();
    _schedule();
  }, on);
  el.addEventListener('focus', () => { _loadTags(); _schedule(); }, on);
  el.addEventListener('blur', _close, on);
  document.addEventListener('selectionchange', () => { if (document.activeElement === el) _schedule(); }, on);
  el.addEventListener('keydown', (e) => {
    // A key the host took (its list's: the arrows, Tab, Escape, Enter on a row) is its own.
    if (e.isComposing || e.defaultPrevented) return;
    if (e.key === 'Enter') {
      // One line only. Enter finishes the filter being typed (then tells a host that asks: its search).
      e.preventDefault();
      const ctx = _caretContext();
      if (ctx.filter && ctx.term.trim()) _pick({ filter: ctx.filter, value: ctx.term.trim().toLowerCase() });
      else _close();
      if (_host.enter) { _host.enter(); _close(); }
    }
  }, on);
  return () => { stop.abort(); if (_raf) { cancelAnimationFrame(_raf); _raf = 0; } };
}
