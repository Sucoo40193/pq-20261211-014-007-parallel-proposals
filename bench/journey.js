import assert from 'node:assert/strict';

const tagged = (page, key, value) => page.locator('[data-' + key + (value ? '="' + value + '"' : '') + ']');

async function showImage(page, size) {
  await page.waitForFunction(width => Array.from(document.querySelectorAll('#desk img')).some(item =>
    item.naturalWidth === width && item.complete), size);
  await page.locator('#desk img').last().evaluate(node => node.decode());
}

async function go(page, key, value) {
  await tagged(page, key, value).click();
}

async function confirmed(page, control, suffix, expected = 201) {
  const pending = page.waitForResponse(line => line.url().endsWith('/api/draft/' + suffix));
  await control.click();
  const reply = await pending;
  assert.equal(reply.status(), expected, await reply.text());
  const value = await reply.json();
  await page.waitForFunction(() => /办理完成|原办理结果/u.test(document.getElementById('announcement').textContent));
  return value;
}

async function writeLetter(page) {
  await go(page, 'contribute');
  await page.locator('input[name=title]').fill('廊下的风铃');
  await page.locator('input[name=nickname]').fill('白羽');
  await page.locator('textarea[name=story]').fill('那年运动会刚开场，风铃响了一下，我在廊下等同伴。');
  return await confirmed(page, tagged(page, 'receive'), 'contribute');
}

async function lostPublication(page, origin) {
  let first;
  await page.route('**/api/draft/publish', async route => {
    const response = await route.fetch();
    assert.equal(response.status(), 201);
    first = await response.json();
    await route.abort('failed');
  }, {times: 1});
  await page.locator('input[name=name]').fill('看台与绕场 · 第三次彩排');
  await go(page, 'publish');
  const retry = page.getByRole('button', {name: '重新确认'});
  await retry.waitFor({state: 'visible'});
  const restored = await confirmed(page, retry, 'publish', 200);
  assert.deepEqual(restored, {...first, replay: true});
  const history = await page.request.get(origin + '/api/volumes').then(response => response.json());
  assert.deepEqual(history.map(row => row.version), [2, 1]);
  return restored;
}

async function signedText(page, version) {
  const download = page.waitForEvent('download');
  await page.getByRole('link', {name: '下载第 ' + version + ' 刊展签'}).click();
  const file = await download;
  assert.equal(file.suggestedFilename(), 'postcards-' + version + '.txt');
  const stream = await file.createReadStream();
  const body = [];
  for await (const chunk of stream) body.push(chunk);
  return Buffer.concat(body).toString('utf8');
}

export async function walk(page, origin, monitor) {
  await page.goto(origin, {waitUntil: 'load'});
  await tagged(page, 'section', 'stands').waitFor({state: 'visible'});
  const initial = await monitor.metrics();

  monitor.boundary('strip');
  await go(page, 'section', 'stands');
  await showImage(page, 160);
  assert.equal(await tagged(page, 'card', 'north-gate').count(), 1);
  assert.equal(await tagged(page, 'card', 'ties').count(), 0);

  monitor.boundary('detail');
  await go(page, 'card', 'north-gate');
  await showImage(page, 560);
  await tagged(page, 'card-title', 'north-gate').waitFor();

  monitor.boundary('curate');
  await page.getByRole('button', {name: '策展工作台'}).click();
  await tagged(page, 'add', 'chalk-text').waitFor();
  assert.equal(await tagged(page, 'add', 'chalk-image').count(), 0);
  assert.equal(await tagged(page, 'add', 'ties-text').count(), 0);
  const denied = await page.evaluate(async () => {
    const response = await fetch('/api/draft/layout', {
      headers: {'content-type': 'application/json', 'x-edit': 'rejected-media'},
      method: 'POST', body: JSON.stringify({revision: 0, area: 'stands', picks: [{id: 'chalk', mode: 'image'}]}),
    });
    return {status: response.status, body: await response.json()};
  });
  assert.equal(denied.status, 409);
  assert.equal(denied.body.code, 'permission');
  await go(page, 'add', 'chalk-text');
  assert.equal((await confirmed(page, tagged(page, 'save-area', 'stands'), 'layout')).revision, 1);

  monitor.boundary('letter');
  const inserted = await writeLetter(page);
  assert.equal(inserted.revision, 2);
  await go(page, 'add', inserted.letter + '-text');
  assert.equal((await confirmed(page, tagged(page, 'save-area', 'stands'), 'layout')).revision, 3);

  monitor.boundary('compare');
  await go(page, 'preview');
  await go(page, 'compare', 'stands');
  await page.getByText('第 3 位 · 新增').waitFor();
  await go(page, 'tray', 'stands');
  assert.equal(await tagged(page, 'publish').isDisabled(), false);

  monitor.boundary('publish');
  const outcome = await lostPublication(page, origin);
  assert.equal(outcome.volume.sections[0].count, 3);
  await go(page, 'section', 'stands');
  await go(page, 'card', 'chalk');
  await tagged(page, 'card-title', 'chalk').waitFor();
  assert.equal(await page.locator('img[width="560"]').count(), 0);

  monitor.boundary('historical');
  await page.getByRole('button', {name: '历次展刊'}).click();
  const printed = await signedText(page, 2);
  assert.match(printed, /廊下的风铃/u);
  await go(page, 'volume', '1');
  await go(page, 'section', 'stands');
  await tagged(page, 'card', 'north-gate').waitFor();
  assert.equal(await tagged(page, 'card', 'chalk').count(), 0);
  assert.equal(await tagged(page, 'card', inserted.letter).count(), 0);
  monitor.boundary('index');
  await page.getByRole('button', {name: '查找展签'}).click();
  await page.locator('input[name=q]').fill('北门');
  await page.getByRole('button', {name: '查找', exact: true}).click();
  await go(page, 'index-card', 'north-gate');
  await tagged(page, 'card-title', 'north-gate').waitFor();
  const current = await page.request.get(origin + '/api/show').then(reply => reply.json());
  return {initial, final: await monitor.metrics(), requests: monitor.rows(),
    decision: {permission: denied.body.code, released: current.version, stands: current.sections[0].count,
      original: await page.locator('#issue').textContent(), receipt: outcome.replay,
      content: printed.split('\n').filter(line => !line.startsWith('签发 '))}};
}
