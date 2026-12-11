import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {readFile} from 'node:fs/promises';
import {bundle} from '../bench/build.js';
import {budget} from '../bench/budget.js';
import {kind, phases, stability, waterfall} from '../bench/trace.js';
import {api, directory} from './helpers.js';

test('build artifacts retain deferred content boundaries and identical startup markup', async t => {
  const folder = await directory(t);
  const spec = await bundle(folder);
  const demand = budget(spec);
  assert.deepEqual(demand.single.urls, ['main.js']);
  assert.deepEqual(demand.split.urls, ['main.js']);
  assert.ok(demand.single.gzip > demand.split.gzip);
  assert.ok(demand.delayed.length >= 7);
  const {get} = await api(t, join(folder, 'split'));
  for (const name of ['folio', 'large-card', 'curator', 'letters', 'checklist', 'register', 'card-index']) {
    const found = spec.split.find(result => result.sources.includes('front/' + name + '.js'));
    assert.match(found.url, /^chunks\//u);
    const response = await get('/' + found.url);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control'), /immutable/u);
    const content = Buffer.from(await response.arrayBuffer());
    assert.equal(content.length, found.bytes);
    assert.equal(createHash('sha256').update(content).digest('hex'), found.sha256);
  }
  const files = await Promise.all(['single', 'split'].map(name => readFile(join(folder, name, 'index.html'), 'utf8')));
  assert.equal(files[0], files[1]);
});

test('the byte budget follows shared static edges but excludes deferred imports', () => {
  const file = (url, bytes, links) => ({url, bytes, gzip: bytes, staticImports: links, sources: []});
  const main = file('main.js', 10, ['missing.js']);
  assert.throws(() => budget({single: [main], split: [main]}), /缺少脚本/u);
  const all = file('main.js', 6000, []);
  const three = file('main.js', 3510, ['shared.js']);
  const shared = file('shared.js', 2300, []);
  const features = ['folio', 'large-card', 'curator', 'letters', 'checklist', 'register', 'card-index'];
  const delayed = features.map(name => ({...file(name + '.js', 200, []), sources: ['front/' + name + '.js']}));
  assert.throws(() => budget({single: [all], split: [three, shared, ...delayed]}), /未低于基线/u);
  const noExtra = file('main.js', 1200, ['shared.js']);
  const computed = budget({single: [all], split: [noExtra, shared, ...delayed]});
  assert.equal(computed.split.bytes, 3500);
  assert.equal(computed.delayed.length, 7);
});

test('analysis keeps big artwork and thumbnail requests distinct at the stage boundary', () => {
  const entries = [
    {started: 12, phase: 'strip', path: '/api/art/art/tile.png', category: 'tile', wire: 1000, status: 200},
    {started: 12.25, phase: 'detail', path: '/api/art/art/detail.png', category: 'detail', wire: 8600, status: 200},
    {started: 12.5, phase: 'detail', path: '/api/art/failed/detail.png', category: 'detail', wire: 0, error: 'cancelled'},
  ];
  assert.deepEqual(entries.map(item => kind(item.path)), ['tile', 'detail', 'detail']);
  const matrix = phases(entries);
  assert.deepEqual(matrix.strip.tile, {count: 1, wire: 1000, failed: 0});
  assert.deepEqual(matrix.detail.detail, {count: 2, wire: 8600, failed: 1});
  assert.deepEqual(waterfall(entries.toReversed()).map(entry => entry.atMs), [0, 250, 500]);
  assert.deepEqual(waterfall([]), []);
  assert.equal(stability([]), 0);
  const entriesOf = [[5, .01], [701, .03], [2000, .035]].map(([at, value]) => ({at, value}));
  assert.equal(stability(entriesOf), .04);
});

test('thumbnails and large art are deterministic and fail fast for unfamiliar keys', async () => {
  const {art, artKey} = await import('../archives/art.js');
  const key = artKey('rounds');
  const tiny = art(key, 'tile');
  const full = art(key, 'detail');
  assert.deepEqual([tiny.width, tiny.height], [160, 104]);
  assert.deepEqual([full.width, full.height], [560, 364]);
  assert.notEqual(full.etag, tiny.etag);
  assert.equal(art(key, 'tile'), tiny);
  assert.equal(art(key + 'f', 'tile'), null);
  assert.equal(art(key, 'other'), null);
  assert.equal(artKey('missing'), null);
  assert.notEqual(art(artKey('dusk'), 'tile').etag, tiny.etag);
});
