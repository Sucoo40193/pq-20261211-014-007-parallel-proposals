export const areas = [
  {id: 'stands', title: '看台来信', era: '早年的比赛日', limit: 3, line: '说说从入口到看台一路记得的景象。'},
  {id: 'loop', title: '绕场小路', era: '日常运动的年代', limit: 3, line: '回想比赛之外，场地怎样走进日常生活。'},
  {id: 'lights', title: '亮灯以后', era: '重新相聚的时光', limit: 3, line: '把记忆留给还会来这里走一圈的人。'},
];

const card = (id, area, title, story, nickname, consent, palette, pattern) =>
  ({id, area, title, story, nickname, consent, palette, pattern});

export const examples = [
  card('north-gate', 'stands', '北门的报分声', '每过一轮就有人把比分带到门口。我站得远，也能跟着人群一起数。',
    '木铃', 'image', ['#3c5652', '#c2aa73', '#f6e4ae'], 'terrace'),
  card('chalk', 'stands', '木牌上的白线', '木牌用粉笔画了两道线，队伍转弯时抬头就能看见。',
    '晚栎', 'text', ['#5c594f', '#b09366', '#e9d5a0'], 'sign'),
  card('ties', 'stands', '门廊边的鞋绳', '比赛快要开始，长辈在门廊帮我重新系好了鞋绳。',
    '小锥', 'none', ['#735456', '#b4806c', '#e8cda0'], 'sign'),
  card('steps', 'stands', '雨后数台阶', '下过雨的台阶颜色深浅不同，孩子们比赛谁能跨过最浅的那一级。',
    '林间', 'image', ['#425473', '#83a8a8', '#d6d3ad'], 'terrace'),
  card('rounds', 'loop', '把一圈留到傍晚', '每天把最后一圈放在灯亮的时候，踩着自己的影子慢慢走完。',
    '西椿', 'image', ['#324b5c', '#628f8a', '#edcd92'], 'track'),
  card('stride', 'loop', '同一条道上的脚步', '快跑的人从外面经过，慢走的人在靠内的一侧留出了位置。',
    '青豆', 'image', ['#425e44', '#9ca274', '#f2e1a8'], 'track'),
  card('bench', 'loop', '长椅边的聊伴', '他们总坐在第三条长椅旁，等我走完最后一圈，再一道回家。',
    '阿渚', 'text', ['#625447', '#9c9876', '#efe0b1'], 'sign'),
  card('dusk', 'lights', '灯下写给明天', '排队投明信片的时候天色暗了，门前的灯把每个人的信封照亮。',
    '白砚', 'image', ['#40394e', '#b67465', '#ffe2b5'], 'light'),
  card('ribbon', 'lights', '给归来的人留位置', '许久没见的朋友从另一侧走来，我们在入口约了下个星期。',
    '日白', 'text', ['#534a6b', '#a77e74', '#efdba6'], 'light'),
  card('eaves', 'lights', '屋檐留住一束光', '屋檐看着和从前差不多，走到下面才发现多了一条小路。',
    '池叶', 'image', ['#384557', '#968487', '#ded096'], 'terrace'),
];

export function area(id) {
  return areas.find(section => section.id === id);
}

export function abstract(post) {
  return {
    id: post.id, area: post.area, title: post.title, consent: post.consent,
    nickname: post.nickname, story: post.story,
  };
}

export function publishedCard(post, mode) {
  const {id, title, story, nickname} = post;
  return {id, title, story, nickname, mode, artwork: mode === 'image' ? post.artwork : null};
}
