import assert from 'node:assert/strict';
import {test} from 'node:test';
import {writeFile, readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {art, artKey} from '../archives/art.js';
import {api, directory, imageCard, section, submission, textCard} from './helpers.js';

test('a cold entry is an index and the only public picture comes from the selected edition and location', async t => {
  const folder = await directory(t);
  await writeFile(join(folder, 'index.html'), await readFile('front/index.html', 'utf8'));
  const {get, getJson} = await api(t, folder);
  const shell = await get('/');
  assert.equal(shell.status, 200);
  assert.match(shell.headers.get('content-security-policy'), /default-src 'self'/u);
  assert.equal(shell.headers.get('cache-control'), 'no-cache');
  const html = await shell.text();
  assert.match(html, /城市记忆邮展/u);
  assert.doesNotMatch(html, /\/api\/art\//u);
  const index = await getJson('/api/show');
  assert.equal(index.cache, 'no-store');
  assert.ok(index.data.sections.every(row => typeof row.count === 'number' && !Object.hasOwn(row, 'cards')));
  const section = await getJson('/api/volumes/1/stands');
  assert.equal(section.data.cards.length, 1);
  assert.ok(section.data.cards[0].tile.endsWith('/tile.png'));
  assert.equal(Object.hasOwn(section.data.cards[0], 'story'), false);
  const detail = await getJson('/api/volumes/1/stands/north-gate');
  assert.match(detail.data.story, /把比分带到门口/u);
  assert.match(detail.data.artwork, /\/detail\.png$/u);
  assert.equal((await getJson('/api/volumes/1/loop/north-gate')).status, 404);
  assert.equal((await getJson('/api/volumes/1/stands/ties')).status, 404);
});

test('PNG data and conditional validation only become available once the edition allows it', async t => {
  const {post, get, getJson} = await api(t);
  const artist = artKey('steps');
  const unresolved = '/api/art/' + artist + '/detail.png';
  const path = '/api/art/' + artKey('north-gate') + '/tile.png';
  const cached = await get(path);
  const small = Buffer.from(await cached.arrayBuffer());
  assert.equal(small.readUInt32BE(16), 160);
  assert.equal(small.readUInt32BE(20), 104);
  assert.match(cached.headers.get('cache-control'), /immutable/u);
  assert.equal((await get(path, {'if-none-match': cached.headers.get('etag')})).status, 304);
  assert.equal((await getJson(unresolved)).data.code, 'image_hidden');
  assert.equal((await post('layout', {revision: 0, area: section,
    picks: [imageCard, {id: 'steps', mode: 'image'}, textCard]})).status, 201);
  assert.equal((await getJson(unresolved)).status, 404);
  assert.equal((await post('publish', {revision: 1, name: '雨后增刊'})).status, 201);
  const full = await get(unresolved);
  assert.equal(full.status, 200);
  const big = Buffer.from(await full.arrayBuffer());
  assert.equal(big.readUInt32BE(16), 560);
  assert.equal(big.readUInt32BE(20), 364);
  assert.ok(big.length > small.length);
  assert.equal(full.headers.get('etag'), art(artist, 'detail').etag);
  assert.equal((await getJson('/api/art/' + artKey('chalk') + '/tile.png')).status, 404);
});

test('a private submission is discoverable in the register but not in the public search index', async t => {
  const {post, getJson} = await api(t);
  const entered = await post('contribute', submission({consent: 'none'}));
  assert.equal(entered.status, 201);
  const list = await getJson('/api/intake?area=stands&filter=hidden&order=recent');
  assert.equal(list.status, 200);
  assert.deepEqual(list.data.rows.map(row => row.id), [entered.content.letter, 'ties']);
  assert.equal(Object.hasOwn(list.data.rows[0], 'story'), false);
  const internal = await getJson('/api/intake/stands/' + entered.content.letter);
  assert.match(internal.data.story, /秋风/u);
  assert.equal(internal.data.current, null);
  assert.equal((await getJson('/api/intake/loop/' + entered.content.letter)).status, 404);
  const publicIndex = await getJson('/api/index/1?section=stands&q=白羽');
  assert.deepEqual(publicIndex.data.tally, {all: 0, text: 0, image: 0});
  assert.deepEqual(publicIndex.data.rows, []);
  assert.equal((await getJson('/api/volumes/1/stands/' + entered.content.letter)).status, 404);
});

test('paged intake search reports accurate counters and recovers after a bad page', async t => {
  const {post, getJson} = await api(t);
  for (let i = 0; i < 6; i++) {
    const letter = await post('contribute', submission({revision: i, title: '模拟 ' + i, nickname: '测试 Ｔ' + i}));
    assert.equal(letter.status, 201);
  }
  const first = await getJson('/api/intake?area=stands&filter=ready&q=T');
  assert.equal(first.data.total, 6);
  assert.equal(first.data.pages, 2);
  assert.equal(first.data.rows.length, 4);
  assert.equal(first.data.rows[0].title, '模拟 5');
  assert.equal(first.data.counts.all, 10);
  assert.equal(first.data.counts.staged, 1);
  assert.equal(first.data.counts.hidden, 1);
  const ending = await getJson('/api/intake?area=stands&filter=ready&q=T&page=2');
  assert.deepEqual(ending.data.rows.map(row => row.title), ['模拟 1', '模拟 0']);
  assert.equal((await getJson('/api/intake?area=stands&q=T&page=3')).status, 404);
  assert.equal((await getJson('/api/intake?area=stands&filter=bad')).status, 422);
  const current = await getJson('/api/intake?area=stands&filter=staged');
  assert.deepEqual(current.data.rows.map(row => row.id), ['north-gate']);
});

test('simultaneous requests never merge separate edits after the same version', async t => {
  const {post, getJson} = await api(t);
  const edits = [
    {area: section, revision: 0, picks: [textCard, imageCard]},
    {area: 'loop', revision: 0, picks: [{id: 'bench', mode: 'text'}]},
  ];
  const operations = ['wide-first', 'wide-second'];
  const responses = await Promise.all(edits.map((edit, i) => post('layout', edit, operations[i])));
  assert.deepEqual(responses.map(result => result.status).sort(), [201, 409]);
  const offered = responses.findIndex(result => result.status === 201);
  const stale = 1 - offered;
  const read = await getJson('/api/draft');
  assert.equal(read.data.revision, 1);
  assert.deepEqual(read.data.slots[edits[offered].area], edits[offered].picks);
  assert.equal(responses[stale].content.code, 'stale_draft');
  const again = await post('layout', {...edits[stale], revision: 1}, operations[stale]);
  assert.equal(again.content.revision, 2);
  assert.equal((await post('layout', edits[offered], operations[offered])).status, 200);
  const checked = await getJson('/api/draft');
  assert.deepEqual(checked.data.slots.stands, edits[0].picks);
  assert.deepEqual(checked.data.slots.loop, edits[1].picks);
  assert.equal(checked.data.latest.version, 1);
});

test('published search and downloadable copy agree after switching edition and letter shape', async t => {
  const {post, get, getJson} = await api(t);
  await post('layout', {revision: 0, area: section, picks: [textCard, {...imageCard, mode: 'text'}]});
  await post('publish', {revision: 1, name: '完整介绍'});
  const latest = await getJson('/api/index/2?mode=text&section=stands');
  assert.deepEqual(latest.data.tally, {all: 2, text: 2, image: 0});
  assert.deepEqual(latest.data.rows.map(row => [row.id, row.order]), [['chalk', 1], ['north-gate', 2]]);
  assert.ok(latest.data.rows.every(row => !Object.hasOwn(row, 'story') && !Object.hasOwn(row, 'tile')));
  const prior = await getJson('/api/index/1?mode=image&section=stands');
  assert.deepEqual(prior.data.rows.map(row => row.id), ['north-gate']);
  const old = await get('/api/volumes/1.txt');
  const latestPrint = await get('/api/volumes/2.txt');
  assert.equal(latestPrint.headers.get('cache-control'), 'no-store');
  assert.equal(latestPrint.headers.get('content-disposition'), 'attachment; filename="postcards-2.txt"');
  assert.match(await latestPrint.text(), /木牌上的白线/u);
  assert.doesNotMatch(await old.text(), /木牌上的白线/u);
  assert.equal((await getJson('/api/index/7')).status, 404);
});

test('body errors preserve the current draft and do not reserve a request key', async t => {
  const {origin, post, getJson} = await api(t);
  for (const [type, body, status, code] of [
    ['text/plain', '{}', 415, 'content_type'],
    ['application/json', '{', 400, 'bad_json'],
    ['application/json', '[]', 400, 'bad_json'],
    ['application/json', JSON.stringify({title: '太'.repeat(1800)}), 413, 'request_size'],
  ]) {
    const response = await fetch(origin + '/api/draft/contribute', {
      method: 'POST', headers: {'content-type': type, 'x-edit': 'mistype-and-correct'}, body,
    });
    assert.equal(response.status, status);
    assert.equal((await response.json()).code, code);
  }
  assert.equal((await getJson('/api/draft')).data.revision, 0);
  const result = await post('contribute', submission(), 'mistype-and-correct');
  assert.equal(result.status, 201);
  assert.equal(result.content.revision, 1);
});

test('entry lookup holds the current area and the previous position after a replacement', async t => {
  const {post, getJson} = await api(t);
  const incoming = await post('contribute', submission({title: '桥边漫步'}));
  const entry = incoming.content.letter;
  await post('layout', {revision: 1, area: section, picks: [{id: entry, mode: 'text'}, imageCard]});
  await post('publish', {revision: 2, name: '夏季展刊'});
  const proof = await getJson('/api/proof/stands');
  assert.equal(proof.data.before, 2);
  assert.equal(proof.data.draft[0].change, 'same');
  await post('layout', {revision: 2, area: section, picks: [textCard, imageCard]});
  const moving = await getJson('/api/proof/stands');
  assert.equal(moving.data.revision, 3);
  assert.deepEqual(moving.data.dropped.map(item => [item.id, item.order]), [[entry, 1]]);
  assert.deepEqual(moving.data.draft.map(item => item.change), ['added', 'same']);
  const window = await getJson('/api/intake/stands/' + entry);
  assert.equal(window.data.current, null);
  assert.equal(window.data.revision, 3);
  const publicRecord = await getJson('/api/volumes/2/stands/' + entry);
  assert.equal(publicRecord.data.title, '桥边漫步');
  assert.equal(publicRecord.data.artwork, null);
  const archive = await getJson('/api/index/2?q=桥边');
  assert.deepEqual(archive.data.rows.map(item => [item.id, item.order]), [[entry, 1]]);
  assert.equal((await getJson('/api/index/1?q=桥边')).data.rows.length, 0);
});

test('unknown resource forms and invalid user-supplied scopes stay within their route', async t => {
  const {post, getJson, get} = await api(t);
  const probes = [
    ['/api/index/1?mode=none', 422, 'bad_filter'],
    ['/api/index/1?section=no', 422, 'bad_area'],
    ['/api/volumes/1/missing', 404, 'unknown_area'],
    ['/api/proof/missing', 404, 'unknown_area'],
    ['/api/intake?area=lights&page=0', 422, 'bad_page'],
    ['/api/volumes/01/stands/steps', 404, 'not_exhibited'],
    ['/api/art/steps-aabbccdd1234/raw.png', 404, 'not_found'],
  ];
  for (const [path, status, code] of probes) {
    const response = await getJson(path);
    assert.equal(response.status, status);
    assert.equal(response.data.code, code);
    assert.equal(response.cache, 'no-store');
  }
  const malformed = await get('/api/draft', {'x-edit': 'ignored-op'});
  assert.equal(malformed.status, 200);
  const badScope = await post('contribute', submission({area: 'absent'}));
  assert.equal(badScope.status, 404);
  const invalidMedia = await post('contribute', submission({consent: 'image'}));
  assert.equal(invalidMedia.status, 422);
  const invalidStory = await post('contribute', submission({story: '多行\n回忆'}));
  assert.equal(invalidStory.status, 422);
  assert.equal((await getJson('/api/draft')).data.revision, 0);
});

test('proposal and merge routes keep the working draft untouched until an explicit resolve', async t => {
  const {post, getJson} = await api(t);
  const left = await post('propose', {revision: 0, area: section, name: '甲提案',
    picks: [textCard, imageCard]});
  const right = await post('propose', {revision: 0, area: section, name: '乙提案',
    picks: [{id: 'steps', mode: 'image'}, imageCard]});
  assert.equal(left.status, 201);
  assert.equal(right.status, 201);
  const board = await getJson('/api/proposals');
  assert.equal(board.status, 200);
  assert.deepEqual(board.data.map(row => row.name).sort(), ['乙提案', '甲提案'].sort());
  const detail = await getJson('/api/proposals/' + left.content.proposal.id);
  assert.equal(detail.data.name, '甲提案');
  assert.equal(detail.data.diff[0].draft.some(row => Object.hasOwn(row, 'story')), false);
  assert.equal((await getJson('/api/proposals/proposal-missing')).status, 404);
  assert.equal((await getJson('/api/draft')).data.revision, 0);
  const checked = await post('review', {revision: 0,
    proposals: [left.content.proposal.id, right.content.proposal.id]});
  assert.equal(checked.status, 201);
  assert.equal(checked.content.merge.conflicts, 1);
  const merge = await getJson('/api/merges/' + checked.content.merge.id);
  assert.equal(merge.data.conflicts[0].type, 'position');
  assert.equal((await getJson('/api/merges/' + checked.content.merge.id + '/stands/steps')).data.title,
    '雨后数台阶');
  assert.equal((await getJson('/api/merges/' + checked.content.merge.id + '/stands/ties')).status, 404);
  assert.equal((await getJson('/api/merges/nope')).status, 404);
  assert.equal((await getJson('/api/draft')).data.revision, 0);
  const open = await post('resolve', {revision: 0, merge: checked.content.merge.id, decisions: []});
  assert.equal(open.status, 409);
  assert.equal(open.content.code, 'merge_unresolved');
  const blocked = await post('publish', {revision: 0, name: '未裁决'});
  assert.equal(blocked.status, 409);
  assert.equal(blocked.content.code, 'merge_unresolved');
  const done = await post('resolve', {revision: 0, merge: checked.content.merge.id,
    decisions: [{conflict: merge.data.conflicts[0].id, choice: 'steps'}]});
  assert.equal(done.status, 201);
  assert.equal((await getJson('/api/draft')).data.revision, 1);
  const volume = await post('publish', {revision: 1, name: '合入刊'});
  assert.equal(volume.status, 201);
  assert.equal(volume.content.volume.proposals.merges[0].id, checked.content.merge.id);
});

test('a proposal cannot force private artwork or bypass the licence on a plain layout save', async t => {
  const {post, getJson, get} = await api(t);
  const proposal = await post('propose', {revision: 0, area: section, name: '无授权',
    picks: [{id: 'ties', mode: 'text'}, {id: 'steps', mode: 'image'}]});
  assert.equal(proposal.status, 201);
  assert.equal((await getJson('/api/art/' + (await import('../archives/art.js')).artKey('steps') + '/detail.png')).status, 404);
  assert.equal((await post('layout', {revision: 0, area: section,
    picks: [{id: 'ties', mode: 'text'}]})).content.code, 'permission');
  const card = await getJson('/api/proposals/' + proposal.content.proposal.id + '/' + section + '/ties');
  assert.equal(card.data.consent, 'none');
  assert.deepEqual(card.data.allowed, {text: false, image: false});
  assert.equal((await getJson('/api/proposals/' + proposal.content.proposal.id + '/' + section + '/missing')).status, 404);
});
