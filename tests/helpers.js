import {once} from 'node:events';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {editions} from '../wall/editions.js';
import {showroom} from '../wall/http.js';

export function clock() {
  let tick = 0;
  return () => new Date(Date.UTC(2026, 11, 11, 8, tick++));
}

export function desk(t, path = ':memory:') {
  const ledger = editions(path, clock());
  t.after(() => ledger.close());
  return ledger;
}

export async function directory(t) {
  const path = await mkdtemp(join(tmpdir(), 'postcard-check-'));
  t.after(() => rm(path, {force: true, recursive: true}));
  return path;
}

export async function api(t, path = 'unused') {
  const ledger = editions(':memory:', clock());
  const server = showroom(ledger, path);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    ledger.close();
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  let counter = 1;
  async function post(operation, body, key = 'http-postcard-' + counter++) {
    const response = await fetch(origin + '/api/draft/' + operation, {
      method: 'POST', headers: {'content-type': 'application/json', 'x-edit': key},
      body: JSON.stringify(body),
    });
    return {status: response.status, content: await response.json()};
  }
  async function get(path, headers) {
    return fetch(origin + path, {headers});
  }
  async function getJson(path) {
    const response = await get(path);
    return {status: response.status, data: await response.json(), cache: response.headers.get('cache-control')};
  }
  return {ledger, origin, post, get, getJson};
}

export const textCard = {id: 'chalk', mode: 'text'};
export const imageCard = {id: 'north-gate', mode: 'image'};
export const section = 'stands';

export function submission(changes = {}) {
  return {revision: 0, area: 'stands', title: '廊下的风铃', story: '那年我听见秋风把风铃吹响。',
    nickname: '白羽', consent: 'text', ...changes};
}
