import {randomUUID} from 'node:crypto';
import {known, text, requireRule} from './rules.js';

export function collect(input, at) {
  const section = known(input.area);
  requireRule(['text', 'none'].includes(input.consent), 'bad_consent', '请选择文字投稿的公开授权', 422);
  return {
    id: 'letter-' + randomUUID().replaceAll('-', ''),
    area: section.id,
    title: text(input.title, '明信片题名', 48),
    story: text(input.story, '回忆正文', 220),
    nickname: text(input.nickname, '署名', 24),
    consent: input.consent,
    artwork: null,
    receivedAt: at,
  };
}
