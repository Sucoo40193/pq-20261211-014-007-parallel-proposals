import {DatabaseSync} from 'node:sqlite';
import {examples, areas, abstract} from '../archives/collection.js';
import {artKey} from '../archives/art.js';
import {collect} from '../curation/contribute.js';
import {listIntake, inspectIntake} from '../curation/register.js';
import {contrast, readiness} from '../curation/preview.js';
import {arrange, known, release, listOf, requireRule, canFetchArtwork} from '../curation/rules.js';

const decode = row => row === undefined ? null : JSON.parse(row.value);
const setup = Object.fromEntries(areas.map(section => [section.id, []]));
const first = {revision: 0, slots: setup};
const examplesById = new Map(examples.map(item => [item.id, {...item, artwork: artKey(item.id)}]));

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
}

export function editions(path, clock = () => new Date()) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=2000;
    CREATE TABLE IF NOT EXISTS staging (id INTEGER PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS issue (version INTEGER PRIMARY KEY, revision INTEGER UNIQUE NOT NULL, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS letters (id TEXT PRIMARY KEY, area TEXT NOT NULL, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS operations (key TEXT PRIMARY KEY, input TEXT NOT NULL, value TEXT NOT NULL);
  `);
  const staging = db.prepare('SELECT value FROM staging WHERE id=1');
  const stage = db.prepare('INSERT INTO staging VALUES (1,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value');
  const current = db.prepare('SELECT value FROM issue ORDER BY version DESC LIMIT 1');
  const selected = db.prepare('SELECT value FROM issue WHERE version=?');
  const issues = db.prepare('SELECT value FROM issue ORDER BY version DESC');
  const insert = db.prepare('INSERT INTO issue VALUES (?,?,?)');
  const received = db.prepare('SELECT input,value FROM operations WHERE key=?');
  const save = db.prepare('INSERT INTO operations VALUES (?,?,?)');

  const receivedLetters = db.prepare('SELECT value FROM letters ORDER BY rowid');
  const receive = db.prepare('INSERT INTO letters VALUES (?,?,?)');
  function allPosts() {
    const all = new Map(examplesById);
    for (const row of receivedLetters.all()) {
      const letter = decode(row);
      all.set(letter.id, letter);
    }
    return all;
  }

  function bootstrap() {
    const state = {
      revision: 0,
      slots: {stands: [{id: 'north-gate', mode: 'image'}], loop: [{id: 'rounds', mode: 'image'}],
        lights: [{id: 'dusk', mode: 'image'}]},
    };
    const seed = release(state, examplesById, '初刊 · 走进体育场', 1, '2026-12-11T00:00:00.000Z');
    insert.run(1, seed.from, JSON.stringify(seed));
    stage.run(JSON.stringify(state));
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!current.get()) bootstrap();
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    db.close();
    throw error;
  }

  function draft() {
    const state = decode(staging.get()) ?? first;
    const published = decode(current.get());
    return {...state, latest: listOf(published), areas};
  }

  function catalogue(id) {
    known(id);
    const state = draft();
    const items = [...allPosts().values()].filter(item => item.area === id).map(abstract);
    return {id, entries: items, picks: state.slots[id], revision: state.revision};
  }

  function volume(version) {
    const published = decode(version === null ? current.get() : selected.get(version));
    requireRule(published, 'missing_volume', '没有这个展刊', 404);
    return published;
  }

  function bibliography() {
    return issues.all().map(row => listOf(decode(row)));
  }

  function artwork(key) {
    return issues.all().some(row => canFetchArtwork(decode(row), key));
  }

  function commit(action, key, input) {
    requireRule(typeof key === 'string' && /^[\w-]{8,80}$/u.test(key), 'missing_key', '需要办理编号', 400);
    requireRule(Number.isSafeInteger(input.revision), 'bad_revision', '缺少工作稿版次', 400);
    const canonicalInput = JSON.stringify(canonical({action, input}));
    db.exec('BEGIN IMMEDIATE');
    try {
      const already = received.get(key);
      if (already) {
        requireRule(already.input === canonicalInput, 'duplicate_request', '原编号已用于不同内容');
        db.exec('COMMIT');
        return {...decode(already), replay: true};
      }
      const state = decode(staging.get()) ?? first;
      requireRule(state.revision === input.revision, 'stale_draft', '工作稿已改变，请刷新', 409,
        {revision: state.revision});
      let next = state;
      let offered = null;
      let letter = null;
      const posts = allPosts();
      if (action === 'layout') {
        next = arrange(state, posts, input.area, input.picks);
        stage.run(JSON.stringify(next));
      } else if (action === 'contribute') {
        letter = collect(input, clock().toISOString());
        receive.run(letter.id, letter.area, JSON.stringify(letter));
        next = {...state, revision: state.revision + 1};
        stage.run(JSON.stringify(next));
      } else {
        requireRule(action === 'publish', 'unknown_action', '未知办理入口', 404);
        const past = decode(current.get());
        requireRule(past.from !== state.revision, 'already_published', '这个工作版已经签发');
        offered = release(state, posts, input.name, past.version + 1, clock().toISOString());
        insert.run(offered.version, offered.from, JSON.stringify(offered));
      }
      const output = {revision: next.revision, volume: offered ? listOf(offered) : null, letter: letter?.id ?? null};
      save.run(key, canonicalInput, JSON.stringify(output));
      db.exec('COMMIT');
      return {...output, replay: false};
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  function proof(section) {
    const current = draft();
    const posts = allPosts();
    return section ? contrast(current, volume(current.latest.version), posts, section) : readiness(current, posts);
  }

  return {draft, catalogue, volume, bibliography, artwork, proof, commit,
    intake: query => listIntake(allPosts(), draft(), query),
    letter: (area, key) => inspectIntake(allPosts(), draft(), area, key),
    close: () => db.close()};
}
