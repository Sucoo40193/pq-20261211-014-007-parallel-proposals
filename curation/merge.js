import {randomUUID} from 'node:crypto';
import {areas} from '../archives/collection.js';
import {canDisplay, requireRule} from './rules.js';

const maxProposals = 3;
export const emptyChoice = '@none';

export function sameEntry(left, right) {
  return (left?.id ?? null) === (right?.id ?? null) && (left?.mode ?? null) === (right?.mode ?? null);
}

function sameSequence(left = [], right = []) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function cardOf(posts, id) {
  return posts.get(id) ?? null;
}

function modeName(mode) {
  return mode === 'image' ? '图文' : '文字';
}

function titleOf(posts, entry) {
  const post = cardOf(posts, entry.id);
  return (post?.title ?? entry.id) + '（' + modeName(entry.mode) + '）';
}

function rowOf(posts, entry, index) {
  const post = cardOf(posts, entry.id);
  return {
    id: entry.id, title: post?.title ?? entry.id, nickname: post?.nickname ?? null,
    mode: entry.mode, order: index + 1, consent: post?.consent ?? null,
  };
}

function uniqueById(list) {
  const seen = new Set();
  const output = [];
  for (const item of list) {
    if (item && !seen.has(item.id)) {
      seen.add(item.id);
      output.push(item);
    }
  }
  return output;
}

function combinations(ids, count) {
  if (count <= 0 || count > ids.length) return [];
  const output = [];
  function walk(start, picked) {
    if (picked.length === count) {
      output.push(picked.slice());
      return;
    }
    for (let i = start; i < ids.length; i++) {
      picked.push(ids[i]);
      walk(i + 1, picked);
      picked.pop();
    }
  }
  walk(0, []);
  return output;
}

/**
 * Three-way merge of one section. Positions no selected proposal changed
 * relative to its own base keep the host's current draft. Positions whose
 * intents agree resolve silently; contested or incompatible positions become
 * numbered conflicts and are left as placeholders for an explicit decision.
 */
function mergePositions(spec, current, relevant, posts, addConflict) {
  const length = Math.max(current.length, ...relevant.flatMap(proposal =>
    [proposal.before.length, proposal.after.length]));
  const candidate = new Array(length).fill(null);
  const open = [];
  for (let index = 0; index < length; index++) {
    const original = current[index] ? {...current[index]} : null;
    const intents = relevant.map(proposal => ({
      proposal,
      before: proposal.before[index] ?? null,
      after: proposal.after[index] ?? null,
    })).filter(intent => !sameEntry(intent.before, intent.after));
    if (!intents.length) {
      candidate[index] = original;
      continue;
    }
    const desired = uniqueById(intents.map(intent => intent.after).filter(Boolean));
    const ids = new Set(desired.map(entry => entry.id));
    const removing = intents.some(intent => !intent.after);
    const compatible = intents.every(intent =>
      sameEntry(original, intent.before) || sameEntry(original, intent.after));
    if (ids.size === 1 && !removing && compatible) {
      candidate[index] = {...desired[0]};
      continue;
    }
    if (!ids.size && removing && compatible) {
      candidate[index] = null;
      continue;
    }
    open.push({index, original, desired, removing, intents});
    candidate[index] = original;
  }

  // Settling two independent positions on the same card would silently
  // duplicate it. Expose every repeated card as a normal position conflict.
  // Only settled positions count; an open position still holds its old card
  // as a placeholder and does not reserve anything.
  const pendingIndex = new Set(open.map(item => item.index));
  const counts = new Map();
  for (const [index, entry] of candidate.entries()) {
    if (!entry || pendingIndex.has(index)) continue;
    counts.set(entry.id, (counts.get(entry.id) ?? 0) + 1);
  }
  for (let index = 0; index < length; index++) {
    const entry = candidate[index];
    if (!entry || counts.get(entry.id) < 2) continue;
    if (pendingIndex.has(index)) continue;
    open.push({
      index, original: current[index] ? {...current[index]} : null,
      desired: [entry], removing: false, intents: [], repeated: true,
    });
    pendingIndex.add(index);
  }

  // A placeholder may hold the current card only once. If the same current
  // card is also a pending conflict elsewhere, later placeholders stay empty
  // until the host decides.
  const held = new Set(candidate.filter((entry, index) => entry &&
    !open.some(item => item.index === index)).map(entry => entry.id));
  for (const {index, original, desired, removing, intents, repeated} of open.sort((a, b) => a.index - b.index)) {
    const options = ['keep'];
    const labels = {
      keep: original ? '保留当前第 ' + (index + 1) + ' 位 · ' + titleOf(posts, original)
        : '第 ' + (index + 1) + ' 位留空',
    };
    const modes = {};
    for (const entry of desired) {
      (modes[entry.id] ??= []).push(entry.mode);
      options.push(entry.id);
      labels[entry.id] = '采用 ' + titleOf(posts, entry);
    }
    if (removing) {
      options.push(emptyChoice);
      labels[emptyChoice] = '第 ' + (index + 1) + ' 位留空';
    }
    if (original && held.has(original.id)) {
      // Keeping the current card here would duplicate a card another position
      // already holds, so it is not a legal choice.
      const at = options.indexOf('keep');
      if (at >= 0) options.splice(at, 1);
      delete labels.keep;
    }
    addConflict('position', repeated
      ? '第 ' + (index + 1) + ' 展位与另一展位争用同一张明信片。'
      : desired.length > 1
        ? '第 ' + (index + 1) + ' 展位有 ' + desired.length + ' 张明信片争抢。'
        : '第 ' + (index + 1) + ' 展位的改版需要确认取舍。',
    options, labels, {
      position: index + 1, cards: desired.map(entry => entry.id), modes,
      proposals: [...new Set(intents.map(intent => intent.proposal.id))],
    });
    if (original && !held.has(original.id)) {
      candidate[index] = original;
      held.add(original.id);
    } else {
      candidate[index] = null;
    }
  }
  return candidate;
}

function removeUnlicensed(sequence, posts) {
  return sequence.filter(entry => canDisplay(cardOf(posts, entry.id), entry.mode))
    .map(entry => ({...entry}));
}

function reviewSection(spec, current, relevant, posts, register) {
  const section = {
    id: spec.id, area: spec.title, capacity: spec.limit,
    current: current.map(entry => ({...entry})),
    proposals: relevant.map(proposal => ({
      id: proposal.id, name: proposal.name,
      before: (proposal.baseSlots[spec.id] ?? []).map(entry => ({...entry})),
      after: (proposal.slots[spec.id] ?? []).map(entry => ({...entry})),
    })),
    adopted: relevant.map(proposal => proposal.id),
    candidate: current.map(entry => ({...entry})),
    conflicts: [], state: relevant.length ? 'adopted' : 'unchanged',
  };
  if (!relevant.length) return section;
  const add = (type, message, options, labels, details) => {
    const conflict = {
      id: 'conflict-' + register.count++,
      type, section: spec.id, area: spec.title, message, options, labels, details,
    };
    section.conflicts.push(conflict);
    register.all.push(conflict);
    return conflict;
  };

  const fresh = relevant.filter(proposal => sameSequence(proposal.baseSlots[spec.id], current));
  if (relevant.length === 1 && fresh.length === 1) {
    section.candidate = relevant[0].slots[spec.id].map(entry => ({...entry}));
  } else {
    section.candidate = mergePositions(spec, section.current, section.proposals, posts, add);
    // A proposal composed against an older section may not be merged blindly.
    // If one of its untouched positions no longer exists on the main draft, the
    // host must confirm the whole section before it can be adopted.
    const stale = relevant.filter(proposal => !fresh.includes(proposal) &&
      !(proposal.before ?? []).every((entry, index) => sameEntry(entry, section.current[index])));
    if (stale.length && !section.conflicts.length) {
      add('stale', '提案「' + stale[0].name + '」基于较早的展段排版，需要确认取舍。',
        ['keep', ...stale.map(proposal => 'take:' + proposal.id)], {
          keep: '保留当前工作稿',
          ...Object.fromEntries(stale.map(proposal => ['take:' + proposal.id,
            '整体采用提案「' + proposal.name + '」'])),
        }, {proposals: stale.map(proposal => proposal.id)});
    }
  }
  section.candidate = section.candidate.map(entry => entry ? {...entry} : null);

  // "Keep the current card" is not a legal choice when another position
  // already holds the same card in the merged candidate.
  for (const conflict of section.conflicts) {
    if (conflict.type !== 'position' || !conflict.options.includes('keep')) continue;
    const index = conflict.details.position - 1;
    const original = section.current[index];
    if (!original) continue;
    const repeated = section.candidate.some((entry, at) => at !== index && entry?.id === original.id);
    if (!repeated) continue;
    conflict.options = conflict.options.filter(choice => choice !== 'keep');
    delete conflict.labels.keep;
  }

  const afterEntries = relevant.flatMap(proposal => proposal.slots[spec.id] ?? []);
  // Only what the merge could actually emit counts here. A proposal's base
  // snapshot is not part of the result, so its modes and licences must not
  // raise conflicts on their own.
  const everyEntry = [...section.current, ...section.candidate, ...afterEntries].filter(Boolean);
  const present = uniqueById(everyEntry);
  const possible = uniqueById([...present,
    ...section.conflicts.filter(conflict => conflict.type === 'position')
      .flatMap(conflict => conflict.details.cards.map(id => ({id, mode: 'text'})))]);

  const modes = new Map();
  for (const entry of everyEntry) {
    if (!modes.has(entry.id)) modes.set(entry.id, new Set());
    modes.get(entry.id).add(entry.mode);
  }
  for (const [id, values] of modes) {
    if (values.size <= 1) continue;
    const post = cardOf(posts, id);
    const allowed = ['text', 'image'].filter(mode => canDisplay(post, mode));
    add('format', '同一张明信片在合并稿中有不同的展示方式：「' + (post?.title ?? id) + '」。',
      [...allowed, 'drop'], {text: '统一为文字展签', image: '统一为图文展签', drop: '移出合并稿'},
      {card: id, modes: [...values]});
  }

  const checked = new Set();
  for (const entry of present) {
    if (checked.has(entry.id)) continue;
    checked.add(entry.id);
    const post = cardOf(posts, entry.id);
    const used = everyEntry.filter(item => item.id === entry.id);
    if (used.every(item => canDisplay(post, item.mode))) continue;
    const allowed = ['text', 'image'].filter(mode => canDisplay(post, mode));
    add('permission', '「' + (post?.title ?? entry.id) + '」没有公开授权，不能进入正式展刊。',
      ['drop', ...allowed], {
        drop: '移出合并稿', text: '改为文字展签', image: '改为图文展签',
      }, {
        card: entry.id, consent: post?.consent ?? null,
        modes: [...new Set(used.map(item => item.mode))],
      });
  }

  if (possible.length > spec.limit) {
    const ids = possible.map(entry => entry.id);
    const keeps = combinations(ids, spec.limit);
    const labels = Object.fromEntries(keeps.map(keep => {
      const drop = ids.filter(id => !keep.includes(id));
      return ['keep:' + keep.join(','),
        '保留 ' + keep.map(id => posts.get(id)?.title ?? id).join('、') +
        '（移出 ' + drop.map(id => posts.get(id)?.title ?? id).join('、') + '）'];
    }));
    add('capacity', '合并后最多会有 ' + possible.length + ' 张明信片，超过每段 ' + spec.limit + ' 席。',
      keeps.map(keep => 'keep:' + keep.join(',')), labels,
      {cards: ids, limit: spec.limit});
  }

  section.state = section.conflicts.length ? 'conflict' : 'adopted';
  return section;
}

export function reviewMerge(baseState, proposals, posts) {
  requireRule(Array.isArray(proposals) && proposals.length >= 1 && proposals.length <= maxProposals,
    'bad_merge', '请选择一至三份提案核对', 422);
  requireRule(new Set(proposals.map(proposal => proposal.id)).size === proposals.length,
    'duplicated_proposal', '同一份提案不能重复核对', 422);
  for (const proposal of proposals) {
    requireRule(proposal && typeof proposal.id === 'string' && Array.isArray(proposal.changes) &&
      proposal.baseSlots && typeof proposal.baseSlots === 'object',
    'bad_proposal', '找不到这份改版提案', 404);
    requireRule(proposal.status !== 'merged', 'proposal_merged', '这份提案已经合入过', 409);
    requireRule(proposal.status !== 'withdrawn', 'proposal_withdrawn', '这份提案已经撤回', 409);
  }
  const register = {count: 1, all: []};
  const sections = {};
  for (const spec of areas) {
    const current = (baseState.slots[spec.id] ?? []).map(entry => ({...entry}));
    const relevant = proposals.filter(proposal => proposal.changes.includes(spec.id));
    sections[spec.id] = reviewSection(spec, current, relevant, posts, register);
  }
  return {
    id: 'merge-' + randomUUID().replaceAll('-', ''),
    base: baseState.revision,
    proposals: proposals.map(proposal => ({id: proposal.id, name: proposal.name, base: proposal.base})),
    sections, conflicts: register.all, resolutions: {}, status: 'review',
    createdAt: new Date().toISOString(), draftRevision: null, credits: {},
  };
}

function decisionMap(review, decisions) {
  const chosen = new Map(Object.entries(review.resolutions ?? {}));
  for (const decision of decisions ?? []) {
    requireRule(decision && typeof decision.conflict === 'string' && typeof decision.choice === 'string',
      'bad_decision', '冲突取舍格式不正确', 422);
    const conflict = review.conflicts.find(item => item.id === decision.conflict);
    requireRule(conflict, 'bad_decision', '找不到这项冲突', 422);
    requireRule(conflict.options.includes(decision.choice), 'bad_decision', '冲突取舍不在可选范围内', 422, {
      conflict: conflict.id, options: conflict.options,
    });
    chosen.set(conflict.id, decision.choice);
  }
  return chosen;
}

export function unresolvedConflicts(review) {
  return review.conflicts.filter(conflict => !Object.hasOwn(review.resolutions ?? {}, conflict.id));
}

/**
 * Apply explicit choices and re-check every invariant. This is the only path
 * that may turn a merge review into a working draft; unresolved reviews are
 * rejected here and again when a publication is attempted.
 */
export function resolveMerge(review, decisions, posts) {
  const chosen = decisionMap(review, decisions);
  const unresolved = unresolvedConflicts({...review, resolutions: Object.fromEntries(chosen)});
  requireRule(!unresolved.length, 'merge_unresolved', '仍有冲突未完成明确取舍', 409, {
    conflicts: unresolved.map(conflict => ({
      id: conflict.id, section: conflict.section, message: conflict.message,
    })),
  });
  const slots = {};
  for (const spec of areas) {
    const section = review.sections[spec.id];
    const sequence = section.candidate.map(entry => entry ? {...entry} : null);
    const own = section.conflicts;
    const byType = type => own.filter(conflict => conflict.type === type);
    for (const conflict of byType('position')) {
      const choice = chosen.get(conflict.id);
      const index = conflict.details.position - 1;
      if (choice === 'keep') {
        sequence[index] = section.current[index] ? {...section.current[index]} : null;
      } else if (choice === emptyChoice) {
        sequence[index] = null;
      } else {
        sequence[index] = {
          id: choice,
          mode: conflict.details.modes?.[choice]?.[0] ?? 'text',
        };
      }
    }
    for (const conflict of byType('stale')) {
      const choice = chosen.get(conflict.id);
      if (!choice.startsWith('take:')) continue;
      const proposal = section.proposals.find(item => item.id === choice.slice('take:'.length));
      requireRule(proposal, 'bad_decision', '找不到要采用的提案', 422);
      sequence.length = 0;
      sequence.push(...proposal.after.map(entry => ({...entry})));
    }
    for (const conflict of [...byType('format'), ...byType('permission')]) {
      const choice = chosen.get(conflict.id);
      const id = conflict.details.card;
      if (choice === 'drop') {
        for (let i = 0; i < sequence.length; i++) {
          if (sequence[i]?.id === id) sequence[i] = null;
        }
        continue;
      }
      let found = false;
      for (const entry of sequence) {
        if (entry?.id === id) {
          entry.mode = choice;
          found = true;
        }
      }
      if (!found) sequence.push({id, mode: choice});
    }
    for (const conflict of byType('capacity')) {
      const keep = new Set(chosen.get(conflict.id).slice('keep:'.length).split(','));
      for (let i = 0; i < sequence.length; i++) {
        if (sequence[i] && !keep.has(sequence[i].id)) sequence[i] = null;
      }
    }

    const seen = new Set();
    const final = [];
    for (const entry of sequence.filter(Boolean)) {
      const post = cardOf(posts, entry.id);
      requireRule(post && post.area === spec.id, 'merge_invalid', '合并稿混入了其他展段的明信片',
        409, {section: spec.id, card: entry.id});
      requireRule(!seen.has(entry.id), 'merge_invalid', '合并稿有重复明信片', 409, {
        section: spec.id, card: entry.id,
      });
      requireRule(entry.mode === 'text' || entry.mode === 'image', 'merge_invalid',
        '合并稿展示方式不正确', 409, {section: spec.id, card: entry.id});
      requireRule(canDisplay(post, entry.mode), 'merge_invalid',
        '合并稿仍有未经公开授权的明信片', 409, {section: spec.id, card: entry.id});
      seen.add(entry.id);
      final.push({id: entry.id, mode: entry.mode});
    }
    requireRule(final.length <= spec.limit, 'merge_invalid', '合并稿超过展段席位', 409, {
      section: spec.id, cards: final.map(entry => entry.id), limit: spec.limit,
    });
    slots[spec.id] = final;
  }
  return {slots, resolutions: Object.fromEntries(chosen)};
}

export function mergeCredits(review, slots) {
  const credits = {};
  for (const spec of areas) {
    const section = review.sections[spec.id];
    if (!section?.proposals.length) continue;
    const cards = {};
    for (const entry of slots[spec.id] ?? []) {
      const sources = section.proposals.filter(proposal =>
        proposal.after.some(item => item.id === entry.id));
      if (sources.length) {
        cards[entry.id] = sources.map(proposal => ({id: proposal.id, name: proposal.name}));
      }
    }
    if (Object.keys(cards).length) credits[spec.id] = cards;
  }
  return credits;
}

function summaryOf({id, type, section, area, message, options, labels, details}) {
  return {id, type, section, area, message, options, labels, details};
}

export function mergeSummary(record) {
  return {
    id: record.id, base: record.base, proposals: record.proposals,
    status: record.status, conflicts: record.conflicts.length,
    unresolved: unresolvedConflicts(record).length,
    draftRevision: record.draftRevision ?? null, createdAt: record.createdAt,
  };
}

export function mergeDetail(record, posts) {
  const sections = areas.filter(spec => record.sections[spec.id] &&
    record.sections[spec.id].state !== 'unchanged').map(spec => {
    const section = record.sections[spec.id];
    return {
      id: spec.id, area: spec.title, capacity: spec.limit, state: section.state,
      adopted: section.adopted,
      current: section.current.map((entry, index) => rowOf(posts, entry, index)),
      candidate: section.candidate.filter(Boolean).map((entry, index) => rowOf(posts, entry, index)),
      proposals: section.proposals.map(proposal => ({
        id: proposal.id, name: proposal.name,
        before: proposal.before.map((entry, index) => rowOf(posts, entry, index)),
        after: proposal.after.map((entry, index) => rowOf(posts, entry, index)),
      })),
      conflicts: section.conflicts.map(summaryOf),
    };
  });
  return {
    ...mergeSummary(record), sections,
    conflicts: record.conflicts.map(summaryOf),
    resolutions: record.resolutions ?? {},
  };
}

export function inspectMergeCard(record, section, key, posts) {
  const spec = areas.find(item => item.id === section);
  requireRule(spec, 'unknown_area', '没有这个展段', 404);
  const post = posts.get(key);
  requireRule(post?.area === section, 'missing_letter', '在该段找不到这封来信', 404);
  const data = record.sections[section];
  const sequences = [data?.current, data?.candidate,
    ...(data?.proposals ?? []).flatMap(proposal => [proposal.before, proposal.after])].filter(Boolean);
  const entries = sequences.flat().filter(entry => entry?.id === key);
  requireRule(entries.length, 'not_in_merge', '本次核对没有用到该明信片', 404);
  return {
    id: key, area: section, title: post.title, story: post.story, nickname: post.nickname,
    consent: post.consent, modes: [...new Set(entries.map(entry => entry.mode))],
    allowed: {text: canDisplay(post, 'text'), image: canDisplay(post, 'image')},
  };
}
