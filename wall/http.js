import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {extname, join} from 'node:path';
import {art} from '../archives/art.js';
import {proof} from '../curation/preview.js';
import {indexOf} from '../curation/index.js';
import {listOf, publicCard, publicSection, requireRule, RuleError} from '../curation/rules.js';

const mime = {'.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.html': 'text/html; charset=utf-8'};

function write(response, code, type, body, headers = {}) {
  response.writeHead(code, {'content-type': type, ...headers});
  response.end(body);
}

function json(response, code, data) {
  write(response, code, 'application/json; charset=utf-8', JSON.stringify(data), {'cache-control': 'no-store'});
}

async function payload(request) {
  requireRule(request.headers['content-type']?.split(';')[0] === 'application/json',
    'content_type', '请提交 JSON 排版稿', 415);
  const parts = [];
  let size = 0;
  for await (const part of request) {
    size += part.length;
    if (size <= 4096) parts.push(part);
  }
  requireRule(size <= 4096, 'request_size', '排版稿过长', 413);
  let draft;
  try {
    draft = JSON.parse(Buffer.concat(parts).toString());
  } catch {
    throw new RuleError('bad_json', '排版稿格式不正确', 400);
  }
  requireRule(draft && typeof draft === 'object' && !Array.isArray(draft), 'bad_json', '请提交排版对象', 400);
  return draft;
}

function artwork(request, response, ledger, key, quality) {
  requireRule(ledger.artwork(key), 'image_hidden', '展墙未公开这份图样', 404);
  const asset = art(key, quality);
  requireRule(asset, 'image_missing', '图样不存在', 404);
  const headers = {etag: asset.etag, 'cache-control': 'public, max-age=31536000, immutable'};
  if (request.headers['if-none-match'] === asset.etag) {
    response.writeHead(304, headers);
    response.end();
    return;
  }
  write(response, 200, 'image/png', asset.body, {...headers, 'content-length': asset.body.length});
}

function read(url, ledger, request, response) {
  const path = url.pathname;
  if (path === '/api/intake') return json(response, 200, ledger.intake(url.searchParams));
  const letter = path.match(/^\/api\/intake\/([a-z]+)\/([a-z0-9-]+)$/u);
  if (letter) return json(response, 200, ledger.letter(letter[1], letter[2]));
  const index = path.match(/^\/api\/index\/(\d+)$/u);
  if (index) return json(response, 200, indexOf(ledger.volume(Number(index[1])), url.searchParams));
  if (path === '/api/show') return json(response, 200, listOf(ledger.volume(null)));
  if (path === '/api/volumes') return json(response, 200, ledger.bibliography());
  if (path === '/api/draft') return json(response, 200, ledger.draft());
  const preview = path.match(/^\/api\/proof(?:\/([a-z]+))?$/u);
  if (preview) return json(response, 200, ledger.proof(preview[1]));
  if (path === '/api/proposals') return json(response, 200, ledger.proposals());
  const proposalCard = path.match(/^\/api\/proposals\/([\w-]+)\/([a-z]+)\/([a-z0-9-]+)$/u);
  if (proposalCard) return json(response, 200, ledger.proposalCard(proposalCard[1], proposalCard[2], proposalCard[3]));
  const proposal = path.match(/^\/api\/proposals\/([\w-]+)$/u);
  if (proposal) return json(response, 200, ledger.proposal(proposal[1]));
  if (path === '/api/merges') return json(response, 200, ledger.merges());
  const mergeCard = path.match(/^\/api\/merges\/([\w-]+)\/([a-z]+)\/([a-z0-9-]+)$/u);
  if (mergeCard) return json(response, 200, ledger.mergeCard(mergeCard[1], mergeCard[2], mergeCard[3]));
  const merge = path.match(/^\/api\/merges\/([\w-]+)$/u);
  if (merge) return json(response, 200, ledger.merge(merge[1]));
  const download = path.match(/^\/api\/volumes\/(\d+)\.txt$/u);
  if (download) {
    const selected = ledger.volume(Number(download[1]));
    return write(response, 200, 'text/plain; charset=utf-8', proof(selected), {
      'content-disposition': 'attachment; filename="postcards-' + selected.version + '.txt"',
      'cache-control': 'no-store',
    });
  }
  const tray = path.match(/^\/api\/draft\/([a-z]+)$/u);
  if (tray) return json(response, 200, ledger.catalogue(tray[1]));
  const image = path.match(/^\/api\/art\/([a-z-]+-[a-f0-9]{12})\/(tile|detail)\.png$/u);
  if (image) return artwork(request, response, ledger, image[1], image[2]);
  const view = path.match(/^\/api\/volumes\/(\d+)(?:\/([a-z]+)(?:\/([a-z0-9-]+))?)?$/u);
  requireRule(view && Number.isSafeInteger(Number(view[1])), 'not_found', '未找到这个展墙入口', 404);
  const record = ledger.volume(Number(view[1]));
  if (view[3]) return json(response, 200, publicCard(record, view[2], view[3]));
  return json(response, 200, view[2] ? publicSection(record, view[2]) : listOf(record));
}

export function showroom(ledger, directory) {
  return createServer(async (request, response) => {
    response.setHeader('x-content-type-options', 'nosniff');
    response.setHeader('content-security-policy', "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    try {
      const url = new URL(request.url, 'http://localhost');
      const path = url.pathname;
      if (request.method === 'POST') {
        const edit = path.match(/^\/api\/draft\/(layout|publish|contribute|propose|review|resolve)$/u);
        requireRule(edit, 'not_found', '没有这个办理入口', 404);
        const result = ledger.commit(edit[1], request.headers['x-edit'], await payload(request));
        return json(response, result.replay ? 200 : 201, result);
      }      requireRule(request.method === 'GET', 'bad_method', '只读入口请使用 GET', 405);
      if (path.startsWith('/api/')) return read(url, ledger, request, response);
      const name = path === '/' ? 'index.html' : path.slice(1);
      requireRule(/^(?:chunks\/)?[\w-]+\.(?:js|css|html)$/u.test(name), 'not_found', '没有此页面', 404);
      const file = await readFile(join(directory, name)).catch(error => {
        if (error.code === 'ENOENT') throw new RuleError('not_found', '没有此资源', 404);
        throw error;
      });
      write(response, 200, mime[extname(name)], file, {'content-length': file.length,
        'cache-control': path.startsWith('/chunks/') ? 'public, max-age=31536000, immutable' : 'no-cache'});
    } catch (error) {
      if (error instanceof RuleError) return json(response, error.status, {code: error.code, message: error.message, details: error.details});
      console.error(error);
      json(response, 500, {code: 'temporarily_unavailable', message: '展墙暂时无法使用'});
    }
  });
}
