import {actions, box, button, form, element, heading, p} from './ui.js';

export function letters(host, areas, send, initial, closed) {
  const select = element('select', {name: 'area'}, ...areas.map(section =>
    element('option', {value: section.id}, section.title)));
  select.value = initial;
  const generate = (tag, name, limit, label) => element('label', {}, label,
    element(tag, {name, maxlength: limit, required: true}));
  const consent = element('select', {name: 'consent'},
    element('option', {value: 'text'}, '允许刊出署名和文字'),
    element('option', {value: 'none'}, '只交到策展工作台'));
  const submit = element('button', {type: 'submit', 'data-receive': true}, '收下明信片');
  const info = p('此处保存合成演示投稿。', {class: 'note'});
  host.replaceChildren(box(heading(3, '模拟收信'), info, form(async values => {
    const posted = await send('contribute', Object.fromEntries(values));
    if (posted) closed();
  }, element('label', {}, '展段', select), generate('input', 'title', 48, '题名'),
  generate('input', 'nickname', 24, '署名'),
  generate('textarea', 'story', 220, '回忆正文'), element('label', {}, '公开授权', consent),
  actions(submit, button('取消', closed, {class: 'alt'})))));
}
