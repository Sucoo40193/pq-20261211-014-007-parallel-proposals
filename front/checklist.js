import {request} from './api.js';
import {actions, box, button, element, heading, p} from './ui.js';

const badges = {empty: '待选片', blocked: '需重新确认公开范围', ready: '展位和授权已核对'};
const statusText = {
  added: '新增', format: '切换展示方式', moved: '调整位次', same: '沿用',
};

function compared(data) {
  const list = element('ol', {class: 'picks'});
  for (const row of data.draft) {
    const before = row.was === null ? '' : ' · 原第 ' + row.was + ' 位';
    list.append(element('li', {},
      heading(3, row.title), p('第 ' + row.order + ' 位' + before + ' · ' + statusText[row.change]),
      p(row.nickname + (row.mode === 'text' ? ' · 刊载文字' : ' · 刊载图文'), {class: 'note'})));
  }
  for (const drop of data.dropped) {
    list.append(element('li', {}, heading(3, drop.title), p('原第 ' + drop.order + ' 位 · 本稿移出',
      {class: 'note'})));
  }
  return list;
}

function creditsOf(credits, area) {
  const rows = credits?.[area];
  if (!rows) return '';
  const names = new Set(Object.values(rows).flat().map(item => item.name));
  return names.size ? p('来自改版提案 · ' + [...names].join('、'), {class: 'note',
    'data-credit': area}) : '';
}

export async function checklist(host, areas, signal, select) {
  const current = await request('proof', {signal});
  if (signal.aborted) return;
  let local;
  const panel = element('div', {class: 'cover', 'aria-live': 'polite'});
  const grid = element('ul', {class: 'strips'});
  for (const entry of current.sections) {
    const area = areas.find(item => item.id === entry.id);
    grid.append(element('li', {class: 'frame'},
      heading(3, area.title),
      p(entry.count + ' / ' + entry.limit + ' 张 · ' + badges[entry.state]),
      creditsOf(current.credits, entry.id),
      actions(button('比较当前稿', () => compare(entry.id), {'data-compare': entry.id}),
        button('去选明信片', () => select(entry.id), {class: 'alt'}))));
  }
  host.replaceChildren(heading(2, '核对待发工作稿'), p('工作稿 ' + current.revision, {'data-proof': current.revision}),
    current.merge ? p('最近合入的核对 · ' + current.merge, {class: 'note', 'data-merge-credit': current.merge}) : '',
    grid, panel);
  if (current.pending?.length) {
    host.append(box(heading(3, '尚未裁决的合并'),
      p('完成冲突取舍前不能签发展刊。', {class: 'note'}),
      element('ul', {class: 'picks'}, ...current.pending.map(item =>
        element('li', {}, p('工作稿 ' + item.base + ' · ' + item.proposals.map(row => row.name).join('、')),
          p(item.conflicts + ' 项冲突待裁决', {class: 'note', 'data-pending-merge': item.id}))))));
  }

  async function compare(id) {
    local?.abort();
    local = new AbortController();
    const scope = AbortSignal.any([signal, local.signal]);
    panel.textContent = '正在比较…';
    try {
      const data = await request('proof/' + id, {signal: scope});
      if (scope.aborted) return;
      const names = new Set(Object.values(data.credits ?? {}).flat().map(item => item.name));
      panel.replaceChildren(box(heading(3, data.area),
        p('第 ' + data.before + ' 刊与工作稿 ' + data.revision),
        p(data.draft.length + ' 个展位，最多 ' + data.capacity),
        names.size ? p('采纳的改版提案 · ' + [...names].join('、'), {class: 'note'}) : '',
        compared(data)));
    } catch (error) {
      if (!scope.aborted) panel.textContent = error.message;
    }
  }
}

