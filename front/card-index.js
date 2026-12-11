import {request} from './api.js';
import {actions, box, button, element, form, heading, p} from './ui.js';

function option(value, label) {
  return element('option', {value}, label);
}

function results(data, open) {
  if (!data.rows.length) return p('此刊没有符合条件的展签。');
  return element('ol', {class: 'picks'}, ...data.rows.map(row => element('li', {},
    heading(3, row.title), p(row.nickname + ' · ' + row.areaName + ' · 第 ' + row.order + ' 位'),
    actions(button('打开明信片', () => open(data.version, row.area, row.id),
      {'data-index-card': row.id, class: 'alt'})))));
}

export async function cardIndex(host, volume, signal, open) {
  const term = element('input', {name: 'q', type: 'search', maxlength: 48});
  const section = element('select', {name: 'section'}, option('all', '全部展段'),
    ...volume.sections.map(item => option(item.id, item.title)));
  const mode = element('select', {name: 'mode'}, option('all', '全部样式'), option('text', '文字展签'),
    option('image', '图文展签'));
  const list = element('div', {'aria-live': 'polite'});
  const inputs = form(execute, element('label', {}, '题名或署名', term),
    element('label', {}, '展段', section), element('label', {}, '展示样式', mode),
    actions(element('button', {type: 'submit'}, '查找')));
  host.replaceChildren(heading(2, '展签索引'), p(volume.name), box(inputs), list);
  let local;
  async function execute(data) {
    local?.abort();
    local = new AbortController();
    const scope = AbortSignal.any([signal, local.signal]);
    list.textContent = '正在查找…';
    try {
      const match = await request('index/' + volume.version + '?' + new URLSearchParams(data), {signal: scope});
      if (scope.aborted) return;
      list.replaceChildren(p(match.tally.all + ' 张匹配 · 图文 ' + match.tally.image + ' · 文字 ' + match.tally.text),
        results(match, open));
    } catch (error) {
      if (!scope.aborted) list.textContent = error.message;
    }
  }
  await execute(new FormData(inputs));
}
