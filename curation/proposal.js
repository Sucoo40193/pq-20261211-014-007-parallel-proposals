import {randomUUID} from 'node:crypto';
import {areas, area} from '../archives/collection.js';
import {canDisplay, known, requireRule, text} from './rules.js';

export function sameSequence(left = [], right = []) {
  return JSON.stringify(left) === JSON.stringify(right);
}

export function cardSummary(posts, entry) {
  const post = posts.get(entry.id);
  return {
    id: entry.id, title: post?.title ?? entry.id,
    nickname: post?.nickname ?? null, mode: entry.mode,
    consent: post?.consent ?? null,
  };
}

/**
 * Structural validation shared by proposals and draft writes. A proposal is a
 * back-office artefact and may intentionally carry a card without a public
 * licence so that the merge review can name the conflict; draft writes always
 * ask for the licence check as well.
 */
export function validateSequence(posts, section, picks, {permission = false} = {}) {
  const spec = known(section);
  requireRule(Array.isArray(picks) && picks.length <= spec.limit, 'capacity', '展段最多三张明信片');
  const selected = new Set();
  return picks.map(entry => {
    requireRule(entry && typeof entry.id === 'string', 'invalid_card', '未选择有效明信片', 422);
    const post = posts.get(entry.id);
    requireRule(post?.area === section, 'wrong_area', '明信片属于另一展段');
    requireRule(!selected.has(entry.id), 'duplicated_card', '同一张明信片只占一个展位');
    requireRule(entry.mode === 'text' || entry.mode === 'image', 'bad_mode', '明信片展示方式不正确', 422);
    if (permission) {
      requireRule(canDisplay(post, entry.mode), 'permission', '投稿没有这个展示许可', 409, {id: entry.id});
    }
    selected.add(entry.id);
    return {id: entry.id, mode: entry.mode};
  });
}

function desiredSlots(baseSlots, input, posts) {
  if (input.slots !== undefined) {
    requireRule(input.slots && typeof input.slots === 'object' && !Array.isArray(input.slots),
      'bad_slots', '请提交完整的展段排版', 422);
    for (const key of Object.keys(input.slots)) known(key);
    return Object.fromEntries(areas.map(spec => [spec.id,
      input.slots[spec.id] === undefined ? baseSlots[spec.id]
        : validateSequence(posts, spec.id, input.slots[spec.id])]));
  }
  requireRule(typeof input.area === 'string', 'missing_area', '请选择要改版的展段', 422);
  const spec = known(input.area);
  return {...baseSlots, [spec.id]: validateSequence(posts, spec.id, input.picks)};
}

export function createProposal(baseState, posts, input, at) {
  const name = typeof input.name === 'string' && input.name.trim()
    ? text(input.name, '提案名称', 56) : '改版提案 · 工作稿 ' + baseState.revision;
  const slots = desiredSlots(baseState.slots, input, posts);
  const changes = areas.filter(spec => !sameSequence(baseState.slots[spec.id], slots[spec.id]))
    .map(spec => spec.id);
  requireRule(changes.length, 'unchanged', '提案与基准工作稿没有差异');
  return {
    id: 'proposal-' + randomUUID().replaceAll('-', ''),
    name, base: baseState.revision, created: at ?? new Date().toISOString(),
    changes, slots,
    baseSlots: Object.fromEntries(areas.map(spec => [spec.id, baseState.slots[spec.id]])),
    status: 'open', mergedInto: null,
  };
}

export function proposalSummary(record) {
  return {
    id: record.id, name: record.name, base: record.base, changes: record.changes,
    created: record.created, status: record.status, mergedInto: record.mergedInto ?? null,
  };
}

export function proposalDetail(record, posts) {
  const diff = record.changes.map(id => {
    const spec = area(id);
    const before = record.baseSlots[id] ?? [];
    const after = record.slots[id] ?? [];
    const was = new Map(before.map((entry, index) => [entry.id, {...entry, order: index + 1}]));
    const now = new Set(after.map(entry => entry.id));
    return {
      id, area: spec.title, capacity: spec.limit,
      draft: after.map((entry, index) => {
        const original = was.get(entry.id);
        const change = !original ? 'added' : original.mode !== entry.mode ? 'format'
          : original.order === index + 1 ? 'same' : 'moved';
        return {...cardSummary(posts, entry), order: index + 1, change,
          was: original?.order ?? null, before: original?.mode ?? null};
      }),
      dropped: before.filter(entry => !now.has(entry.id)).map((entry, index) => ({
        ...cardSummary(posts, entry), order: index + 1,
      })),
    };
  });
  return {...proposalSummary(record), diff};
}

export function inspectProposalCard(record, section, key, posts) {
  known(section);
  const post = posts.get(key);
  requireRule(post?.area === section, 'missing_letter', '在该段找不到这封来信', 404);
  const involved = [record.baseSlots[section], record.slots[section]]
    .some(picks => picks?.some(entry => entry.id === key));
  requireRule(involved, 'not_in_proposal', '这份提案没有用到该明信片', 404);
  const picked = [record.baseSlots[section], record.slots[section]]
    .flatMap(picks => picks?.filter(entry => entry.id === key) ?? []);
  return {
    id: key, area: section, title: post.title, story: post.story, nickname: post.nickname,
    consent: post.consent, proposed: [...new Set(picked.map(entry => entry.mode))],
    allowed: {text: canDisplay(post, 'text'), image: canDisplay(post, 'image')},
  };
}
