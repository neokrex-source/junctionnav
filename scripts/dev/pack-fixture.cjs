/**
 * Small offline packs for the browser checks, made of the demo network: a catalog of four
 * (Peninsular Malaysia and Singapore, Sabah, Sarawak and Brunei, both published with the site;
 * Thailand and Japan: Kanto, on GitHub's release servers) whose files the check serves itself.
 * Each pack has the demo road graph and place index, stand-in map symbols and a PMTiles archive:
 * empty, except Peninsular Malaysia's, which has zoom-15 tiles over the demo network with rows of
 * buildings, a park, a petrol station and a town (tests/demoTiles.ts).
 *
 *   const { demo, served, CATALOG } = require('./pack-fixture.cjs')(outDir);
 */
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { gzipSync } = require('node:zlib');

module.exports = function packFixture(OUT) {
const DEMO = join(OUT, 'demo-pack');
execFileSync('npx', ['vitest', 'run', 'tests/demoPack.dump.test.ts'], { env: { ...process.env, DEMO_PACK_OUT: DEMO }, stdio: 'pipe' });
const demo = JSON.parse(readFileSync(join(DEMO, 'demo.json'), 'utf8'));

/** A valid PMTiles archive with no tiles (the map draws nothing from it, which is fine here). */
function pmtiles(bbox) {
  const h = Buffer.alloc(127);
  h.write('PMTiles', 0, 'ascii');
  h.writeUInt8(3, 7);
  const root = Buffer.from([0]);
  const meta = Buffer.from(JSON.stringify({ vector_layers: [] }));
  const u64 = (v, at) => h.writeBigUInt64LE(BigInt(v), at);
  u64(127, 8);
  u64(root.length, 16);
  u64(127 + root.length, 24);
  u64(meta.length, 32);
  u64(127 + root.length + meta.length, 40);
  u64(0, 48);
  u64(127 + root.length + meta.length, 56);
  u64(0, 64);
  h.writeUInt8(1, 96);
  h.writeUInt8(1, 97);
  h.writeUInt8(1, 98);
  h.writeUInt8(1, 99);
  h.writeUInt8(0, 100);
  h.writeUInt8(15, 101);
  h.writeInt32LE(Math.round(bbox[0] * 1e7), 102);
  h.writeInt32LE(Math.round(bbox[1] * 1e7), 106);
  h.writeInt32LE(Math.round(bbox[2] * 1e7), 110);
  h.writeInt32LE(Math.round(bbox[3] * 1e7), 114);
  // Padding so the file comes in two parts.
  return Buffer.concat([h, root, meta, Buffer.alloc(1800)]);
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGN4VqFBEmIY1TCqYfhqAAAUGoYQFRF6QAAAAABJRU5ErkJggg==', 'base64');
function assets() {
  const files = { 'sprites/light.json': Buffer.from('{}'), 'sprites/light.png': PNG, 'sprites/dark.json': Buffer.from('{}'), 'sprites/dark.png': PNG };
  const index = {};
  let off = 0;
  for (const [k, b] of Object.entries(files)) {
    index[k] = [off, b.length];
    off += b.length;
  }
  return { bin: Buffer.concat(Object.values(files)), json: Buffer.from(JSON.stringify(index)) };
}

/** Pack files served by the check, and the catalog entry for them. */
const served = new Map();
function pack(id, name, group, bbox, web) {
  const version = '20261102T0100';
  const a = assets();
  const files = [
    // The pack around the demo network has its map tiles (buildings for the 3D views); the rest none.
    ['tiles.pmtiles', id === 'peninsular-my' ? readFileSync(join(DEMO, 'tiles.pmtiles')) : pmtiles(bbox), false],
    ['graph.bin', readFileSync(join(DEMO, 'graph.bin')), true],
    ['places.bin', readFileSync(join(DEMO, 'places.bin')), true],
    ['assets.bin', a.bin, true],
    ['assets.json', a.json, false],
  ];
  const manifest = { id, name: name.en, version, built: '2026-11-02T01:00:00Z', bbox, drivingSide: 'left', attribution: '© OpenStreetMap contributors', files: [] };
  for (const [fname, data, gz] of files) {
    const body = gz ? gzipSync(data) : data;
    const PART = 1024;
    const parts = [];
    for (let i = 0, k = 0; i < body.length; i += PART, k++) {
      const path = `${version}.${fname}${gz ? '.gz' : ''}.${String(k).padStart(3, '0')}`;
      const url = web ? `${id}/${path}` : `https://github.com/neokrex-source/junctionnav/releases/download/maps-${id}/${path}`;
      served.set(`${id}/${path}`, body.subarray(i, i + PART));
      parts.push({ path: url, size: Math.min(PART, body.length - i) });
    }
    manifest.files.push({ name: fname, size: data.length, ...(gz ? { gzip: true } : {}), parts });
  }
  return { id, name, group, countries: [], bbox, web, manifest };
}
const CATALOG = {
  v: 1,
  built: '2026-11-02T02:00:00Z',
  packs: [
    pack('peninsular-my', { en: 'Peninsular Malaysia and Singapore', ms: 'Semenanjung Malaysia dan Singapura' }, 'sea', [99.45, 1.15, 104.65, 6.85], true),
    pack('my-borneo', { en: 'Sabah, Sarawak and Brunei', ms: 'Sabah, Sarawak dan Brunei' }, 'sea', [109.5, 0.8, 119.4, 7.45], true),
    pack('th', { en: 'Thailand', ms: 'Thailand' }, 'sea', [97.3, 5.6, 105.7, 20.5], false),
    pack('jp-kanto', { en: 'Japan: Kanto (Tokyo)', ms: 'Jepun: Kanto (Tokyo)', ja: '関東' }, 'east', [138.4, 34.8, 141.0, 37.2], false),
  ],
};

  return { demo, served, CATALOG };
};
