/**
 * Junction view audit: routes trips across the Klang Valley on an offline pack, renders every
 * junction view on them with the app's renderer at the size it has in the car, from several
 * distances, and writes each frame and its numbers (where the split and the ways off it land on
 * the screen, how far apart, whether something hides them) to the output folder.
 *
 *   npx vite --port 5199 &                     (serves jv-audit.html)
 *   python3 scripts/dev/pack-server.py <pack dir> 5200 &   (graph.bin, terrain.bin with CORS)
 *   node scripts/dev/jv-audit.cjs http://localhost:5199/ http://localhost:5200/ <out dir>
 *
 * Env: DISTS (metres before the split, default 300,240,180,130,100: the camera comes no closer
 * than 100 m), SIZE (default 412x200, the
 * 1:3 view on a phone), KINDS, LIMIT, ONLY (comma list of junction numbers to redo), OCCLUSION=1
 * (also test whether something hides the ways: slow).
 */
const { chromium } = require('playwright');
const { mkdirSync, writeFileSync, readFileSync, existsSync } = require('node:fs');
const { join } = require('node:path');

const BASE = process.argv[2] ?? 'http://localhost:5199/';
const PACK = process.argv[3] ?? 'http://localhost:5200/';
const OUT = process.argv[4] ?? 'jv-audit-out';
const DISTS = (process.env.DISTS ?? '300,240,180,130,100').split(',').map(Number);
const [SW, SH] = (process.env.SIZE ?? '412x200').split('x').map(Number);
const KINDS = (process.env.KINDS ?? 'fork,exit,split,entry,merge').split(',');
const LIMIT = Number(process.env.LIMIT ?? 1000);
const ONLY = process.env.ONLY ? new Set(process.env.ONLY.split(',').map(Number)) : null;
// SHARD=k/n renders every n-th junction from the k-th (run n at once on n cores), into audit-k.json.
const [SK, SN] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const FILE = SN > 1 ? `audit-${SK}.json` : 'audit.json';
mkdirSync(join(OUT, 'f'), { recursive: true });

// Places around the Klang Valley (lat, lon), and trips between them that cross the highways.
const P = {
  klcc: [3.1579, 101.7123],
  pj: [3.1185, 101.6215],
  shahAlam: [3.0733, 101.5185],
  subang: [3.0497, 101.5856],
  puchong: [3.026, 101.617],
  putrajaya: [2.9264, 101.6964],
  cyberjaya: [2.9213, 101.6559],
  kajang: [2.9935, 101.7871],
  cheras: [3.087, 101.743],
  ampang: [3.149, 101.762],
  gombak: [3.253, 101.697],
  selayang: [3.249, 101.649],
  rawang: [3.321, 101.5767],
  sgBuloh: [3.205, 101.58],
  kepong: [3.214, 101.637],
  mutiara: [3.156, 101.611],
  bangsar: [3.13, 101.672],
  klang: [3.0449, 101.4455],
  setapak: [3.199, 101.714],
  wangsaMaju: [3.205, 101.736],
  seriKembangan: [3.03, 101.707],
  sgBesi: [3.056, 101.711],
  bukitJalil: [3.058, 101.69],
  montKiara: [3.17, 101.65],
  klSentral: [3.134, 101.686],
  bandarUtama: [3.146, 101.615],
  kotaDamansara: [3.189, 101.58],
  semenyih: [2.952, 101.844],
  nilai: [2.817, 101.798],
  klia: [2.7456, 101.7099],
  batuCaves: [3.2379, 101.684],
  huluLangat: [3.106, 101.809],
  bangi: [2.93, 101.78],
  portKlang: [2.999, 101.392],
};
const PAIRS = [
  ['klcc', 'shahAlam'], ['shahAlam', 'klcc'], ['pj', 'gombak'], ['gombak', 'putrajaya'], ['kepong', 'cheras'], ['cheras', 'kepong'],
  ['sgBuloh', 'kajang'], ['kajang', 'sgBuloh'], ['klang', 'ampang'], ['ampang', 'klang'], ['rawang', 'cyberjaya'], ['cyberjaya', 'rawang'],
  ['bangsar', 'setapak'], ['setapak', 'bangsar'], ['puchong', 'wangsaMaju'], ['wangsaMaju', 'puchong'], ['subang', 'batuCaves'], ['batuCaves', 'subang'],
  ['klia', 'klcc'], ['klcc', 'klia'], ['montKiara', 'seriKembangan'], ['seriKembangan', 'montKiara'], ['kotaDamansara', 'bukitJalil'], ['bukitJalil', 'kotaDamansara'],
  ['semenyih', 'bandarUtama'], ['bandarUtama', 'semenyih'], ['portKlang', 'kepong'], ['kepong', 'portKlang'], ['nilai', 'selayang'], ['selayang', 'nilai'],
  ['huluLangat', 'mutiara'], ['mutiara', 'huluLangat'], ['klSentral', 'bangi'], ['bangi', 'klSentral'], ['sgBesi', 'kotaDamansara'], ['shahAlam', 'wangsaMaju'],
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 900, height: 700 }, deviceScaleFactor: 2 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(BASE + 'jv-audit.html');
  await page.waitForFunction(() => window.__audit, null, { timeout: 60_000 });
  await page.evaluate((p) => window.__audit.load(p), PACK);
  await page.evaluate(([w, h]) => window.__audit.size(w, h), [SW, SH]);
  await page.evaluate((on) => window.__audit.occlude(on), process.env.OCCLUSION === '1');
  // TUNE='{"far":10}': camera settings to try (see JV_CAMERA in src/junction/framing.ts).
  if (process.env.TUNE) await page.evaluate((t) => window.__audit.tune?.(t), JSON.parse(process.env.TUNE));
  const seen = new Set();
  const list = [];
  for (const [a, b] of PAIRS) {
    const trip = { from: P[a], to: P[b] };
    const r = await page.evaluate((t) => window.__audit.plan(t), trip);
    if (r.error) {
      console.log(`trip ${a} -> ${b}: ${r.error}`);
      continue;
    }
    let n = 0;
    for (const j of r.junctions) {
      if (!KINDS.includes(j.kind)) continue;
      const key = `${j.lat.toFixed(4)},${j.lon.toFixed(4)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      list.push({ trip: `${a}>${b}`, ri: r.ri, ...j });
      n++;
    }
    console.log(`trip ${a} -> ${b}: ${r.km.toFixed(1)} km, ${r.junctions.length} views, ${n} new`);
  }
  console.log(`${list.length} junctions`);
  const prev = ONLY && existsSync(join(OUT, FILE)) ? JSON.parse(readFileSync(join(OUT, FILE), 'utf8')) : [];
  const results = [];
  for (const [n, j] of list.slice(0, LIMIT).entries()) {
    if (n % SN !== SK) continue;
    if (ONLY && !ONLY.has(n)) {
      const old = prev.find((x) => x.n === n);
      if (old) results.push(old);
      continue;
    }
    const frames = [];
    try {
      for (const d of DISTS) {
        const m = await page.evaluate(([ri, ji, d]) => window.__audit.show(ri, ji, d), [j.ri, j.ji, d]);
        await sleep(30);
        const el = await page.$('.jv');
        await el.screenshot({ path: join(OUT, 'f', `${n}-${d}.png`) });
        frames.push(m);
      }
    } catch (e) {
      console.log(`#${n} failed: ${e.message}`);
    }
    results.push({ n, ...j, frames });
    if (results.length % 10 === 0) {
      writeFileSync(join(OUT, FILE), JSON.stringify(results));
      console.log(`#${n} ${j.kind} ${j.step}`);
    }
  }
  writeFileSync(join(OUT, FILE), JSON.stringify(results));
  writeFileSync(join(OUT, `errors-${SK}.json`), JSON.stringify(errors.slice(0, 50), null, 1));
  console.log(`done: ${results.length} junctions, ${errors.length} page errors`);
  await browser.close();
})().catch((e) => {
  console.error(e);
  process.exit(2);
});
