import {deflateSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {examples} from './collection.js';

const formats = {tile: [160, 104], detail: [560, 364]};
const assets = new Map();
const checksums = Uint32Array.from({length: 256}, (_, i) => {
  for (let bit = 0; bit < 8; bit++) i = (i >>> 1) ^ ((i & 1) * 0xedb88320);
  return i;
});

function chunk(name, data) {
  const box = Buffer.alloc(data.length + 12);
  box.writeUInt32BE(data.length);
  box.write(name, 4, 4, 'ascii');
  box.set(data, 8);
  let crc = 0xffffffff;
  for (const byte of box.subarray(4, 8 + data.length)) crc = checksums[(crc ^ byte) & 255] ^ (crc >>> 8);
  box.writeUInt32BE((crc ^ 0xffffffff) >>> 0, data.length + 8);
  return box;
}

function band(kind, x, y) {
  if (kind === 'terrace') {
    const tiers = [.21, .37, .53, .69];
    const step = tiers.findIndex((edge, i) => y > edge && y < edge + .09 && x > .08 + i * .08);
    return step >= 0 ? 2 : Number(y > .50);
  }
  if (kind === 'track') {
    const distance = Math.hypot((x - .46) * .8, (y - .85) * 1.3);
    return distance > .46 && distance < .71 && distance % .064 < .012 ? 2 : Number(distance > .45);
  }
  if (kind === 'light') {
    const halo = Math.hypot((x - .68) * 1.35, y - .24);
    return halo < .11 ? 2 : Number(halo < .31 || y > x * .1 + .66);
  }
  return (x > .24 && x < .75 && y > .32 && y < .53) ? 2 : Number(y > .47);
}

function rgb(text) {
  return [1, 3, 5].map(start => Number.parseInt(text.slice(start, start + 2), 16));
}

function png(post, width, height) {
  const stride = width * 3 + 1;
  const pixels = Buffer.alloc(stride * height);
  const palette = post.palette.map(rgb);
  let state = 77223;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      const grain = ((state >>> 28) % 7) - 3;
      const tone = palette[band(post.pattern, x / width, y / height)];
      const faded = Math.round(7 * Math.cos((y / height) * 4));
      const at = y * stride + x * 3 + 1;
      for (let c = 0; c < tone.length; c++) pixels[at + c] = Math.min(255, Math.max(0, tone[c] + grain + faded));
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}

export function artKey(id) {
  const sample = examples.find(item => item.id === id);
  return sample ? id + '-' + createHash('sha256').update(JSON.stringify([sample.palette, sample.pattern])).digest('hex').slice(0, 12) : null;
}

export function art(key, quality) {
  const size = Object.hasOwn(formats, quality) && formats[quality];
  const card = size && examples.find(item => artKey(item.id) === key);
  if (!card) return null;
  const output = key + '/' + quality;
  if (!assets.has(output)) {
    const body = png(card, ...size);
    assets.set(output, {body, etag: '"' + createHash('sha256').update(body).digest('hex') + '"', width: size[0], height: size[1]});
  }
  return assets.get(output);
}
