import {request} from './api.js';
import {actions, box, button, element, heading, p, photo} from './ui.js';

function preview(item, open) {
  const tile = item.tile ? photo(item.tile) : p('文字展签', {class: 'note'});
  return element('li', {class: 'frame'}, tile, heading(3, item.title), p(item.nickname),
    actions(button('阅读明信片', () => open(item.id), {'data-card': item.id})));
}

export async function folio(host, version, section, signal, focused) {
  const overview = await request('volumes/' + version + '/' + section, {signal});
  if (signal.aborted) return;
  const panel = element('div', {class: 'cover', 'aria-live': 'polite'});
  let current;
  async function open(id) {
    current?.abort();
    current = new AbortController();
    const wanted = AbortSignal.any([current.signal, signal]);
    panel.replaceChildren(p('正在打开明信片…'));
    try {
      const [data, {largeCard}] = await Promise.all([
        request('volumes/' + version + '/' + section + '/' + id, {signal: wanted}),
        import('./large-card.js'),
      ]);
      if (!wanted.aborted) largeCard(panel, data, () => panel.replaceChildren());
    } catch (error) {
      if (!wanted.aborted) panel.replaceChildren(p(error.message, {class: 'error'}));
    }
  }
  const cards = element('ol', {class: 'cards'}, ...overview.cards.map(item => preview(item, open)));
  host.replaceChildren(heading(2, overview.title), p(overview.era + ' · 第 ' + overview.version + ' 刊', {class: 'note'}),
    p(overview.line), cards, panel);
  if (focused) await open(focused);
}
