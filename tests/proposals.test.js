import assert from 'node:assert/strict';
import {test} from 'node:test';
import {desk, imageCard, section, textCard} from './helpers.js';
import {artKey} from '../archives/art.js';
import {listOf} from '../curation/rules.js';

function propose(ledger, key, body) {
  return ledger.commit('propose', key, body);
}

function review(ledger, key, ids, revision) {
  return ledger.commit('review', key, {revision, proposals: ids});
}

function pick(ledger, key, area, picks, revision) {
  return ledger.commit('layout', key, {area, picks, revision});
}

test('a named proposal is stored apart from the working draft and keeps its base', t => {
  const ledger = desk(t);
  const before = ledger.draft();
  const made = propose(ledger, 'proposal-first', {revision: 0,
    area: section, picks: [textCard, imageCard], name: '甲 · 看台重排'});
  assert.deepEqual(ledger.draft().slots, before.slots);
  assert.equal(ledger.draft().revision, 0);
  assert.equal(made.proposal.base, 0);
  assert.deepEqual(made.proposal.changes, [section]);
  const held = ledger.proposal(made.proposal.id);
  assert.equal(held.name, '甲 · 看台重排');
  assert.deepEqual(held.diff.map(row => row.id), [section]);
  assert.deepEqual(held.diff[0].draft.map(row => [row.id, row.change, row.order]),
    [['chalk', 'added', 1], ['north-gate', 'moved', 2]]);
  assert.equal(held.diff[0].draft.some(row => Object.hasOwn(row, 'story')), false);
  assert.equal(ledger.proposals().length, 1);
});

test('a proposal composed on a stale layout can be saved without overwriting the main draft', t => {
  const ledger = desk(t);
  pick(ledger, 'main-first', section, [textCard, imageCard], 0);
  assert.equal(ledger.draft().revision, 1);
  const saved = propose(ledger, 'proposal-stale', {revision: 0, area: section,
    picks: [{id: 'steps', mode: 'image'}], name: '旧版提案'});
  assert.equal(saved.proposal.base, 0);
  assert.deepEqual(ledger.draft().slots[section], [textCard, imageCard]);
  const carried = propose(ledger, 'proposal-carried', {revision: 0, area: section,
    picks: [{id: 'steps', mode: 'image'}], name: '重开转存',
    baseSlots: {stands: [imageCard], loop: [{id: 'rounds', mode: 'image'}],
      lights: [{id: 'dusk', mode: 'image'}]}});
  assert.equal(carried.proposal.base, 0);
  assert.deepEqual(ledger.draft().slots[section], [textCard, imageCard]);
  assert.deepEqual(ledger.proposal(carried.proposal.id).diff[0].dropped.map(row => row.id), ['north-gate']);
});

test('two disjoint proposals merge without conflicts and record their attribution', t => {
  const ledger = desk(t);
  const first = propose(ledger, 'proposal-stands', {revision: 0, area: section,
    picks: [textCard, imageCard], name: '看台提案'});
  const second = propose(ledger, 'proposal-lights', {revision: 0, area: 'lights',
    picks: [{id: 'ribbon', mode: 'text'}], name: '灯下提案'});
  const checked = review(ledger, 'merge-disjoint', [first.proposal.id, second.proposal.id], 0);
  assert.equal(checked.merge.conflicts, 0);
  assert.equal(checked.merge.unresolved, 0);
  const detail = ledger.merge(checked.merge.id);
  assert.deepEqual(detail.sections.map(row => [row.id, row.state]), [['stands', 'adopted'], ['lights', 'adopted']]);
  const merged = ledger.commit('resolve', 'merge-disjoint-resolve', {revision: 0,
    merge: checked.merge.id, decisions: []});
  assert.equal(merged.revision, 1);
  assert.deepEqual(ledger.draft().slots[section], [textCard, imageCard]);
  assert.deepEqual(ledger.draft().slots.lights, [{id: 'ribbon', mode: 'text'}]);
  assert.equal(ledger.draft().slots.loop[0].id, 'rounds');
  const credits = merged.merge;
  assert.equal(credits.status, 'resolved');
  assert.equal(credits.draftRevision, 1);
  const tray = ledger.catalogue(section);
  assert.deepEqual(tray.credits.chalk.map(item => item.name), ['看台提案']);
});

test('the same position contested by two proposals is listed and must be decided', t => {
  const ledger = desk(t);
  const left = propose(ledger, 'proposal-left', {revision: 0, area: section,
    picks: [textCard, imageCard], name: '甲提案'});
  const right = propose(ledger, 'proposal-right', {revision: 0, area: section,
    picks: [{id: 'steps', mode: 'image'}, imageCard], name: '乙提案'});
  const checked = review(ledger, 'merge-position', [left.proposal.id, right.proposal.id], 0);
  const detail = ledger.merge(checked.merge.id);
  assert.equal(detail.conflicts.length, 1);
  const conflict = detail.conflicts[0];
  assert.equal(conflict.type, 'position');
  assert.deepEqual(conflict.details.position, 1);
  assert.deepEqual(conflict.options.slice().sort(), ['chalk', 'steps'].sort(),
    'keeping the current card is not offered because north-gate already settles at position 2');
  assert.throws(() => ledger.commit('resolve', 'merge-position-open', {revision: 0,
    merge: checked.merge.id, decisions: []}), error => error.code === 'merge_unresolved' &&
      error.details.conflicts.length === 1);
  assert.equal(ledger.draft().revision, 0);
  const merged = ledger.commit('resolve', 'merge-position-done', {revision: 0,
    merge: checked.merge.id, decisions: [{conflict: conflict.id, choice: 'steps'}]});
  assert.equal(merged.revision, 1);
  assert.deepEqual(ledger.draft().slots[section].map(entry => entry.id), ['steps', 'north-gate']);
});

test('a union that exceeds three seats becomes a capacity conflict with explicit drops', t => {
  const ledger = desk(t);
  const left = propose(ledger, 'proposal-capacity-a', {revision: 0, area: section,
    picks: [textCard, {id: 'steps', mode: 'image'}], name: '左提案'});
  const right = propose(ledger, 'proposal-capacity-b', {revision: 0, area: section,
    picks: [{id: 'ties', mode: 'text'}, {id: 'steps', mode: 'image'}], name: '右提案'});
  const checked = review(ledger, 'merge-capacity', [left.proposal.id, right.proposal.id], 0);
  const detail = ledger.merge(checked.merge.id);
  const capacity = detail.conflicts.find(item => item.type === 'capacity');
  assert.ok(capacity, JSON.stringify(detail.conflicts));
  assert.equal(capacity.details.limit, 3);
  assert.ok(capacity.options.every(choice => choice.startsWith('keep:')));
  const others = detail.conflicts.filter(item => item.id !== capacity.id);
  const keep = capacity.options[0];
  const merged = ledger.commit('resolve', 'merge-capacity-done', {revision: 0,
    merge: checked.merge.id, decisions: [{conflict: capacity.id, choice: keep},
      ...others.map(item => ({conflict: item.id, choice: item.options[0]}))]});
  assert.ok(ledger.draft().slots[section].length <= 3);
  assert.ok(merged.revision >= 1);
});

test('one card carrying two display modes is listed as a format conflict', t => {
  const ledger = desk(t);
  const left = propose(ledger, 'proposal-format-image', {revision: 0, area: section,
    picks: [{id: 'north-gate', mode: 'image'}, textCard], name: '图文提案'});
  const right = propose(ledger, 'proposal-format-text', {revision: 0, area: section,
    picks: [{id: 'north-gate', mode: 'text'}, textCard], name: '文字提案'});
  const checked = review(ledger, 'merge-format', [left.proposal.id, right.proposal.id], 0);
  const detail = ledger.merge(checked.merge.id);
  const conflict = detail.conflicts.find(item => item.type === 'format');
  assert.ok(conflict, JSON.stringify(detail.conflicts));
  assert.deepEqual(conflict.options, ['text', 'image', 'drop']);
  assert.throws(() => ledger.commit('resolve', 'merge-format-open', {revision: 0,
    merge: checked.merge.id, decisions: []}), {code: 'merge_unresolved'});
  ledger.commit('resolve', 'merge-format-done', {revision: 0, merge: checked.merge.id,
    decisions: [{conflict: conflict.id, choice: 'image'}]});
  assert.deepEqual(ledger.draft().slots[section], [{id: 'north-gate', mode: 'image'}, textCard]);
});

test('a card without public licence cannot be merged without an explicit decision', t => {
  const ledger = desk(t);
  const proposal = propose(ledger, 'proposal-permission', {revision: 0, area: section,
    picks: [imageCard, {id: 'steps', mode: 'image'}, {id: 'ties', mode: 'text'}], name: '夹带无授权稿'});
  const checked = review(ledger, 'merge-permission', [proposal.proposal.id], 0);
  const detail = ledger.merge(checked.merge.id);
  const conflict = detail.conflicts.find(item => item.type === 'permission');
  assert.ok(conflict, JSON.stringify(detail.conflicts));
  assert.equal(conflict.details.card, 'ties');
  assert.deepEqual(conflict.options, ['drop']);
  assert.throws(() => ledger.commit('resolve', 'merge-permission-open', {revision: 0,
    merge: checked.merge.id, decisions: []}), {code: 'merge_unresolved'});
  assert.throws(() => ledger.commit('resolve', 'merge-permission-bad', {revision: 0,
    merge: checked.merge.id, decisions: [{conflict: conflict.id, choice: 'text'}]}), {code: 'bad_decision'});
  ledger.commit('resolve', 'merge-permission-drop', {revision: 0, merge: checked.merge.id,
    decisions: [{conflict: conflict.id, choice: 'drop'}]});
  assert.deepEqual(ledger.draft().slots[section].map(row => row.id), ['north-gate', 'steps']);
});

test('an unresolved review blocks publication even after an unrelated layout edit', t => {
  const ledger = desk(t);
  const proposal = propose(ledger, 'proposal-hold', {revision: 0, area: section,
    picks: [imageCard, {id: 'steps', mode: 'image'}, {id: 'ties', mode: 'text'}], name: '待裁决'});
  const checked = review(ledger, 'merge-hold', [proposal.proposal.id], 0);
  pick(ledger, 'hold-unrelated', 'loop', [{id: 'bench', mode: 'text'}], 0);
  assert.throws(() => ledger.commit('publish', 'hold-publish', {revision: 1, name: '未裁决刊'}),
    error => error.code === 'merge_unresolved' && error.details.merges.length === 1);
  assert.equal(ledger.proof().pending.length, 1);
  const detail = ledger.merge(checked.merge.id);
  const conflict = detail.conflicts.find(item => item.type === 'permission');
  ledger.commit('resolve', 'merge-hold-done', {revision: 1, merge: checked.merge.id,
    decisions: [{conflict: conflict.id, choice: 'drop'}]});
  const issued = ledger.commit('publish', 'hold-publish', {revision: 2, name: '已裁决刊'});
  assert.equal(issued.volume.version, 2);
  assert.notEqual(issued.volume.proposals.merges.length, 0);
  assert.equal(issued.volume.proposals.merges[0].id, checked.merge.id);
});

test('a merge review cannot be applied after a third party rewrites the base draft', t => {
  const ledger = desk(t);
  const proposal = propose(ledger, 'proposal-race', {revision: 0, area: section,
    picks: [textCard, imageCard], name: '竞态提案'});
  const checked = review(ledger, 'merge-race', [proposal.proposal.id], 0);
  pick(ledger, 'race-third-party', section, [imageCard, textCard], 0);
  assert.throws(() => ledger.commit('resolve', 'merge-race-late', {revision: 1,
    merge: checked.merge.id, decisions: []}),
  error => error.code === 'stale_draft' && error.details.mergeBase === 0);
  assert.deepEqual(ledger.draft().slots[section], [imageCard, textCard]);
});

test('proposal saving and resolving are idempotent under x-edit and repeat safely', t => {
  const ledger = desk(t);
  const proposal = propose(ledger, 'proposal-replay', {revision: 0, area: section,
    picks: [textCard, imageCard], name: '重复提案'});
  const again = ledger.commit('propose', 'proposal-replay', {revision: 0, area: section,
    picks: [textCard, imageCard], name: '重复提案'});
  assert.deepEqual(again, {...proposal, replay: true});
  const checked = review(ledger, 'merge-replay', [proposal.proposal.id], 0);
  const resolved = ledger.commit('resolve', 'merge-replay-resolve', {revision: 0,
    merge: checked.merge.id, decisions: []});
  const replay = ledger.commit('resolve', 'merge-replay-resolve', {revision: 0,
    merge: checked.merge.id, decisions: []});
  assert.deepEqual(replay, {...resolved, replay: true});
  assert.throws(() => ledger.commit('resolve', 'merge-replay-resolve', {revision: 0,
    merge: checked.merge.id, decisions: [{conflict: 'conflict-1', choice: 'keep'}]}),
  {code: 'duplicate_request'});
  assert.throws(() => review(ledger, 'merge-replay-again', [proposal.proposal.id], 1),
    {code: 'proposal_merged'});
});

test('a published volume keeps its proposal attribution and per-card sources', t => {
  const ledger = desk(t);
  const proposal = propose(ledger, 'proposal-credit', {revision: 0, area: section,
    picks: [textCard, imageCard], name: '署名提案'});
  const checked = review(ledger, 'merge-credit', [proposal.proposal.id], 0);
  ledger.commit('resolve', 'merge-credit-done', {revision: 0, merge: checked.merge.id, decisions: []});
  const issued = ledger.commit('publish', 'credit-publish', {revision: 1, name: '合入刊'});
  assert.deepEqual(issued.volume.proposals.merges.map(row => row.id), [checked.merge.id]);
  assert.deepEqual(issued.volume.proposals.credits[section].chalk.map(row => row.name), ['署名提案']);
  const stored = ledger.volume(null);
  assert.deepEqual(stored.proposals.merges.map(row => row.id), [checked.merge.id]);
  const publicView = listOf(stored);
  assert.equal(publicView.proposals.merges[0].id, checked.merge.id);
  assert.equal(publicView.sections.find(row => row.id === section).count, 2);
});

test('a proposal can carry a whole three-section layout and diff only changed areas', t => {
  const ledger = desk(t);
  const made = propose(ledger, 'proposal-full', {revision: 0, name: '全稿改版', slots: {
    stands: [textCard, imageCard],
    loop: [{id: 'rounds', mode: 'image'}, {id: 'bench', mode: 'text'}],
    lights: [{id: 'dusk', mode: 'image'}],
  }});
  assert.deepEqual(made.proposal.changes.sort(), ['loop', 'stands'].sort());
  assert.deepEqual(ledger.draft().slots.loop, [{id: 'rounds', mode: 'image'}]);
  const checked = review(ledger, 'merge-full', [made.proposal.id], 0);
  assert.equal(checked.merge.conflicts, 0);
  ledger.commit('resolve', 'merge-full-done', {revision: 0, merge: checked.merge.id, decisions: []});
  assert.deepEqual(ledger.draft().slots.loop.map(row => row.id), ['rounds', 'bench']);
  assert.deepEqual(ledger.draft().slots.lights.map(row => row.id), ['dusk']);
});

test('a proposal touching a section rewritten after its base is detected as stale at review', t => {
  const ledger = desk(t);
  const proposal = propose(ledger, 'proposal-old-base', {revision: 0, area: section,
    picks: [textCard, imageCard], name: '旧基准'});
  pick(ledger, 'rewrite-after-base', section, [imageCard, textCard], 0);
  const checked = review(ledger, 'merge-stale', [proposal.proposal.id], 1);
  const detail = ledger.merge(checked.merge.id);
  assert.ok(detail.conflicts.length >= 1);
  assert.throws(() => ledger.commit('resolve', 'merge-stale-open', {revision: 1,
    merge: checked.merge.id, decisions: []}), {code: 'merge_unresolved'});
});

test('artwork outside the published editions never becomes fetchable through proposals', t => {
  const ledger = desk(t);
  propose(ledger, 'proposal-art', {revision: 0, area: section,
    picks: [imageCard, {id: 'steps', mode: 'image'}], name: '图样提案'});
  assert.equal(ledger.artwork(artKey('steps')), false);
  assert.equal(ledger.artwork(artKey('north-gate')), true);
});

test('attribution follows the merged section and is not carried into a later volume', t => {
  const ledger = desk(t);
  const proposal = propose(ledger, 'proposal-credit-life', {revision: 0, area: section,
    picks: [textCard, imageCard], name: '署名提案'});
  const checked = review(ledger, 'merge-credit-life', [proposal.proposal.id], 0);
  ledger.commit('resolve', 'merge-credit-life-done', {revision: 0, merge: checked.merge.id, decisions: []});
  const first = ledger.commit('publish', 'credit-life-one', {revision: 1, name: '第一次合入刊'});
  assert.equal(first.volume.proposals.merges[0].id, checked.merge.id);
  assert.throws(() => ledger.commit('publish', 'credit-life-two', {revision: 1, name: '直接再签发'}),
    {code: 'already_published'});
  ledger.commit('layout', 'credit-life-edit', {revision: 1, area: section, picks: [textCard]});
  const later = ledger.commit('publish', 'credit-life-four', {revision: 2, name: '改写后刊'});
  assert.deepEqual(later.volume.proposals.merges, []);
  assert.deepEqual(later.volume.proposals.credits, {});
  assert.equal(ledger.proof().merge, null);
});
