import {actions, box, button, element, heading, p, photo} from './ui.js';

export function largeCard(host, card, close) {
  const view = box(heading(3, card.title), p('第 ' + card.version + ' 刊 · ' + card.nickname,
    {class: 'note', 'data-card-title': card.id}), p(card.story));
  if (card.artwork) {
    const caption = element('figcaption', {class: 'note'}, '合成图样');
    view.append(element('figure', {}, photo(card.artwork, true), caption));
  }
  view.append(actions(button('收起明信片', close, {class: 'alt'})));
  host.replaceChildren(view);
}
