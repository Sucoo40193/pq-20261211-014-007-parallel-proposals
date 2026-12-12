import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFile, mkdir, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {chromium} from 'playwright-core';
import {editions} from '../wall/editions.js';
import {showroom} from '../wall/http.js';
import {trace, phases, stability, standard, waterfall} from './trace.js';
import {walk} from './journey.js';

const manifest = JSON.parse(await readFile('dist/manifest.json', 'utf8'));
const browser = await chromium.launch({args: ['--no-sandbox', '--disable-dev-shm-usage']});

async function measure(build) {
  const issue = editions(':memory:');
  const app = showroom(issue, resolve('dist', build));
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  const context = await browser.newContext({viewport: standard.viewport, isMobile: true, hasTouch: true, acceptDownloads: true});
  try {
    const origin = 'http://127.0.0.1:' + app.address().port;
    const page = await context.newPage();
    const faults = [];
    page.on('pageerror', error => faults.push(error.message));
    const meter = await trace(context, page, origin);
    const result = await walk(page, origin, meter);
    assert.deepEqual(faults, []);
    const stages = phases(result.requests);
    assert.ok(!stages.entry.tile && !stages.entry.detail);
    assert.equal(stages.strip.tile.count, 1);
    assert.equal(stages.detail.detail.count, 1);
    assert.ok(!stages.curate.detail && !stages.letter.detail && !stages.compare.detail);
    assert.ok(!stages.publish.detail);
    assert.ok(!stages.merge?.detail, '合并核对不得请求大图');
    assert.ok(stages.merge?.api?.count >= 1);
    if (build === 'split') {
      for (const [name, phase] of [['folio', 'strip'], ['large-card', 'detail'],
        ['curator', 'curate'], ['letters', 'letter'], ['checklist', 'compare'],
        ['proposals', 'merge']]) {
        const chunk = manifest[build].find(item => item.sources.includes('front/' + name + '.js'));
        assert.ok(result.requests.some(row => row.path === '/' + chunk.url && row.phase === phase), name);
      }
    }
    assert.equal(result.final.display.viewport, result.final.display.content);
    const layout = stability(result.final.display.layout);
    assert.ok(layout <= .1);
    return {stages, layout, decision: result.decision, merge: result.merge,
      runtime: result.final.values, timeline: waterfall(result.requests)};
  } finally {
    await context.close();
    await new Promise((resolve, reject) => app.close(error => error ? reject(error) : resolve()));
    issue.close();
  }
}

try {
  const single = await measure('single');
  const split = await measure('split');
  assert.deepEqual(single.decision, split.decision);
  assert.ok(split.stages.entry.script.wire < single.stages.entry.script.wire * .7);
  const data = {standard, chromium: browser.version(), single, split};
  if (process.env.WALL_REPORT) {
    const directory = resolve(process.env.WALL_REPORT);
    await mkdir(directory, {recursive: true});
    await writeFile(resolve(directory, 'postcards.json'), JSON.stringify(data, null, 2) + '\n');
  }
  const summary = ({timeline, ...report}) => ({...report, requests: timeline.length});
  console.log(JSON.stringify({...data, single: summary(single), split: summary(split)}, null, 2));
} finally {
  await browser.close();
}
