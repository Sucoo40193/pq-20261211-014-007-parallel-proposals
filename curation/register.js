import {known, requireRule} from './rules.js';

export const topics = {
  all: '全部来信',
  ready: '尚可入展',
  hidden: '无公开授权',
  staged: '当前稿已选',
};

const order = ['title', 'recent'];
const lastSeen = post => post.receivedAt ?? '';

function textOf(input) {
  return input.normalize('NFKC').toLowerCase();
}

function gate(topic, post, chosen) {
  if (topic === 'ready') return post.consent !== 'none' && !chosen.has(post.id);
  if (topic === 'hidden') return post.consent === 'none';
  if (topic === 'staged') return chosen.has(post.id);
  return true;
}

function compare(mode) {
  const title = (a, b) => a.title.localeCompare(b.title, 'zh-CN') || a.id.localeCompare(b.id);
  return mode === 'recent' ? (a, b) => lastSeen(b).localeCompare(lastSeen(a)) || title(a, b) : title;
}

export function listIntake(posts, draft, query) {
  const id = known(query.get('area')).id;
  const topic = query.get('filter') ?? 'all';
  const mode = query.get('order') ?? 'recent';
  const keyword = (query.get('q') ?? '').trim();
  const rawPage = query.get('page') ?? '1';
  const page = Number(rawPage);
  requireRule(Object.hasOwn(topics, topic) && order.includes(mode), 'bad_intake',
    '不能按指定条件查找来信', 422);
  requireRule(keyword.length <= 48 && /^\d{1,6}$/u.test(rawPage) && page > 0, 'bad_page',
    '页号或检索词有误', 422);
  const needle = textOf(keyword);
  const chosen = new Set(draft.slots[id].map(item => item.id));
  const related = [...posts.values()].filter(post => post.area === id);
  const counts = Object.fromEntries(Object.keys(topics).map(key =>
    [key, related.filter(item => gate(key, item, chosen)).length]));
  const matches = related.filter(post =>
    gate(topic, post, chosen) && [post.title, post.story, post.nickname].some(value => textOf(value).includes(needle)));
  matches.sort(compare(mode));
  const capacity = 4;
  const pages = Math.max(1, Math.ceil(matches.length / capacity));
  requireRule(page <= pages, 'missing_intake_page', '检索结果已改变，请回到首页', 404, {pages});
  const rows = matches.slice((page - 1) * capacity, page * capacity).map(post => ({
    id: post.id, title: post.title, nickname: post.nickname, consent: post.consent,
    staged: chosen.has(post.id), receivedAt: post.receivedAt ?? null,
  }));
  return {area: id, topic, order: mode, query: keyword, page, pages,
    total: matches.length, revision: draft.revision, counts, rows};
}

export function inspectIntake(posts, state, id, key) {
  known(id);
  const post = posts.get(key);
  requireRule(post?.area === id, 'missing_letter', '在该段找不到这封来信', 404);
  const selected = state.slots[id].find(item => item.id === key);
  return {id: key, area: id, title: post.title, story: post.story, nickname: post.nickname,
    consent: post.consent, current: selected?.mode ?? null, revision: state.revision};
}
