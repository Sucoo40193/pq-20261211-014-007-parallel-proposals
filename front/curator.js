import {actions, box, button, element, form, heading, p} from './ui.js';
import {request} from './api.js';

const consent = {image: '可展出文字与图样', text: '授权文字', none: '仅供工作台查阅'};

function title(field) {
  return consent[field];
}

export async function curator(host, options) {
  const top = await request('draft', {signal: options.signal});
  if (options.signal.aborted) return;
  const sidebar = element('div', {});
  const editor = element('div', {});
  const version = p('', {'data-working': true});
  const publishHost = element('div', {});
  const letterPanel = element('div', {});
  let inspecting;
  host.replaceChildren(heading(2, '策展工作台'), version, sidebar, editor, publishHost, letterPanel);

  let revision = top.revision;
  let draft = top;
  let pickedArea = top.areas[0].id;
  let currentTray;

  function status() {
    version.textContent = '工作稿 ' + revision + ' · 最近第 ' + draft.latest.version + ' 刊';
    const missing = draft.areas.filter(item => !draft.slots[item.id].length).map(item => item.title);
    const control = element('button', {type: 'submit', 'data-publish': true}, '签发展刊');
    control.disabled = missing.length > 0 || draft.latest.from === revision;
    const name = element('input', {name: 'name', maxlength: 56, required: true});
    publishHost.replaceChildren(box(heading(3, '发布展刊'),
      p(missing.length ? '待选明信片的展段 · ' + missing.join('、') : '每个展段已有选卡。'),
      form(data => send('publish', {name: data.get('name')}), element('label', {}, '新刊名称', name), actions(control))));
  }

  async function send(action, input) {
    return options.send(action, {...input, revision}, async result => {
      revision = Math.max(revision, result.revision);
      draft = await request('draft', {signal: options.signal});
      revision = draft.revision;
      status();
      if (action === 'layout' || action === 'contribute') await tray(pickedArea);
      if (action === 'propose') await tray(pickedArea);
    });
  }

  async function tray(id) {
    inspecting?.abort();
    currentTray?.abort();
    currentTray = new AbortController();
    pickedArea = id;
    const signal = AbortSignal.any([options.signal, currentTray.signal]);
    editor.textContent = '正在打开选片抽屉…';
    try {
      const data = await request('draft/' + id, {signal});
      if (signal.aborted) return;
      if (data.revision !== revision) {
        editor.replaceChildren(p('另一窗口更新了工作稿。', {class: 'note'}),
          actions(button('重新读取工作台', options.reopen, {class: 'alt'})));
        return;
      }
      const selected = data.picks.map(entry => ({...entry}));
      const spec = draft.areas.find(item => item.id === id);
      const names = new Map(data.entries.map(item => [item.id, item]));
      const selectedList = element('ol', {class: 'picks', 'aria-label': '当前选卡顺序'});
      const available = element('div', {});
      const proposalName = element('input', {name: 'proposal-name', maxlength: 56,
        placeholder: '改版提案名称'});
      const saving = button('保存排版', () => send('layout', {area: id, picks: selected}),
        {'data-save-area': id});
      const proposing = button('存为改版提案', async () => {
        if (!proposalName.value.trim()) {
          proposalName.focus();
          return;
        }
        await send('propose', {area: id, picks: selected, name: proposalName.value.trim()});
      }, {'data-propose-area': id, class: 'alt'});
      function move(index, delta) {
        const other = index + delta;
        [selected[index], selected[other]] = [selected[other], selected[index]];
        redraw();
      }
      function redraw() {
        selectedList.replaceChildren(...selected.map((item, index) =>
          element('li', {}, p((index + 1) + ' · ' + names.get(item.id).title + ' · ' +
            (item.mode === 'image' ? '图文' : '文字')), actions(
            button('上移', () => move(index, -1), {disabled: !index, class: 'alt'}),
            button('下移', () => move(index, 1), {disabled: index + 1 === selected.length, class: 'alt'}),
            button('移除', () => { selected.splice(index, 1); redraw(); }, {'data-remove': item.id, class: 'alt'})))));
        available.replaceChildren(...data.entries.map(item => {
          const unavailable = selected.length >= spec.limit || selected.some(entry => entry.id === item.id);
          const modes = item.consent === 'image' ? ['image', 'text'] : item.consent === 'text' ? ['text'] : [];
          const candidates = modes.map(mode => button(mode === 'image' ? '图文入展' : '文字入展', () => {
            selected.push({id: item.id, mode});
            redraw();
          }, {disabled: unavailable, 'data-add': item.id + '-' + mode, class: 'alt'}));
          return box(heading(3, item.title), p(item.story), p(item.nickname + ' · ' + title(item.consent), {class: 'note'}),
            actions(...candidates));
        }));
      }
      redraw();
      editor.replaceChildren(box(heading(3, spec.title + '选片'), p('展位上限 ' + spec.limit),
        selectedList, actions(saving),
        element('div', {class: 'proposal-store'},
          element('label', {}, '并行改版提案', proposalName),
          p('提案存放于后台，不覆盖主工作稿；合入前需主持人在工作台核对。', {class: 'note'}),
          actions(proposing)),
        available));
    } catch (error) {
      if (!signal.aborted) editor.textContent = error.message;
    }
  }

  async function preview() {
    currentTray?.abort();
    inspecting?.abort();
    inspecting = new AbortController();
    const signal = AbortSignal.any([inspecting.signal, options.signal]);
    editor.textContent = '正在核对当前稿…';
    try {
      const {checklist} = await import('./checklist.js');
      if (!signal.aborted) await checklist(editor, top.areas, signal, tray);
    } catch (error) {
      if (!signal.aborted) editor.textContent = error.message;
    }
  }

  async function registerView() {
    currentTray?.abort();
    inspecting?.abort();
    inspecting = new AbortController();
    const signal = AbortSignal.any([inspecting.signal, options.signal]);
    const area = top.areas.find(item => item.id === pickedArea);
    editor.textContent = '正在打开来信簿…';
    try {
      const {register} = await import('./register.js');
      if (!signal.aborted) await register(editor, area, signal, tray);
    } catch (error) {
      if (!signal.aborted) editor.textContent = error.message;
    }
  }

  async function proposalView() {
    currentTray?.abort();
    inspecting?.abort();
    inspecting = new AbortController();
    const signal = AbortSignal.any([inspecting.signal, options.signal]);
    editor.textContent = '正在读取改版提案…';
    try {
      const {proposalDesk} = await import('./proposals.js');
      if (signal.aborted) return;
      await proposalDesk(editor, {
        signal,
        review: async ids => {
          const output = await options.send('review', {revision, proposals: ids}, async result => {
            revision = Math.max(revision, result.revision);
            draft = await request('draft', {signal: options.signal});
            revision = draft.revision;
            status();
          });
          return output ? request('merges/' + output.merge.id, {signal: options.signal}) : null;
        },
        resolve: async ({merge, decisions}) => {
          await options.send('resolve', {revision, merge, decisions}, async result => {
            revision = result.revision;
            draft = await request('draft', {signal: options.signal});
            revision = draft.revision;
            status();
            await proposalView();
          });
        },
        card: (merge, section, key) => request('merges/' + merge + '/' + section + '/' + key,
          {signal: options.signal}),
      });
    } catch (error) {
      if (!signal.aborted) editor.textContent = error.message;
    }
  }

  sidebar.replaceChildren(actions(...top.areas.map(area => button(area.title, () => tray(area.id),
    {'data-tray': area.id, class: 'alt'})),
  button('来信簿', registerView, {'data-intake-view': true}),
  button('检查当前工作稿', preview, {'data-preview': true}),
  button('改版提案与合入', proposalView, {'data-proposals': true}),
  button('模拟收信', async () => {
    try {
      const {letters} = await import('./letters.js');
      if (!options.signal.aborted) letters(letterPanel, top.areas, send, pickedArea, () => letterPanel.replaceChildren());
    } catch (error) {
      if (!options.signal.aborted) letterPanel.textContent = error.message;
    }
  }, {'data-contribute': true})));
  status();
  await tray(pickedArea);
}
