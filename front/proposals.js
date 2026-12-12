import {request} from './api.js';
import {actions, box, button, element, heading, p} from './ui.js';

const conflictLabel = {
  position: '展位争抢', stale: '基准改写', format: '展示形态',
  permission: '公开授权', capacity: '席位超限',
};
const sectionLabel = {adopted: '可直接采纳', conflict: '需逐条裁决', unchanged: '未涉及'};
const changeLabel = {added: '新增', moved: '调整位次', format: '切换展示方式', same: '沿用'};

function modeName(mode) {
  return mode === 'image' ? '图文' : '文字';
}

function note(text, attrs = {}) {
  return p(text, {class: 'note', ...attrs});
}

function sequenceRows(rows, describe) {
  if (!rows.length) return note('本段留空。');
  return element('ol', {class: 'picks'}, ...rows.map(row => element('li', {},
    heading(3, row.title),
    p('第 ' + row.order + ' 位 · ' + modeName(row.mode) + (row.nickname ? ' · ' + row.nickname : '')),
    describe ? note(describe(row)) : '')));
}

/**
 * Owns the whole merge workflow: choose proposals, run a comparison against the
 * current working draft, arbitrate every conflict, then let the caller perform
 * the actual `resolve` command. Only typed JSON is rendered here, so opening
 * the conflict list never requests a `detail.png`.
 */
export async function proposalDesk(host, options) {
  const stage = element('div', {'aria-live': 'polite'});
  host.replaceChildren(stage);

  async function board() {
    stage.replaceChildren(p('正在读取改版提案…'));
    let proposals;
    try {
      proposals = await request('proposals', {signal: options.signal});
    } catch (error) {
      if (!options.signal.aborted) stage.replaceChildren(p(error.message, {class: 'error'}));
      return;
    }
    if (options.signal.aborted) return;
    const open = proposals.filter(item => item.status === 'open');
    const chosen = new Set();
    const conflict = element('div', {});
    const start = button('对照当前工作稿核对', () => compare([...chosen]),
      {'data-merge-start': true, disabled: true});
    start.disabled = true;
    const list = element('ul', {class: 'picks', 'data-proposals': true});
    for (const proposal of open) {
      const check = element('input', {type: 'checkbox', name: 'proposal', value: proposal.id,
        'data-proposal': proposal.id});
      check.addEventListener('change', () => {
        if (check.checked) {
          if (chosen.size >= 3) {
            check.checked = false;
            return;
          }
          chosen.add(proposal.id);
        } else {
          chosen.delete(proposal.id);
        }
        start.disabled = chosen.size === 0;
      });
      list.append(element('li', {},
        element('label', {}, check, ' ' + proposal.name),
        note('基于工作稿 ' + proposal.base + ' · 涉及 ' +
          proposal.diff.map(item => item.area).join('、')),
        actions(button('查看差异', () => {
          conflict.replaceChildren(diffView(proposal));
        }, {'data-proposal-diff': proposal.id, class: 'alt'}))));
    }
    if (!open.length) {
      stage.replaceChildren(heading(2, '改版提案'),
        p('还没有待合入的提案。'),
        note('在选片抽屉里把当前排版存为改版提案，不会覆盖主工作稿。'));
      return;
    }
    stage.replaceChildren(heading(2, '改版提案与合入'),
      note('选择一至三份提案，与当前主工作稿对照；互不重叠的展段可直接采纳。'),
      list, actions(start), conflict);
  }

  function diffView(proposal) {
    const view = box(heading(3, proposal.name));
    for (const section of proposal.diff) {
      view.append(p(section.area + ' · 上限 ' + section.capacity + ' 席'),
        sequenceRows(section.draft, row => changeLabel[row.change] ?? row.change));
      if (section.dropped.length) {
        view.append(note('移出 · ' + section.dropped.map(row => row.title).join('、')));
      }
    }
    return view;
  }

  async function compare(ids) {
    stage.replaceChildren(p('正在核对差异与冲突…'));
    try {
      const result = await options.review(ids);
      if (!result) return;
      openReview(result);
    } catch (error) {
      if (!options.signal.aborted) {
        stage.replaceChildren(p(error.message, {class: 'error'}),
          actions(button('返回提案列表', board, {class: 'alt'})));
      }
    }
  }

  function openReview(merge) {
    const decisions = {...merge.resolutions};
    const detail = element('div', {class: 'cover'});
    const decides = button('完成裁决并合入', async () => {
      const pending = merge.conflicts.filter(item => !decisions[item.id]);
      if (pending.length) {
        detail.replaceChildren(p('仍有 ' + pending.length + ' 项冲突未完成取舍。', {class: 'error'}));
        return;
      }
      decides.disabled = true;
      try {
        const list = merge.conflicts.map(item => ({conflict: item.id, choice: decisions[item.id]}));
        await options.resolve({merge: merge.id, decisions: list});
      } finally {
        decides.disabled = false;
      }
    }, {'data-merge-resolve': merge.id});
    decides.disabled = merge.conflicts.some(item => !decisions[item.id]);

    let cardRequest;
    function openCard(section, key) {
      cardRequest?.abort();
      cardRequest = new AbortController();
      const signal = AbortSignal.any([options.signal, cardRequest.signal]);
      detail.replaceChildren(p('正在读取争议素材…'));
      options.card(merge.id, section, key).then(data => {
        if (signal.aborted) return;
        detail.replaceChildren(box(heading(3, data.title),
          p('署名 ' + data.nickname + ' · ' +
            (data.consent === 'none' ? '仅供工作台查阅' : data.consent === 'image' ? '图文授权' : '文字授权')),
          p('提案中的形态 · ' + (data.modes.map(modeName).join('、') || '未指定')),
          p(data.story),
          note(data.consent === 'none'
            ? '这一稿没有公开授权，不能按图文入刊。'
            : '可入刊形态 · ' + (data.allowed.image ? '图文或文字' : '文字')),
          actions(button('收起素材', () => detail.replaceChildren(), {class: 'alt'}))));
      }).catch(error => {
        if (!signal.aborted) detail.replaceChildren(p(error.message, {class: 'error'}));
      });
    }

    const conflicts = element('ol', {class: 'picks', 'data-merge-conflicts': merge.id});
    for (const item of merge.conflicts) {
      const select = element('select', {'data-conflict': item.id,
        'aria-label': item.area + ' · ' + (conflictLabel[item.type] ?? item.type)});
      if (!decisions[item.id]) select.append(element('option', {value: ''}, '请选择取舍'));
      for (const choice of item.options) {
        const option = element('option', {value: choice}, item.labels[choice] ?? choice);
        if (decisions[item.id] === choice) option.selected = true;
        select.append(option);
      }
      select.addEventListener('change', () => {
        if (select.value) decisions[item.id] = select.value;
        else delete decisions[item.id];
        decides.disabled = merge.conflicts.some(entry => !decisions[entry.id]);
      });
      const cards = item.details.card ? [item.details.card] : item.details.cards.slice(0, 1);
      conflicts.append(element('li', {},
        heading(3, item.area + ' · ' + (conflictLabel[item.type] ?? item.type)),
        p(item.message),
        item.type === 'position'
          ? note('第 ' + item.details.position + ' 位 · 候选卡 ' + item.details.cards.length + ' 张')
          : '',
        element('label', {}, '取舍', select),
        cards.length
          ? actions(...cards.map(id => button('查看争议素材', () => openCard(item.section, id),
            {'data-merge-card': id, class: 'alt'})))
          : ''));
    }

    const summary = element('ul', {class: 'strips'});
    for (const section of merge.sections) {
      summary.append(element('li', {class: 'frame'}, heading(3, section.area),
        p(sectionLabel[section.state] ?? section.state),
        note('上限 ' + section.capacity + ' 席 · 候选 ' + section.candidate.length + ' 张'),
        note('采纳 · ' + (section.proposals.map(item => item.name).join('、') || '无')),
        actions(button('查看合并候选', () => {
          detail.replaceChildren(box(heading(3, section.area + ' · 合并候选'),
            sequenceRows(section.candidate),
            actions(button('收起候选', () => detail.replaceChildren(), {class: 'alt'}))));
        }, {'data-merge-candidate': section.id, class: 'alt'}))));
    }

    stage.replaceChildren(heading(2, '合并核对'),
      p('对照工作稿 ' + merge.base + ' · ' + merge.proposals.map(item => item.name).join('、'),
        {'data-merge-id': merge.id}),
      summary,
      merge.conflicts.length
        ? box(heading(3, '冲突 ' + merge.conflicts.length + ' 项'),
          note('逐条明确取舍后才可合入。'), conflicts, actions(decides))
        : box(heading(3, '没有冲突'), note('各展段改动互不重叠，且满足容量与公开许可。'),
          actions(decides)),
      detail);
  }

  await board();
  return {open: board};
}
