import {request} from './api.js';
import {actions, button, element, form, heading, p, box} from './ui.js';

const options = {all: '全部来信', ready: '尚可入展', hidden: '无公开授权', staged: '当前稿已选'};
const rights = {image: '图文已授权', text: '文字已授权', none: '仅供工作台查阅'};

export async function register(host, area, signal, edit) {
  const results = element('div', {'aria-live': 'polite'});
  const view = element('div', {'aria-live': 'polite'});
  const filter = element('select', {name: 'filter'}, ...Object.entries(options)
    .map(([value, caption]) => element('option', {value}, caption)));
  const order = element('select', {name: 'order'}, element('option', {value: 'recent'}, '最近收信优先'),
    element('option', {value: 'title'}, '题名顺序'));
  const keyword = element('input', {name: 'q', maxlength: 48, type: 'search'});
  const controls = form(values => pull(1, values),
    element('label', {}, '题名、署名或正文', keyword), element('label', {}, '范围', filter),
    element('label', {}, '排列', order), actions(element('button', {type: 'submit'}, '检索来信')));
  host.replaceChildren(heading(2, area.title + '来信簿'), controls, results, view);
  let lookup;
  let detail;
  const signalFor = controller => AbortSignal.any([signal, controller.signal]);

  async function inspect(key) {
    detail?.abort();
    detail = new AbortController();
    const used = signalFor(detail);
    view.textContent = '正在查阅来信…';
    try {
      const row = await request('intake/' + area.id + '/' + key, {signal: used});
      if (used.aborted) return;
      view.replaceChildren(box(heading(3, row.title), p(row.story), p(row.nickname + ' · ' + rights[row.consent]),
        p(row.current ? '工作稿 ' + row.revision + ' 已采用此来信。' : '当前稿未采用。', {class: 'note'}),
        actions(button('回到选片', () => edit(area.id), {class: 'alt'}))));
    } catch (error) {
      if (!used.aborted) view.replaceChildren(p(error.message, {class: 'error'}));
    }
  }

  async function pull(page, values) {
    lookup?.abort();
    detail?.abort();
    lookup = new AbortController();
    const used = signalFor(lookup);
    results.textContent = '正在检索…';
    view.replaceChildren();
    try {
      const search = new URLSearchParams(values);
      search.set('area', area.id);
      search.set('page', String(page));
      const data = await request('intake?' + search, {signal: used});
      if (used.aborted) return;
      const items = data.rows.map(row => element('li', {}, heading(3, row.title),
        p(row.nickname + ' · ' + rights[row.consent] + (row.staged ? ' · 当前稿已选' : '')),
        actions(button('展开来信', () => inspect(row.id), {class: 'alt', 'data-intake': row.id}))));
      results.replaceChildren(p('找到 ' + data.total + ' 张 · 第 ' + data.page + ' / ' + data.pages + ' 页'),
        element('ul', {class: 'picks'}, ...items),
        actions(button('上一页', () => pull(data.page - 1, values), {disabled: data.page === 1, class: 'alt'}),
          button('下一页', () => pull(data.page + 1, values), {disabled: data.page === data.pages, class: 'alt'})));
    } catch (error) {
      if (!used.aborted) results.replaceChildren(p(error.message, {class: 'error'}));
    }
  }
  await pull(1, new FormData(controls));
}
