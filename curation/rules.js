import {area, areas, publishedCard} from '../archives/collection.js';

export class RuleError extends Error {
  constructor(code, message, status = 409, details = {}) {
    super(message);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function requireRule(condition, code, message, status, details) {
  if (!condition) throw new RuleError(code, message, status, details);
}

const media = {none: [], text: ['text'], image: ['text', 'image']};

export function known(section) {
  const found = area(section);
  requireRule(found, 'unknown_area', '没有这个展段', 404);
  return found;
}

export function text(value, label, limit) {
  requireRule(typeof value === 'string', 'bad_input', '请输入' + label, 422);
  const clean = value.trim();
  requireRule(clean.length && clean.length <= limit && !/[\u0000-\u001f]/u.test(clean),
    'bad_input', label + '长度或格式有误', 422);
  return clean;
}

export function canDisplay(post, mode) {
  return Boolean(post && Object.hasOwn(media, post.consent) &&
    media[post.consent].includes(mode) && (mode !== 'image' || post.artwork));
}

export function arrange(state, posts, section, picks) {
  const spec = known(section);
  requireRule(Array.isArray(picks) && picks.length <= spec.limit, 'capacity', '展段最多三张明信片');
  const selected = new Set();
  const next = picks.map(entry => {
    requireRule(entry && typeof entry.id === 'string', 'invalid_card', '未选择有效明信片', 422);
    const post = posts.get(entry.id);
    requireRule(post?.area === section, 'wrong_area', '明信片属于另一展段');
    requireRule(!selected.has(entry.id), 'duplicated_card', '同一张明信片只占一个展位');
    requireRule(canDisplay(post, entry.mode), 'permission', '投稿没有这个展示许可', 409, {id: entry.id});
    selected.add(entry.id);
    return {id: entry.id, mode: entry.mode};
  });
  const same = JSON.stringify(state.slots[section]) === JSON.stringify(next);
  requireRule(!same, 'unchanged', '排版没有变化');
  return {...state, revision: state.revision + 1, slots: {...state.slots, [section]: next}};
}

export function release(state, posts, title, version, at, attribution) {
  const name = text(title, '刊名', 56);
  const expected = areas.filter(section => state.slots[section.id].length === 0).map(item => item.id);
  requireRule(!expected.length, 'incomplete', '每个展段至少选一张明信片', 409, {areas: expected});
  const sections = areas.map(section => ({...section, cards: state.slots[section.id].map(pick => {
    const source = posts.get(pick.id);
    requireRule(canDisplay(source, pick.mode), 'permission', '有明信片的展示许可未确认', 409, {id: pick.id});
    return publishedCard(source, pick.mode);
  })}));
  const record = {name, version, from: state.revision, at, sections};
  if (attribution && (Object.keys(attribution.credits ?? {}).length ||
    (attribution.merges ?? []).length)) {
    record.proposals = {
      merges: attribution.merges ?? [],
      credits: attribution.credits ?? {},
    };
  }
  return record;
}

function proposalCredits(record) {
  return record.proposals ?? {merges: [], credits: {}};
}

export function listOf(record) {
  const {name, version, at, from} = record;
  return {name, version, at, from, proposals: proposalCredits(record),
    sections: record.sections.map(({id, title, line, era, cards}) =>
      ({id, title, line, era, count: cards.length}))};
}

export function publicSection(record, section) {
  known(section);
  const found = record.sections.find(item => item.id === section);
  const {cards, ...overview} = found;
  return {version: record.version, ...overview, cards: cards.map(({id, title, nickname, mode, artwork}) =>
    ({id, title, nickname, mode, tile: artwork && '/api/art/' + artwork + '/tile.png'}))};
}

export function publicCard(record, section, id) {
  known(section);
  const source = record.sections.find(candidate => candidate.id === section).cards.find(item => item.id === id);
  requireRule(source, 'not_exhibited', '这一刊的展段没有该明信片', 404);
  const {artwork, ...copy} = source;
  return {...copy, section, version: record.version, artwork: artwork && '/api/art/' + artwork + '/detail.png'};
}

export function canFetchArtwork(record, key) {
  return record.sections.some(section => section.cards.some(card => card.artwork === key));
}
