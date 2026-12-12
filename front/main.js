import {command, request, RequestFailure} from './api.js';
import {actions, button, element, heading, p} from './ui.js';

const desk = document.getElementById('desk');
const title = document.getElementById('issue');
const stripList = document.getElementById('strips');
const status = document.getElementById('announcement');
let active;
let visibleVolume;
let pending;
let busy = false;

function inform(message, bad = false) {
  status.textContent = message;
  status.className = bad ? 'error' : '';
}

function shell(volume) {
  visibleVolume = volume;
  title.textContent = volume.name;
  stripList.replaceChildren(element('ol', {class: 'strips'}, ...volume.sections.map(section =>
    element('li', {class: 'frame'}, heading(3, section.title), p(section.era + ' · ' + section.count + ' 张'),
      actions(button('查看展段', () => sectionView(volume.version, section.id), {'data-section': section.id}))))));
}

async function latest() {
  shell(await request('show'));
}

function replace() {
  active?.abort();
  active = new AbortController();
  desk.hidden = false;
  desk.textContent = '正在打开…';
  return active.signal;
}

async function sectionView(version, id, card) {
  const signal = replace();
  try {
    const {folio} = await import('./folio.js');
    if (!signal.aborted) await folio(desk, version, id, signal, card);
  } catch (error) {
    if (!signal.aborted) desk.textContent = error.message;
  }
}

async function edit() {
  const signal = replace();
  try {
    const {curator} = await import('./curator.js');
    if (!signal.aborted) await curator(desk, {signal, send, reopen: edit});
  } catch (error) {
    if (!signal.aborted) desk.textContent = error.message;
  }
}

async function send(action, input, completed) {
  if (busy || pending) return false;
  pending = {id: crypto.randomUUID(), action, input, completed, signal: active.signal};
  return confirm();
}

async function confirm() {
  if (!pending || busy) return false;
  busy = true;
  const {id, action, input, completed, signal} = pending;
  inform('正在办理…');
  try {
    const result = await command(action, id, input);
    pending = null;
    if (result.volume) shell(result.volume);
    if (!signal.aborted && typeof completed === 'function') await completed(result);
    inform(result.replay ? '已取回原办理结果。' : '办理完成。');
    return result;
  } catch (error) {
    if (error instanceof RequestFailure && error.status < 500) pending = null;
    if (pending) {
      inform('办理回执未到。', true);
      status.append(' ', button('重新确认', confirm, {class: 'alt'}));
    } else if (error.name !== 'AbortError') {
      inform(error.message, true);
      const canKeep = (action === 'layout' || action === 'propose') && error.code === 'stale_draft' &&
        input.area && Array.isArray(input.picks);
      if (error.code === 'stale_draft') {
        status.append(' ', button('重开工作台', edit, {class: 'alt'}));
      }
      if (canKeep) {
        status.append(' ', button('把当前排版存为待审提案', () => {
          const name = action === 'propose' && input.name ? input.name
            : '待审提案 · 基于工作稿 ' + input.revision;
          return send('propose', {area: input.area, picks: input.picks, name,
            revision: input.revision});
        }, {'data-keep-proposal': true, class: 'alt'}));
      }
    }
    return false;
  } finally {
    busy = false;
  }
}

async function library() {
  const signal = replace();
  try {
    const list = await request('volumes', {signal});
    if (signal.aborted) return;
    desk.replaceChildren(heading(2, '历次展刊'), element('ul', {class: 'picks'}, ...list.map(volume =>
      element('li', {}, button(volume.name + ' · 第 ' + volume.version + ' 刊', () => {
        shell(volume);
        inform('正在浏览第 ' + volume.version + ' 刊。');
      }, {'data-volume': volume.version, class: 'alt'})))), actions(button('查看最新一刊', () => shell(list[0]))),
      element('ul', {class: 'picks'}, ...list.map(volume => element('li', {},
        element('a', {href: '/api/volumes/' + volume.version + '.txt', download: true},
          '下载第 ' + volume.version + ' 刊展签')))));
  } catch (error) {
    if (!signal.aborted) desk.textContent = error.message;
  }
}

async function index() {
  if (!visibleVolume) return;
  const signal = replace();
  try {
    const {cardIndex} = await import('./card-index.js');
    if (!signal.aborted) await cardIndex(desk, visibleVolume, signal, sectionView);
  } catch (error) {
    if (!signal.aborted) desk.textContent = error.message;
  }
}

document.getElementById('index').addEventListener('click', index);
document.getElementById('edit').addEventListener('click', edit);
document.getElementById('past').addEventListener('click', library);
latest().catch(error => inform(error.message, true));
