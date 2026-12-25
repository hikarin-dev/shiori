// browse-filters.test.mjs — a source's filters as the page may show them (browse.js filtersOf, rowsOf), what is chosen of
// them (valuesOf) and how the address has it (writtenOf), for the kinds of more than one part: numbers, days, ranges,
// words, tags. (The others, and what a search is asked with: browse-engine.test.mjs.)
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.BroadcastChannel = class { postMessage() {} close() {} };
const { filtersOf, rowsOf, valuesOf, writtenOf } = await import('../js/browse.js');

const DECLARED = [
  { id: 'pages', name: 'Pages', kind: 'range', of: 'number', max: 5000 },
  { id: 'posted', name: 'Posted', kind: 'range', of: 'date' },
  { id: 'year', name: 'Year', kind: 'number', of: 'year' },
  { id: 'before', name: 'Before', kind: 'date' },
  { id: 'exclude', name: 'Leave out', kind: 'words' },
  { id: 'tags', name: 'Tags', kind: 'tags', columns: 5, exclude: true, match: ['all', 'any'], matchOut: ['any', 'all'],
    groups: [{ id: 'genre', name: 'Genres', options: ['drama', { id: 'sf', name: 'Sci-fi' }] }, { id: 'theme', name: 'Themes', options: [{ id: 'school', name: 'School' }] }] },
];

test('each kind with what it takes; one with nothing to choose from, or that names an option twice, left out', () => {
  const filters = filtersOf(DECLARED);
  assert.deepEqual(filters.map((f) => [f.id, f.kind, f.of ?? null, f.default]), [['pages', 'range', 'number', null], ['posted', 'range', 'date', null], ['year', 'number', 'year', null], ['before', 'date', null, null], ['exclude', 'words', null, null], ['tags', 'tags', null, null]]);
  assert.deepEqual([filters[0].max, filters[5].columns, filters[5].groups[0].options], [5000, 5, [{ id: 'drama', name: null }, { id: 'sf', name: 'Sci-fi' }]]);
  assert.deepEqual(filtersOf([{ id: 'a', kind: 'tags' }, { id: 'b', kind: 'tags', groups: [{ id: 'g', options: ['x'] }, { id: 'h', options: ['x'] }] }, { id: 'c', kind: 'one', look: 'grid', options: ['x'] }, { id: 'd', kind: 'many', look: 'search', options: [{ id: 'x', name: 'X', hint: 'What' }] }]),
    [{ id: 'c', name: null, kind: 'one', on: ['search'], options: [{ id: 'x', name: null }], default: 'x' }, { id: 'd', name: null, kind: 'many', on: ['search'], options: [{ id: 'x', name: 'X', hint: 'What' }], default: [], look: 'search' }]);
});

test('the rows: the source\'s own, of the filters there; any it doesn\'t place on a row of its own', () => {
  const ids = (layout) => rowsOf(filtersOf(DECLARED), layout).map((row) => row.map((f) => f.id));
  assert.deepEqual(ids(undefined), [['pages'], ['posted'], ['year'], ['before'], ['exclude'], ['tags']]);
  assert.deepEqual(ids([['tags'], ['gone', 'year'], ['gone'], ['pages', 'posted', 'year']]), [['tags'], ['year'], ['pages', 'posted'], ['before'], ['exclude']]);
});

test('what is chosen, made right, and through the address and back the same', () => {
  const filters = filtersOf(DECLARED);
  const given = { pages: { from: '50', to: 20 }, posted: { to: '2025-01-31', from: '' }, year: '2020', before: '2025-02-30x', exclude: [' big hat ', '', 'big hat', 'female:glasses'],
    tags: { in: ['sf', 'drama', 'gone', 'school'], out: ['school'], match: 'any', matchOut: 'any' } };
  const values = valuesOf(filters, given);
  assert.deepEqual(values, { pages: { from: 20, to: 50 }, posted: { to: '2025-01-31' }, year: 2020, exclude: ['big hat', 'female:glasses'], tags: { in: ['drama', 'sf'], out: ['school'], match: 'any' } });
  const written = writtenOf(values);
  assert.deepEqual(written, { pages: ['20..50'], posted: ['..2025-01-31'], year: ['2020'], exclude: ['big hat', 'female:glasses'], tags: ['drama', 'sf', '-school', 'match:any'] });
  assert.deepEqual(valuesOf(filters, written), values);
  assert.deepEqual(valuesOf(filters, { pages: { from: '', to: ' ' }, posted: ['..'], year: 'x', before: [''], exclude: [], tags: { match: 'any' } }), {}, 'nothing chosen, nothing asked');
  assert.deepEqual(valuesOf(filters, { pages: ['9000..'], year: '-3' }), { pages: { from: 5000 } }, 'no more than the most it takes');
});
