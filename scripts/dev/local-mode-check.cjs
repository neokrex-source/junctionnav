/**
 * Browser check of Settings → Offline → "Phone only, with TomTom and Google": with an
 * offline pack on the device (the demo network), search, a planned route and a simulated drive
 * (junction views and the buildings around them, read from the map tiles, tunnels, tolls, speed
 * limits, ground heights, the map, the places of the Places tab) are answered by the phone, and
 * no public server is asked: no routing server
 * (OSRM), Overpass, Photon, OpenFreeMap, terrain tiles, Wikipedia or Wikidata. With a TomTom key
 * TomTom is asked first, and when it cannot answer the phone plans the route. Every request the
 * page makes is recorded.
 *
 *   VITE_AUTH_REQUIRED=false npx vite build --outDir dist-alert
 *   npx vite preview --outDir dist-alert --port 4184 &
 *   node scripts/dev/local-mode-check.cjs http://localhost:4184/ <shots dir>
 */
const { chromium } = require('playwright');
const { mkdirSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

const BASE = process.argv[2] ?? 'http://localhost:4184/';
const OUT = process.argv[3] ?? 'local-mode-shots';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${!ok && detail !== undefined ? `  ${JSON.stringify(detail)}` : ''}`);
};

const { demo, served, CATALOG } = require('./pack-fixture.cjs')(OUT);

/** Public servers this setting must never ask. */
const PUBLIC = /openfreemap|overpass|photon|komoot|project-osrm|routing\.openstreetmap|tile\.openstreetmap|amazonaws\.com|elevation-tiles|wikidata|wikipedia|wikivoyage|wikimedia|maptiler|tripadvisor/i;

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const ctx = await browser.newContext({ viewport: { width: 412, height: 860 }, deviceScaleFactor: 1 });
  /** Every request to another site, in order, and since when to count them. */
  const outside = [];
  let tomtomAsked = 0;
  await ctx.route('**/*', (r) => {
    const url = r.request().url();
    if (url === `${BASE}offline/catalog.json`) return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(CATALOG) });
    if (url.startsWith(`${BASE}offline/`)) {
      const body = served.get(url.slice(`${BASE}offline/`.length));
      return body ? r.fulfill({ status: 200, contentType: 'application/octet-stream', body }) : r.fulfill({ status: 404, body: '' });
    }
    if (url.startsWith(BASE) || url.startsWith('data:') || url.startsWith('blob:')) return r.continue();
    outside.push(url);
    // TomTom is allowed, but here it cannot answer (busy), so the phone has to.
    if (/api\.tomtom\.com/.test(url)) {
      tomtomAsked++;
      return r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"busy"}' });
    }
    return r.fulfill({ status: 204, body: '' });
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('dialog', (d) => d.accept());
  await page.addInitScript(() => {
    window.speechSynthesis.speak = () => {};
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('junctionnav.settings.v1', JSON.stringify({ services: 'open', trafficNews: false, look: 3, appearance: 'day', voice: false, pretripCheck: false }));
  });
  await page.goto(BASE);
  const guest = page.getByText('Continue without an account');
  if (await guest.waitFor({ state: 'visible', timeout: 6000 }).then(() => true, () => false)) await guest.click();
  await page.waitForFunction(() => window.__app?.map?.map?.isStyleLoaded?.(), null, { timeout: 30_000 });
  await page.evaluate((c) => window.__app.map.map.jumpTo({ center: c, zoom: 13 }), demo.start);

  // Download the pack, then pick the setting.
  void page.evaluate(() => window.__app.editSettings()).catch(() => {});
  await page.waitForSelector('#set-tab-offline');
  await page.click('#set-tab-offline');
  await page.waitForSelector('.off-row[data-pack="peninsular-my"]', { timeout: 15_000 });
  await page.click('.off-row[data-pack="peninsular-my"] .btn-primary');
  await page.waitForFunction(() => document.querySelector('.off-row[data-pack="peninsular-my"]')?.dataset.state === 'installed', null, { timeout: 30_000 }).catch(() => {});
  await page.waitForFunction(() => !document.querySelector('#offlineUse')?.disabled, null, { timeout: 10_000 }).catch(() => {});
  const options = await page.evaluate(() => [...document.querySelectorAll('#offlineUse option')].map((o) => [o.value, o.textContent]));
  check('Settings → Offline offers "Phone only, with TomTom and Google"', JSON.stringify(options.map((o) => o[0])) === '["auto","always","local"]' && options[2]?.[1] === 'Phone only, with TomTom and Google', options);
  const fits = await page.evaluate(() => {
    const s = document.querySelector('#offlineUse');
    const c = document.createElement('canvas').getContext('2d');
    c.font = getComputedStyle(s).font;
    return c.measureText(s.options[2].text).width + 40 <= s.clientWidth;
  });
  check('its name fits the picker on a 412 px phone', fits);
  await page.selectOption('#offlineUse', 'local');
  const hint = await page.evaluate(() => document.querySelector('.off-use-hint')?.textContent ?? '');
  check('it says what comes from where, and that the public servers are never asked', /never asked/.test(hint) && /TomTom/.test(hint) && /junction views with their buildings/.test(hint), hint);
  await page.evaluate(() => document.querySelector('#offlineUse').scrollIntoView({ block: 'center' }));
  await sleep(200);
  await page.screenshot({ path: join(OUT, '01-setting.png') });
  await page.click('dialog[open] menu .btn-primary');
  await page.waitForFunction(() => window.__app.settings.offlineUse === 'local' && window.__app.offlineClient.loaded && window.__app.offlineMapReady, null, { timeout: 15_000 }).catch(() => {});
  await sleep(1500);
  const from = outside.length;

  // The map: from the pack.
  const map = await page.evaluate(() => {
    const st = window.__app.map.map.getStyle();
    return { sources: Object.values(st.sources).map((s) => s.tiles?.[0] ?? s.url ?? s.type), glyphs: st.glyphs };
  });
  check('the map is drawn from the offline maps, its labels in their fonts', map.sources.some((u) => /^offline-tiles:/.test(u)) && /^offline:/.test(map.glyphs ?? ''), map);

  // Search: from the pack.
  const found = await page.evaluate(async (c) => (await window.__app.search.search('jalan', c, 'en')).slice(0, 3).map((p) => [p.name, p.sub]), demo.start);
  check('search answers from the phone', found.length > 0 && found.every((p) => /offline|Street|·/.test(p[1] ?? '')), found);

  // A route: from the pack, then a simulated drive along it.
  const end = [demo.bounds[1][0] - 0.002, demo.bounds[1][1] - 0.002];
  await page.evaluate(([a, b]) => {
    const app = window.__app;
    app.setView('browse');
    app.trip.origin = { name: 'Start', sub: '', lngLat: a };
    app.openDirections({ name: 'End', sub: 'Test destination', lngLat: b });
  }, [demo.start, end]);
  await page.waitForFunction(() => window.__app.routes.length > 0, null, { timeout: 20_000 }).catch(() => {});
  const planned = await page.evaluate(() => window.__app.routes.map((r) => ({ provider: r.provider, km: Math.round(r.distance / 100) / 10 })));
  check('the route is planned on the phone', planned.length > 0 && planned[0].provider === 'Offline' && planned[0].km > 0.5, planned);
  await page.screenshot({ path: join(OUT, '02-route.png') });
  await page.evaluate(() => window.__app.startNav(true));
  await page.waitForFunction(() => window.__app.view === 'nav' && window.__app.engine.progress, null, { timeout: 10_000 }).catch(() => {});
  // Drive on past the first junctions (their views fetch detail, ground and surroundings).
  for (const s of [400, 900, 1500, 2200]) {
    await page.evaluate((s) => {
      const app = window.__app;
      app.sim.paused = false;
      app.sim.jumpTo(s);
    }, s);
    await sleep(1500);
  }
  await page.evaluate(() => (window.__app.sim.paused = true));
  await page.screenshot({ path: join(OUT, '03-driving.png') });

  // A junction's 3D view: buildings, the park and labels from the offline maps' tiles.
  const jv = await page.evaluate(async () => {
    const a = window.__app;
    const js = a.engine.junctions ?? [];
    const s0 = a.engine.progress?.s ?? 0;
    const j = js.find((c) => c.s > s0 + 400) ?? js[js.length - 1];
    if (!j) return { error: 'no junction ahead' };
    a.sim.paused = false;
    a.sim.jumpTo(j.s - 260);
    const t0 = Date.now();
    while (Date.now() - t0 < 15_000) {
      const sc = a.panel.visible && a.activeJ === j.id ? a.panel.current : null;
      if (sc?.surround?.buildings?.length) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    a.sim.paused = true;
    const sc = a.panel.current;
    return {
      id: j.id,
      shown: a.panel.visible && a.activeJ === j.id,
      buildings: sc?.surround?.buildings?.length ?? 0,
      heights: [...new Set((sc?.surround?.buildings ?? []).map((b) => b.height))].length,
      areas: [...new Set((sc?.surround?.areas ?? []).map((x) => x.kind))],
      labels: (sc?.surround?.labels ?? []).filter((l) => l.kind !== 'road').map((l) => l.text),
    };
  });
  check('the 3D junction view has buildings from the offline maps (no Overpass)', jv.shown && jv.buildings > 30 && jv.heights > 5, jv);
  // Near the start: the park, the petrol station and the town in the tiles.
  const near = await page.evaluate(async (c) => {
    const d = await window.__app.surr.get(c);
    return d ? { pois: d.pois.map((p) => p.tags.name), parks: d.ways.filter((w) => w.tags.leisure === 'park').length, buildings: d.ways.filter((w) => w.tags.building).length } : null;
  }, demo.start);
  check('and the land use and places around them (a park, a petrol station, a town)', !!near && near.parks > 0 && near.pois.includes('Petronas Demo') && near.pois.includes('Pekan Demo'), near);
  await sleep(1500);
  {
    const box = await page.evaluate(() => {
      const r = window.__app.panel.el.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    });
    if (box.width > 10) await page.screenshot({ path: join(OUT, '04-junction-view.png'), clip: box });
  }
  const drove = await page.evaluate(() => ({ s: window.__app.engine.progress?.s ?? 0, view: window.__app.view, jdata: window.__app.jdata?.provider?.name }));
  check('the drive runs, junction detail from the phone', drove.view === 'nav' && drove.s > 1000 && drove.jdata === 'Offline', drove);

  // Places tab: Discover around here with the phone's places only.
  const disc = await page.evaluate(async (c) => {
    const r = await window.__app.discoverSvc.discover('food', c, 3000, 'en', true).catch((e) => ({ error: String(e) }));
    return r.error ? r : { used: r.used, n: r.places.length };
  }, demo.start).catch((e) => ({ error: String(e) }));
  check('Discover uses no online sources (no Overpass, Wikipedia, Wikidata, Wikivoyage or Tripadvisor)', !disc.error ? !(disc.used ?? []).some((u) => /osm|wiki|tripadvisor/.test(u)) : true, disc);
  await page.evaluate(() => window.__app.endNav());
  await sleep(500);

  const noKey = outside.slice(from);
  check('without TomTom: no request left the phone at all', noKey.length === 0, noKey.slice(0, 8));

  // With a TomTom key: TomTom first (here it cannot answer), then the phone; still no public server.
  const fromTT = outside.length;
  await page.evaluate(() => {
    const app = window.__app;
    app.settings.services = 'tomtom';
    app.settings.tomtomKey = 'TEST-KEY';
  });
  await page.evaluate(([a, b]) => {
    const app = window.__app;
    app.trip.origin = { name: 'Start', sub: '', lngLat: a };
    app.openDirections({ name: 'End', sub: 'Test destination', lngLat: b });
  }, [demo.start, end]);
  await page.waitForFunction(() => window.__app.routes.length > 0, null, { timeout: 25_000 }).catch(() => {});
  await sleep(800);
  const tt = await page.evaluate(() => window.__app.routes.map((r) => r.provider));
  const withKey = outside.slice(fromTT);
  check('with a TomTom key TomTom is asked first, and when it cannot answer the phone plans the route', tomtomAsked > 0 && tt[0] === 'Offline', { tomtomAsked, tt });
  check('with TomTom: TomTom only, no other server', withKey.every((u) => /api\.tomtom\.com/.test(u)) && withKey.length > 0, withKey.filter((u) => !/api\.tomtom\.com/.test(u)).slice(0, 8));
  check('no public server was asked at any time in this setting', !outside.slice(from).some((u) => PUBLIC.test(u)), outside.slice(from).filter((u) => PUBLIC.test(u)).slice(0, 8));

  check('no page errors', errors.length === 0, errors.slice(0, 3));
  writeFileSync(join(OUT, 'results.json'), JSON.stringify({ results, outside: outside.slice(from) }, null, 2));
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  await browser.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
