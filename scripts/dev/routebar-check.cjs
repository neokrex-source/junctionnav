/**
 * Browser check of the route bar along the bottom of the guidance banner, on the demo drive
 * (nothing is fetched): the whole route from start to destination with the car's arrow where it
 * is, the junctions the junction view shows as thin bars, the destination flag, greyed behind the
 * car, traffic in the map's traffic colours and the road conditions and news above it (the demo
 * has none, so they are handed to the bar here; tests/routeBar.test.ts and traffic-check.cjs
 * cover where they come from), and the bar in every look by day and night, inside the banner.
 * Screenshots of the banner in each.
 *
 *   VITE_AUTH_REQUIRED=false npx vite build --outDir dist-alert
 *   npx vite preview --outDir dist-alert --port 4184 &
 *   node scripts/dev/routebar-check.cjs http://localhost:4184/ <shots dir>
 */
const { chromium } = require('playwright');
const { mkdirSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

const BASE = process.argv[2] ?? 'http://localhost:4184/';
const OUT = process.argv[3] ?? 'routebar-shots';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${!ok && detail !== undefined ? `  ${JSON.stringify(detail)}` : ''}`);
};

/** The bright route colour of each look (THEMES[id].night.route) and its junction orange by day. */
const BRIGHT = { lime: '#a3e635', emerald: '#34d399', blue: '#60a5fa', fuchsia: '#f472d0', junction: '#b77bff', casual: '#4fe3d2' };

async function open(browser, settings) {
  const ctx = await browser.newContext({ viewport: { width: 412, height: 860 }, deviceScaleFactor: 2 });
  await ctx.route('**/*', (r) => (r.request().url().startsWith(BASE) ? r.continue() : r.fulfill({ status: 204, body: '' })));
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript((s) => {
    window.speechSynthesis.speak = () => {};
    localStorage.setItem('junctionnav.settings.v1', JSON.stringify(s));
  }, { services: 'open', trafficNews: false, look: 3, appearance: 'day', pretripCheck: false, voice: false, ...settings });
  await page.goto(BASE + '?demo');
  const guest = page.getByText('Continue without an account');
  if (await guest.waitFor({ state: 'visible', timeout: 6000 }).then(() => true, () => false)) await guest.click();
  await page.waitForFunction(() => window.__app?.sim && window.__app.engine.progress && !document.querySelector('.banner .b-route').hidden, null, { timeout: 30_000 });
  await page.evaluate(() => {
    window.__app.sim.paused = true;
  });
  return { ctx, page, errors };
}

const jump = (page, s) =>
  page.evaluate((s) => {
    const a = window.__app;
    a.sim.jumpTo(s);
  }, s);

const read = (page) =>
  page.evaluate(() => {
    const a = window.__app;
    const bar = a.banner.bar;
    const el = document.querySelector('.banner .b-route');
    const banner = document.querySelector('.banner').getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const rail = el.querySelector('.rb-rail').getBoundingClientRect();
    const car = el.querySelector('.rb-car').getBoundingClientRect();
    const marks = [...el.querySelectorAll('.rb-mark, .rb-ev')].map((m) => m.getBoundingClientRect());
    const jbars = [...el.querySelectorAll('.rb-j')].map((m) => m.getBoundingClientRect()).map((b) => [b.width, b.height]);
    const evs = [...el.querySelectorAll('.rb-ev')].map((m) => {
      const b = m.getBoundingClientRect();
      return { cls: m.className, x: (b.left + b.right) / 2, bottom: b.bottom, img: m.querySelector('img')?.getAttribute('src')?.slice(0, 22) ?? null, svg: !!m.querySelector('svg'), n: m.dataset.n ?? null };
    });
    const below = [...document.querySelector('.banner').children].filter((c) => c !== el && !c.hidden && c.getBoundingClientRect().height > 0).map((c) => c.getBoundingClientRect().bottom);
    return {
      ...bar.state,
      hidden: el.hidden,
      s: a.engine.progress.s,
      L: a.engine.route.line.length,
      junctions: a.engine.junctions.map((j) => j.s),
      route: getComputedStyle(el).getPropertyValue('--rb-route').trim(),
      railColor: getComputedStyle(el.querySelector('.rb-rail')).backgroundColor,
      jbars,
      evs,
      box: { banner: [banner.top, banner.bottom, banner.left, banner.right], bar: [r.top, r.bottom], rail: [rail.left, rail.right, rail.top, rail.bottom], car: [car.left, car.right, car.top, car.bottom], marks: marks.map((m) => [m.left, m.right, m.top, m.bottom]), contentBottom: Math.max(...below) },
    };
  });

(async () => {
  const browser = await chromium.launch();
  const { ctx, page, errors } = await open(browser, {});

  const s0 = await read(page);
  const fracOf = (st) => st.s / st.L;
  const pct = (v) => parseFloat(v) / 100;
  check('the route bar shows under the banner while driving', !s0.hidden && s0.box.bar[1] <= s0.box.banner[1] + 0.5 && s0.box.bar[0] >= s0.box.contentBottom - 0.5, s0.box);
  check('it runs across the banner, inside its edges, start to destination', s0.box.rail[0] >= s0.box.banner[2] + 8 && s0.box.rail[1] <= s0.box.banner[3] - 8 && s0.box.rail[1] - s0.box.rail[0] > 340, s0.box);
  check('every icon on it stays inside the banner', [...s0.box.marks, s0.box.car].every(([l, r, t, b]) => l >= s0.box.banner[2] && r <= s0.box.banner[3] && t >= s0.box.banner[0] && b <= s0.box.banner[1] + 0.5), s0.box);
  check('with no traffic the bar is the route colour (Lime: its bright shade)', s0.background === 'var(--rb-route)' && s0.route === BRIGHT.lime && s0.railColor === 'rgb(163, 230, 53)', { bg: s0.background, route: s0.route, rail: s0.railColor });
  const js = s0.marks.filter((m) => m.kind === 'junction');
  const covered = js.reduce((n, m) => n + m.n, 0);
  const inRange = s0.junctions.filter((s) => s >= 0 && s <= s0.L);
  check('the junctions the junction view shows are icons on it (close ones share one)', js.length >= 2 && covered <= inRange.length && covered >= inRange.length - 2, { marks: js.length, covered, junctions: inRange.length });
  check('each junction icon sits at its place along the route', js.every((m) => Math.abs(pct(m.left) - m.s / s0.L) < 0.0002), js.map((m) => [m.left, m.s]));
  const railH = s0.box.rail[3] - s0.box.rail[2];
  check('each junction is a thin bar across the line, not an icon', s0.jbars.length === js.length && s0.jbars.every(([w, hgt]) => w <= 4 && hgt > railH), { bars: s0.jbars, railH });
  const last = s0.marks[s0.marks.length - 1];
  check('the destination flag at the right end', last.kind === 'end' && parseFloat(last.left) === 100, last);
  check("the car's arrow is where the car is", Math.abs(pct(s0.car) - fracOf(s0)) < 0.001 && s0.passed === s0.car, { car: s0.car, frac: fracOf(s0) });
  await page.locator('.banner').screenshot({ path: join(OUT, 'banner-start.png') });

  // Past the first junction: it greys, the bar behind the car greys, the arrow moves on.
  const j1 = js[0];
  await jump(page, j1.s + 300);
  await sleep(600);
  const s1 = await read(page);
  const m1 = s1.marks.find((m) => m.s === j1.s);
  const next = s1.marks.find((m) => m.kind === 'junction' && m.s > s1.s + 50);
  check('a junction passed is greyed, the ones ahead are not', m1.passed && next && !next.passed, { m1, next });
  check('the arrow moved on with the car, the grey behind it', pct(s1.car) > pct(s0.car) && Math.abs(pct(s1.car) - fracOf(s1)) < 0.001 && s1.passed === s1.car, { before: s0.car, after: s1.car });

  // Traffic, as the app hands it over: the map's colours in place, the worst where two overlap.
  const L = s1.L;
  await page.evaluate((L) => {
    window.__app.banner.bar.setTraffic([
      { s0: L * 0.4, s1: L * 0.48, color: '#eab308', rank: 1 },
      { s0: L * 0.44, s1: L * 0.46, color: '#991b1b', rank: 3 },
      { s0: L * 0.7, s1: L * 0.74, color: '#ef4444', rank: 2 },
      { s0: L * 0.9, s1: L * 0.9 + 20, color: '#7f1d1d', rank: 4 },
    ]);
  }, L);
  await sleep(200);
  const s2 = await read(page);
  check(
    'traffic in the map colours, in place: slow yellow, standing dark red inside it, red, a short closure still seen',
    /^linear-gradient\(90deg, var\(--rb-route\) 0% 40%, #eab308 40% 44%, #991b1b 44% 46%, #eab308 46% 48%, var\(--rb-route\) 48% 70%, #ef4444 70% 74%, var\(--rb-route\) 74% 89\.\d+%, #7f1d1d 89\.\d+% 90\.\d+%, var\(--rb-route\) 90\.\d+% 100%\)$/.test(s2.background),
    s2.background,
  );
  // Road conditions and news above the line, as the app hands them over.
  await page.evaluate((L) => {
    window.__app.banner.bar.setEvents([
      { s: L * 0.45, kind: 'accident' },
      { s: L * 0.6, kind: 'roadworks' },
      { s: L * 0.8, kind: 'news' },
      { s: L * 0.9, kind: 'closure' },
      { s: L * 0.901, kind: 'accident' },
      { s: L * 0.902, kind: 'news' },
      { s: L * 0.2, kind: 'flooding' },
    ]);
  }, L);
  await sleep(200);
  const s3 = await read(page);
  const byKind = Object.fromEntries(s3.events.map((e) => [e.kind, e]));
  const railLeft = s3.box.rail[0];
  const railW = s3.box.rail[1] - s3.box.rail[0];
  check(
    'road conditions above the line in the map\'s own badges, the news as a newspaper',
    ['accident', 'roadworks', 'closure', 'flooding'].every((k) => s3.evs.some((e) => e.cls.includes(`rb-ev-${k}`) && e.img === 'data:image/png;base64,')) && s3.evs.some((e) => e.cls.includes('rb-ev-news') && e.svg),
    s3.evs,
  );
  check('each stands over its place, just above the line', s3.evs.every((e) => e.bottom <= s3.box.rail[2] + 1) && Math.abs(s3.evs.find((e) => e.cls.includes('rb-ev-accident')).x - (railLeft + railW * 0.45)) < 1.5, { evs: s3.evs, rail: s3.box.rail });
  check('two road conditions too close to tell apart share one icon: the closure, before the accident', byKind.closure?.n === 2 && byKind.closure.kinds.join() === 'closure,accident', s3.events);
  const news = s3.events.filter((e) => e.kind === 'news').map((e) => pct(e.left));
  const newsX = s3.evs.filter((e) => e.cls.includes('rb-ev-news')).map((e) => e.x).sort((a, b) => a - b);
  const closureX = s3.evs.find((e) => e.cls.includes('rb-ev-closure')).x;
  check('news (no exact place, only its road) moves just clear of the closure rather than hide under it', news.length === 2 && Math.abs(Math.abs(newsX[1] - closureX) - 16) < 1.5, { news, newsX, closureX });
  check('one already passed is greyed', byKind.flooding?.passed && !byKind.accident.passed, s3.events);

  // Look at the bar with traffic on it, beside the car well before the jams.
  await jump(page, L * 0.3);
  await sleep(600);
  await page.locator('.banner').screenshot({ path: join(OUT, 'banner-traffic.png') });

  // A reroute: a new route on the bar, its own traffic again (none in the demo), the car on it.
  const re = await page.evaluate(() => {
    const a = window.__app;
    const r = a.engine.route;
    const s = a.engine.progress.s;
    a.engine.replaceRoute({ ...r }, a.engine.junctions.slice(0, 2), s);
    // The paused car sends a fix, as a moving one would.
    a.sim.jumpTo(s + 10);
    return new Promise((res) => setTimeout(() => res({ bg: a.banner.bar.state.background, js: a.banner.bar.state.marks.filter((m) => m.kind === 'junction').length }), 1500));
  });
  check('after a reroute the bar shows the new route and its traffic only', re.bg === 'var(--rb-route)' && re.js <= 2, re);
  check('no page errors', !errors.length, errors.slice(0, 5));
  await ctx.close();

  // Every look by day and by night: the bar in the look's bright route colour, a light edge, inside the banner.
  for (const theme of Object.keys(BRIGHT))
    for (const appearance of ['day', 'night']) {
      const o = await open(browser, { theme, appearance });
      await o.page.evaluate((L) => {
        window.__app.banner.bar.setTraffic([
          { s0: L * 0.55, s1: L * 0.62, color: '#eab308', rank: 1 },
          { s0: L * 0.62, s1: L * 0.66, color: '#ef4444', rank: 2 },
        ]);
        window.__app.banner.bar.setEvents([
          { s: L * 0.61, kind: 'accident' },
          { s: L * 0.78, kind: 'roadworks' },
          { s: L * 0.5, kind: 'news' },
        ]);
      }, L);
      await jump(o.page, L * 0.35);
      await sleep(700);
      const st = await read(o.page);
      check(`${theme} ${appearance}: the bar in the look's route colour, inside the banner`, st.route === BRIGHT[theme] && st.box.bar[1] <= st.box.banner[1] + 0.5 && !st.hidden, { route: st.route, box: st.box.bar, banner: st.box.banner });
      await o.page.locator('.banner').screenshot({ path: join(OUT, `banner-${theme}-${appearance}.png`) });
      if (o.errors.length) check(`${theme} ${appearance}: no page errors`, false, o.errors.slice(0, 3));
      await o.ctx.close();
    }

  await browser.close();
  writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 2));
  console.log(`${results.filter((r) => r.ok).length}/${results.length} passed`);
  process.exit(results.every((r) => r.ok) ? 0 : 1);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
