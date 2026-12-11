import {resolve} from 'node:path';
import {editions} from './editions.js';
import {showroom} from './http.js';

const build = process.env.WALL_BUILD ?? 'split';
if (!['single', 'split'].includes(build)) throw new Error('无法使用指定构建');
const ledger = editions(process.env.WALL_DB ?? 'postcards.sqlite');
const instance = showroom(ledger, resolve('dist', build));
instance.listen(Number(process.env.PORT ?? 8080), '127.0.0.1', () =>
  console.log('城市记忆邮展 http://127.0.0.1:' + instance.address().port));
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => instance.close(() => ledger.close()));
