import assert from 'node:assert/strict';
import {test} from 'node:test';
import {join} from 'node:path';
import {areas} from '../archives/collection.js';
import {artKey} from '../archives/art.js';
import {listOf, publicCard, publicSection} from '../curation/rules.js';
import {proof} from '../curation/preview.js';
import {editions} from '../wall/editions.js';
import {clock, desk, directory, imageCard, section, submission, textCard} from './helpers.js';

test('the seed makes navigation available without merging any submitted gallery', t => {
  const ledger = desk(t);
  const latest = ledger.volume(null);
  const selected = ledger.volume(1);
  assert.deepEqual(latest, selected);
  const overview = listOf(selected);
  assert.equal(overview.sections.length, 3);
  assert.deepEqual(overview.sections.map(row => row.count), [1, 1, 1]);
  assert.equal(overview.from, 0);
  for (const one of overview.sections) {
    assert.equal(Object.hasOwn(one, 'cards'), false);
    assert.ok(areas.some(section => section.id === one.id));
  }
  assert.equal(ledger.draft().revision, 0);
  const tray = ledger.catalogue(section);
  assert.equal(tray.entries.length, 4);
  assert.equal(tray.entries.find(row => row.id === 'ties').consent, 'none');
  assert.equal(tray.entries.find(row => row.id === 'chalk').consent, 'text');
  assert.equal(ledger.artwork(artKey('ties')), false);
  assert.equal(ledger.artwork(artKey('chalk')), false);
  assert.equal(ledger.artwork(artKey('north-gate')), true);
  assert.throws(() => ledger.volume(2), {code: 'missing_volume'});
  assert.throws(() => ledger.catalogue('nowhere'), {code: 'unknown_area'});
});

test('capacity, section and consent each block an edit without altering the work', t => {
  const ledger = desk(t);
  const before = ledger.draft();
  const errors = [
    {picks: [imageCard, textCard, imageCard, textCard], code: 'capacity'},
    {picks: [imageCard, {...imageCard, mode: 'text'}], code: 'duplicated_card'},
    {picks: [null], code: 'invalid_card'},
    {picks: [{id: 'rounds', mode: 'image'}], code: 'wrong_area'},
    {picks: [{...textCard, mode: 'image'}], code: 'permission'},
    {picks: [{id: 'ties', mode: 'text'}], code: 'permission'},
    {picks: [imageCard], code: 'unchanged'},
  ];
  for (const {picks, code} of errors) {
    assert.throws(() => ledger.commit('layout', 'same-code', {area: section, revision: 0, picks}), {code});
    assert.deepEqual(ledger.draft(), before);
  }
  const accepted = ledger.commit('layout', 'same-code', {area: section, revision: 0, picks: [textCard, imageCard]});
  assert.equal(accepted.revision, 1);
  assert.equal(accepted.replay, false);
  const later = ledger.draft();
  assert.deepEqual(later.slots.stands, [textCard, imageCard]);
  assert.deepEqual(later.slots.loop, before.slots.loop);
  assert.equal(later.latest.version, 1);
});

test('an incomplete draft is distinct from the public wall and has a clear recovery path', t => {
  const ledger = desk(t);
  ledger.commit('layout', 'empty-section', {area: 'loop', revision: 0, picks: []});
  const state = ledger.proof();
  assert.equal(state.ready, false);
  assert.deepEqual(state.sections.map(row => [row.id, row.state]), [
    ['stands', 'ready'], ['loop', 'empty'], ['lights', 'ready'],
  ]);
  assert.throws(() => ledger.commit('publish', 'incomplete-release', {revision: 1, name: '尚未排完'}),
    error => error.code === 'incomplete' && error.details.areas.join() === 'loop');
  assert.equal(ledger.bibliography().length, 1);
  const restored = [{id: 'bench', mode: 'text'}, {id: 'rounds', mode: 'image'}];
  const next = ledger.commit('layout', 'complete-section', {area: 'loop', revision: 1, picks: restored});
  assert.equal(next.revision, 2);
  assert.equal(ledger.proof().ready, true);
  const released = ledger.commit('publish', 'incomplete-release', {revision: 2, name: '已排完'});
  assert.equal(released.volume.version, 2);
  assert.deepEqual(publicSection(ledger.volume(2), 'loop').cards.map(row => row.id), ['bench', 'rounds']);
  assert.equal(publicSection(ledger.volume(1), 'loop').cards.length, 1);
  assert.equal(publicCard(ledger.volume(2), 'loop', 'bench').artwork, null);
});

test('replaying a publication stays tied to its original numbered copy after further layout', t => {
  const ledger = desk(t);
  ledger.commit('layout', 'target-ready', {area: section, revision: 0, picks: [imageCard, textCard]});
  const accepted = ledger.commit('publish', 'target-issued', {revision: 1, name: '改刊'});
  assert.equal(accepted.volume.version, 2);
  const printed = proof(ledger.volume(2));
  assert.match(printed, /看台来信/u);
  assert.match(printed, /2\. 木牌上的白线 · 晚栎/u);
  assert.doesNotMatch(printed, /门廊边的鞋绳/u);
  assert.throws(() => ledger.commit('publish', 'one-more-issue', {revision: 1, name: '再次发布'}),
    {code: 'already_published'});
  ledger.commit('layout', 'remove-original', {area: section, revision: 1, picks: [textCard]});
  const later = ledger.commit('publish', 'third-volume', {revision: 2, name: '文字刊'});
  assert.equal(later.volume.version, 3);
  assert.deepEqual(ledger.bibliography().map(row => row.version), [3, 2, 1]);
  const replay = ledger.commit('publish', 'target-issued', {name: '改刊', revision: 1});
  assert.deepEqual(replay, {...accepted, replay: true});
  assert.throws(() => ledger.commit('publish', 'target-issued', {name: '别名', revision: 1}), {code: 'duplicate_request'});
  assert.throws(() => ledger.commit('publish', 'expired-revision', {name: '过时编辑', revision: 1}),
    error => error.code === 'stale_draft' && error.details.revision === 2);
  assert.equal(proof(ledger.volume(2)), printed);
  assert.equal(ledger.artwork(artKey('north-gate')), true);
  assert.throws(() => publicCard(ledger.volume(3), 'stands', 'north-gate'), {code: 'not_exhibited'});
  assert.match(publicCard(ledger.volume(2), 'stands', 'north-gate').artwork, /detail\.png/u);
});

test('incoming letters do not appear until an accepted layout is released', t => {
  const ledger = desk(t);
  const withheld = ledger.commit('contribute', 'new-private', submission({consent: 'none'}));
  const issued = ledger.commit('contribute', 'new-public', submission({revision: 1, title: '慢跑的路线'}));
  assert.equal(withheld.revision, 1);
  assert.equal(issued.revision, 2);
  assert.notEqual(issued.letter, withheld.letter);
  assert.equal(publicSection(ledger.volume(1), section).cards.length, 1);
  assert.throws(() => ledger.commit('layout', 'no-consent-edit', {
    revision: 2, area: section, picks: [imageCard, {id: withheld.letter, mode: 'text'}],
  }), {code: 'permission'});
  assert.throws(() => ledger.commit('layout', 'no-image-edit', {
    revision: 2, area: section, picks: [{id: issued.letter, mode: 'image'}],
  }), {code: 'permission'});
  ledger.commit('layout', 'approved-letter', {revision: 2, area: section, picks: [{id: issued.letter, mode: 'text'}]});
  ledger.commit('publish', 'issued-letter', {revision: 3, name: '来信增刊'});
  assert.equal(publicCard(ledger.volume(2), section, issued.letter).title, '慢跑的路线');
  assert.throws(() => publicCard(ledger.volume(2), section, withheld.letter), {code: 'not_exhibited'});
  const resend = ledger.commit('contribute', 'new-private', submission({consent: 'none'}));
  assert.deepEqual(resend, {...withheld, replay: true});
  const drawer = ledger.catalogue(section);
  assert.equal(drawer.entries.filter(row => row.id === withheld.letter).length, 1);
});

test('the editorial comparison reports positions, substitutions and formatting changes', t => {
  const ledger = desk(t);
  ledger.commit('layout', 'frozen-original', {revision: 0, area: section, picks: [imageCard, textCard]});
  ledger.commit('publish', 'paired-original', {revision: 1, name: '并排刊'});
  ledger.commit('layout', 'moving-preview', {revision: 1, area: section,
    picks: [textCard, {...imageCard, mode: 'text'}, {id: 'steps', mode: 'image'}]});
  const compare = ledger.proof(section);
  assert.equal(compare.before, 2);
  assert.equal(compare.revision, 2);
  assert.equal(compare.capacity, 3);
  assert.deepEqual(compare.draft.map(row => [row.change, row.order, row.was, row.before]), [
    ['moved', 1, 2, 'text'], ['format', 2, 1, 'image'], ['added', 3, null, null],
  ]);
  assert.equal(compare.draft.some(row => Object.hasOwn(row, 'story')), false);
  ledger.commit('layout', 'dropping-preview', {revision: 2, area: section, picks: [imageCard]});
  const drop = ledger.proof(section);
  assert.deepEqual(drop.dropped.map(row => [row.id, row.order]), [['chalk', 2]]);
  assert.equal(drop.draft[0].change, 'same');
});

test('closed process keeps the draft, archive and original author receipt in SQLite', async t => {
  const file = join(await directory(t), 'city.sqlite');
  const before = editions(file, clock());
  let created;
  try {
    created = before.commit('contribute', 'restart-letter', submission());
    before.commit('layout', 'restart-layout', {revision: 1, area: section,
      picks: [{id: created.letter, mode: 'text'}]});
    before.commit('publish', 'restart-volume', {revision: 2, name: '可恢复的稿'});
  } finally {
    before.close();
  }
  const restored = desk(t, file);
  const rerun = restored.commit('contribute', 'restart-letter', submission());
  assert.deepEqual(rerun, {...created, replay: true});
  assert.equal(restored.volume(null).version, 2);
  assert.equal(restored.draft().revision, 2);
  assert.equal(restored.catalogue(section).entries.find(row => row.id === created.letter).story,
    submission().story);
  assert.equal(publicCard(restored.volume(null), section, created.letter).mode, 'text');
});
