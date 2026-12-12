import {DatabaseSync} from 'node:sqlite';
import {examples, areas, abstract} from '../archives/collection.js';
import {artKey} from '../archives/art.js';
import {collect} from '../curation/contribute.js';
import {listIntake, inspectIntake} from '../curation/register.js';
import {contrast, readiness} from '../curation/preview.js';
import {arrange, known, release, listOf, requireRule, canFetchArtwork} from '../curation/rules.js';
import {
  createProposal, inspectProposalCard, proposalDetail, proposalSummary, validateSequence,
} from '../curation/proposal.js';
import {
  inspectMergeCard, mergeCredits, mergeDetail, mergeSummary,
  resolveMerge, reviewMerge, unresolvedConflicts,
} from '../curation/merge.js';

const decode = row => row === undefined ? null : JSON.parse(row.value);
const setup = Object.fromEntries(areas.map(section => [section.id, []]));
const first = {revision: 0, slots: setup};
const examplesById = new Map(examples.map(item => [item.id, {...item, artwork: artKey(item.id)}]));

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
}

function normalise(state) {
  return {
    revision: state.revision,
    slots: Object.fromEntries(areas.map(section =>
      [section.id, (state.slots[section.id] ?? []).map(entry => ({id: entry.id, mode: entry.mode}))])),
  };
}

export function editions(path, clock = () => new Date()) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=2000;
    CREATE TABLE IF NOT EXISTS staging (id INTEGER PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS drafts (revision INTEGER PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS issue (version INTEGER PRIMARY KEY, revision INTEGER UNIQUE NOT NULL, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS letters (id TEXT PRIMARY KEY, area TEXT NOT NULL, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS proposals (id TEXT PRIMARY KEY, status TEXT NOT NULL, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS merges (id TEXT PRIMARY KEY, status TEXT NOT NULL, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS operations (key TEXT PRIMARY KEY, input TEXT NOT NULL, value TEXT NOT NULL);
  `);
  const staging = db.prepare('SELECT value FROM staging WHERE id=1');
  const stage = db.prepare('INSERT INTO staging VALUES (1,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value');
  const draftRow = db.prepare('SELECT value FROM drafts WHERE revision=?');
  const saveDraft = db.prepare('INSERT OR IGNORE INTO drafts VALUES (?,?)');
  const current = db.prepare('SELECT value FROM issue ORDER BY version DESC LIMIT 1');
  const selected = db.prepare('SELECT value FROM issue WHERE version=?');
  const issues = db.prepare('SELECT value FROM issue ORDER BY version DESC');
  const insert = db.prepare('INSERT INTO issue VALUES (?,?,?)');
  const received = db.prepare('SELECT input,value FROM operations WHERE key=?');
  const save = db.prepare('INSERT INTO operations VALUES (?,?,?)');
  const proposalRows = db.prepare('SELECT value FROM proposals ORDER BY rowid DESC');
  const proposalRow = db.prepare('SELECT value FROM proposals WHERE id=?');
  const addProposal = db.prepare('INSERT INTO proposals VALUES (?,?,?)');
  const putProposal = db.prepare('UPDATE proposals SET status=?, value=? WHERE id=?');
  const mergeRows = db.prepare('SELECT value FROM merges ORDER BY rowid DESC');
  const mergeRow = db.prepare('SELECT value FROM merges WHERE id=?');
  const addMerge = db.prepare('INSERT INTO merges VALUES (?,?,?)');
  const putMerge = db.prepare('UPDATE merges SET status=?, value=? WHERE id=?');
  const receivedLetters = db.prepare('SELECT value FROM letters ORDER BY rowid');
  const receive = db.prepare('INSERT INTO letters VALUES (?,?,?)');

  function allPosts() {
    const all = new Map(examplesById);
    for (const row of receivedLetters.all()) {
      const letter = decode(row);
      all.set(letter.id, letter);
    }
    return all;
  }

  function remember(state) {
    saveDraft.run(state.revision, JSON.stringify(normalise(state)));
  }

  function bootstrap() {
    const state = {
      revision: 0,
      slots: {stands: [{id: 'north-gate', mode: 'image'}], loop: [{id: 'rounds', mode: 'image'}],
        lights: [{id: 'dusk', mode: 'image'}]},
    };
    const seed = release(state, examplesById, '初刊 · 走进体育场', 1, '2026-12-11T00:00:00.000Z');
    insert.run(1, seed.from, JSON.stringify(seed));
    stage.run(JSON.stringify(state));
    remember(state);
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!current.get()) bootstrap();
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    db.close();
    throw error;
  }

  function draft() {
    const state = decode(staging.get()) ?? first;
    const published = decode(current.get());
    return {...state, latest: listOf(published), areas};
  }

  function catalogue(id) {
    known(id);
    const state = draft();
    const items = [...allPosts().values()].filter(item => item.area === id).map(abstract);
    return {id, entries: items, picks: state.slots[id], revision: state.revision,
      credits: state.credits?.[id] ?? null};
  }

  function volume(version) {
    const published = decode(version === null ? current.get() : selected.get(version));
    requireRule(published, 'missing_volume', '没有这个展刊', 404);
    return published;
  }

  function bibliography() {
    return issues.all().map(row => listOf(decode(row)));
  }

  function artwork(key) {
    return issues.all().some(row => canFetchArtwork(decode(row), key));
  }

  function baseOf(revision) {
    const found = decode(draftRow.get(revision));
    requireRule(found, 'stale_draft', '提案所依据的工作稿版次已不可用', 409,
      {revision: decode(staging.get())?.revision});
    return found;
  }

  function proposal(id) {
    const found = decode(proposalRow.get(id));
    requireRule(found, 'missing_proposal', '找不到这份改版提案', 404);
    return found;
  }

  function saveProposal(record) {
    if (proposalRow.get(record.id)) putProposal.run(record.status, JSON.stringify(record), record.id);
    else addProposal.run(record.id, record.status, JSON.stringify(record));
  }

  function merge(id) {
    const found = decode(mergeRow.get(id));
    requireRule(found, 'missing_merge', '找不到这次合并核对', 404);
    return found;
  }

  function saveMerge(record) {
    if (mergeRow.get(record.id)) putMerge.run(record.status, JSON.stringify(record), record.id);
    else addMerge.run(record.id, record.status, JSON.stringify(record));
  }

  function allReviews() {
    return mergeRows.all().map(row => decode(row));
  }

  function touchedSections(record) {
    return areas.filter(spec => record.sections?.[spec.id] &&
      record.sections[spec.id].state !== 'unchanged').map(spec => spec.id);
  }

  // A review is only applicable while the sections it touches still match the
  // snapshot it was made from. Unrelated layout changes leave it intact; a
  // rewrite of a touched section supersedes it, so the host must compare again.
  function snapshotCurrent(record, slots) {
    return touchedSections(record).every(id =>
      JSON.stringify((slots[id] ?? []).map(entry => ({id: entry.id, mode: entry.mode}))) ===
      JSON.stringify(record.sections[id].current));
  }

  function retireChanged(slots) {
    for (const record of allReviews()) {
      if (record.status === 'review' && !snapshotCurrent(record, slots)) {
        putMerge.run('superseded', JSON.stringify({...record, status: 'superseded'}), record.id);
      }
    }
  }

  function pendingReviews() {
    return allReviews().filter(record => record.status === 'review' &&
      unresolvedConflicts(record).length > 0);
  }

  function proposalCommit(key, input, canonicalInput) {
    const already = received.get(key);
    if (already) {
      requireRule(already.input === canonicalInput, 'duplicate_request', '原编号已用于不同内容');
      return {...decode(already), replay: true};
    }
    const base = baseOf(input.revision);
    // A proposer who notices they were behind may hand over the layout they
    // were working on; it becomes their base snapshot without touching the
    // current working draft.
    const snapshot = input.baseSlots
      ? {...base, slots: Object.fromEntries(areas.map(spec => [spec.id,
        input.baseSlots[spec.id] === undefined ? base.slots[spec.id]
          : validateSequence(allPosts(), spec.id, input.baseSlots[spec.id])]))}
      : base;
    const record = createProposal(snapshot, allPosts(), input, clock().toISOString());
    saveProposal(record);
    const output = {revision: base.revision, proposal: proposalSummary(record)};
    save.run(key, canonicalInput, JSON.stringify(output));
    return {...output, replay: false};
  }

  function reviewCommit(key, input, canonicalInput) {
    const already = received.get(key);
    if (already) {
      requireRule(already.input === canonicalInput, 'duplicate_request', '原编号已用于不同内容');
      return {...decode(already), replay: true};
    }
    const state = decode(staging.get()) ?? first;
    requireRule(state.revision === input.revision, 'stale_draft', '工作稿已改变，请刷新', 409,
      {revision: state.revision});
    const ids = Array.isArray(input.proposals) ? input.proposals : [];
    const chosen = ids.map(id => proposal(id));
    const record = reviewMerge(state, chosen, allPosts());
    saveMerge(record);
    const output = {revision: state.revision, merge: mergeSummary(record)};
    save.run(key, canonicalInput, JSON.stringify(output));
    return {...output, replay: false};
  }

  function resolveCommit(key, input, canonicalInput) {
    const already = received.get(key);
    if (already) {
      requireRule(already.input === canonicalInput, 'duplicate_request', '原编号已用于不同内容');
      return {...decode(already), replay: true};
    }
    const state = decode(staging.get()) ?? first;
    requireRule(state.revision === input.revision, 'stale_draft', '工作稿已改变，请刷新', 409,
      {revision: state.revision});
    const held = merge(input.merge);
    requireRule(held.status !== 'resolved', 'merge_resolved', '这次合并核对已经合入', 409);
    requireRule(held.status === 'review' && snapshotCurrent(held, state.slots), 'stale_draft',
      '主工作稿在核对后又被改写，请重新核对',
      409, {revision: state.revision, mergeBase: held.base});
    const posts = allPosts();
    const decisions = Array.isArray(input.decisions) ? input.decisions : [];
    const resolved = resolveMerge(held, decisions, posts);
    const changed = areas.filter(spec =>
      JSON.stringify(state.slots[spec.id]) !== JSON.stringify(resolved.slots[spec.id]));
    requireRule(changed.length, 'unchanged', '合入结果与主工作稿相同');
    const next = {
      ...state, revision: state.revision + 1, slots: resolved.slots,
      merge: held.id,
      merges: [...new Set([...(state.merges ?? []), held.id])],
      credits: {...(state.credits ?? {}), ...mergeCredits(held, resolved.slots)},
    };
    const completed = {
      ...held, status: 'resolved', resolutions: resolved.resolutions,
      draftRevision: next.revision, slots: resolved.slots,
      credits: mergeCredits(held, resolved.slots), resolvedAt: clock().toISOString(),
    };
    saveMerge(completed);
    for (const item of held.proposals) {
      saveProposal({...proposal(item.id), status: 'merged', mergedInto: held.id});
    }
    stage.run(JSON.stringify(next));
    remember(next);
    const output = {revision: next.revision, merge: mergeSummary(completed)};
    save.run(key, canonicalInput, JSON.stringify(output));
    return {...output, replay: false};
  }

  function commit(action, key, input) {
    requireRule(typeof key === 'string' && /^[\w-]{8,80}$/u.test(key), 'missing_key', '需要办理编号', 400);
    requireRule(Number.isSafeInteger(input.revision), 'bad_revision', '缺少工作稿版次', 400);
    const canonicalInput = JSON.stringify(canonical({action, input}));
    db.exec('BEGIN IMMEDIATE');
    try {
      let output;
      let replayed = false;
      if (action === 'propose') {
        output = proposalCommit(key, input, canonicalInput);
        replayed = output.replay === true;
      } else if (action === 'review') {
        output = reviewCommit(key, input, canonicalInput);
        replayed = output.replay === true;
      } else if (action === 'resolve') {
        output = resolveCommit(key, input, canonicalInput);
        replayed = output.replay === true;
      } else {
        const already = received.get(key);
        if (already) {
          requireRule(already.input === canonicalInput, 'duplicate_request', '原编号已用于不同内容');
          db.exec('COMMIT');
          return {...decode(already), replay: true};
        }
        const state = decode(staging.get()) ?? first;
        requireRule(state.revision === input.revision, 'stale_draft', '工作稿已改变，请刷新', 409,
          {revision: state.revision});
        let next = state;
        let offered = null;
        let letter = null;
        const posts = allPosts();
        if (action === 'layout') {
          next = arrange(state, posts, input.area, input.picks);
          const credits = {...(state.credits ?? {})};
          delete credits[input.area];
          // Rewriting a section drops the attribution of the merge that filled
          // it; an unrelated edit keeps existing merge credits intact.
          const merges = (state.merges ?? []).filter(id =>
            merge(id).sections[input.area]?.state === 'unchanged');
          const mergeId = state.merge && merges.includes(state.merge) ? state.merge : null;
          next = {...next, credits, merges, merge: mergeId};
          stage.run(JSON.stringify(next));
          remember(next);
          retireChanged(next.slots);
        } else if (action === 'contribute') {
          letter = collect(input, clock().toISOString());
          receive.run(letter.id, letter.area, JSON.stringify(letter));
          next = {...state, revision: state.revision + 1};
          stage.run(JSON.stringify(next));
          remember(next);
        } else {
          requireRule(action === 'publish', 'unknown_action', '未知办理入口', 404);
          const pending = pendingReviews();
          requireRule(!pending.length, 'merge_unresolved', '还有合并冲突未完成明确取舍，不能签发',
            409, {merges: pending.map(mergeSummary)});
          const past = decode(current.get());
          requireRule(past.from !== state.revision, 'already_published', '这个工作版已经签发');
          offered = release(state, posts, input.name, past.version + 1, clock().toISOString(), {
            merges: (state.merges ?? []).map(id => mergeSummary(merge(id))),
            credits: state.credits ?? {},
          });
          insert.run(offered.version, offered.from, JSON.stringify(offered));
          const cleared = {...next, merge: null, merges: [], credits: {}};
          stage.run(JSON.stringify(cleared));
          remember(cleared);
          next = cleared;
        }
        output = {revision: next.revision, volume: offered ? listOf(offered) : null,
          letter: letter?.id ?? null};
        save.run(key, canonicalInput, JSON.stringify(output));
      }
      db.exec('COMMIT');
      return {...output, replay: replayed};
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function proof(section) {
    const current = draft();
    const posts = allPosts();
    if (section) {
      return {...contrast(current, volume(current.latest.version), posts, section),
        credits: current.credits?.[section] ?? {}};
    }
    const state = readiness(current, posts);
    const pending = pendingReviews();
    return {
      ...state,
      credits: current.credits ?? {},
      merge: current.merge ?? null,
      pending: pending.map(mergeSummary),
    };
  }

  return {
    draft, catalogue, volume, bibliography, artwork, proof, commit,
    intake: query => listIntake(allPosts(), draft(), query),
    letter: (area, key) => inspectIntake(allPosts(), draft(), area, key),
    proposals: () => proposalRows.all().map(row => {
      const record = decode(row);
      return {...proposalSummary(record), diff: proposalDetail(record, allPosts()).diff};
    }),
    proposal: id => proposalDetail(proposal(id), allPosts()),
    proposalCard: (id, area, key) => inspectProposalCard(proposal(id), area, key, allPosts()),
    merges: () => mergeRows.all().map(row => mergeSummary(decode(row))),
    merge: id => mergeDetail(merge(id), allPosts()),
    mergeCard: (id, area, key) => inspectMergeCard(merge(id), area, key, allPosts()),
    close: () => db.close(),
  };
}
