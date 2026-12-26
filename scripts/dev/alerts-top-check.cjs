/**
 * Browser check that the alerts on the map (R&R, time for a break, speed cameras, traffic, tolls)
 * sit at the top, under the banner and the junction view, where their buttons can be tapped:
 *
 *  - on the demo drive, 250 m before the junction ahead of R&R Demo Timur, with the break reminder
 *    due: the R&R card and the break chip are right under the junction view at every size (a full
 *    screen view, or a 2:3 one on a small phone, gives up the height they need), under the banner
 *    with the view closed, and in the guidance column when the phone is turned (docked beside the map);
 *  - nothing lies over their × or their buttons (the point at each one's centre is the button
 *    itself), and none of them touches the recenter button, the arrival panel or the simulator bar;
 *  - the map is framed the same with or without them (they hang outside the guide's box);
 *  - a tap on the R&R card's × closes it, a tap on the break chip's × closes it;
 *  - no page errors. Screenshots of each go to the shots folder.
 *
 *   VITE_AUTH_REQUIRED=false npx vite build --outDir dist-alert
 *   npx vite preview --outDir dist-alert --port 4184 &
 *   node scripts/dev/alerts-top-check.cjs http://localhost:4184/ <shots dir>
 */
const { chromium } = require('playwright');
const { mkdirSync } = require('node:fs');
const { join } = require('node:path');

const BASE = process.argv[2] ?? 'http://localhost:4184/';
const OUT = process.argv[3] ?? 'alerts-top-shots';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${!ok && detail !== undefined ? `  ${JSON.stringify(detail)}` : ''}`);
};

async function open(browser, viewport, settings) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  await ctx.route('**/*', (r) => (r.request().url().startsWith(BASE) ? r.continue() : r.fulfill({ status: 204, body: '' })));
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript((s) => {
    window.speechSynthesis.speak = (u) => setTimeout(() => u.onend?.(), 30);
    window.speechSynthesis.cancel = () => {};
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('junctionnav.settings.v1', JSON.stringify(s));
  }, { services: 'open', trafficNews: false, look: 3, appearance: 'day', pretripCheck: false, focusLimit: 120, focusRoads: 'all', ...settings });
  await page.goto(BASE + '?demo');
  const guest = page.getByText('Continue without an account');
  if (await guest.waitFor({ state: 'visible', timeout: 6000 }).then(() => true, () => false)) await guest.click();
  await page.waitForFunction(() => window.__app?.sim && window.__app.engine.route && window.__app.engine.progress, null, { timeout: 30_000 });
  await page.waitForFunction(() => window.__app.restGuide.areas.length > 0, null, { timeout: 20_000 }).catch(() => {});
  return { ctx, page, errors };
}

/** To 250 m before the junction ahead of the R&R, the break due; waits for the view, the R&R card and the break chip. */
async function toAlerts(page, withView = true) {
  return page.evaluate(async (withView) => {
    const a = window.__app;
    const rr = a.restGuide.areas[0];
    const js = a.engine.junctions;
    const j = [...js].reverse().find((c) => c.s < rr.s - 300) ?? js[0];
    const w = a.alertWatch;
    const orig = w.update.bind(w);
    w.update = (x) => orig({ ...x, quiet: true });
    w.driven = 121 * 60_000;
    a.sim.paused = false;
    a.sim.jumpTo(j.s - 250);
    const t0 = Date.now();
    const ready = () => !a.el.rrCard.hidden && !a.el.alertChip.hidden && (!withView || (a.panel.visible && a.activeJ === j.id));
    while (Date.now() - t0 < 20_000 && !ready()) await new Promise((r) => setTimeout(r, 200));
    a.sim.paused = true;
    if (!withView && a.panel.visible) document.querySelector('.jv-close, .jv-btn[aria-label*="Close"], .jv-x')?.click();
    return { ready: ready(), rrAhead: Math.round(rr.s - (j.s - 250)), j: j.id };
  }, withView);
}

/** Where the alerts and their buttons are, and what lies at each button's centre. */
const layout = (page) =>
  page.evaluate(() => {
    const a = window.__app;
    const box = (el) => {
      if (!el || el.hidden) return null;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 ? { x: r.x, y: r.y, w: r.width, h: r.height, b: r.bottom, r: r.right } : null;
    };
    const hits = (b1, b2) => !!b1 && !!b2 && b1.x < b2.r && b2.x < b1.r && b1.y < b2.b && b2.y < b1.b;
    const alerts = [...a.el.alerts.children].filter((c) => !c.hidden && c.getBoundingClientRect().height > 0);
    const tappable = [];
    for (const c of alerts)
      for (const btn of c.querySelectorAll('button')) {
        const r = btn.getBoundingClientRect();
        const at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        tappable.push({ card: c.className.split(' ')[0], button: btn.className || btn.textContent, ok: !!at && (at === btn || btn.contains(at)), at: at ? at.className || at.tagName : null });
      }
    const others = { recenter: box(a.el.recenter), eta: box(a.el.foot.querySelector('.eta')), sim: box(a.el.sim), speed: box(a.el.speed) };
    const clashes = [];
    for (const c of alerts) for (const [k, b] of Object.entries(others)) if (hits(box(c), b)) clashes.push(`${c.className.split(' ')[0]} × ${k}`);
    const banner = box(a.banner.el);
    const jv = a.panel.visible ? box(a.panel.el) : null;
    return {
      cards: alerts.map((c) => ({ cls: c.className.split(' ')[0], ...box(c) })),
      tappable,
      clashes,
      bannerBottom: banner?.b ?? 0,
      jvBottom: jv?.b ?? null,
      etaTop: others.eta?.y ?? null,
      guide: box(a.el.guide),
      H: innerHeight,
      W: innerWidth,
    };
  });

/** The guide's box (what frames the map) with the alerts hidden and shown. */
const framing = (page) =>
  page.evaluate(() => {
    const a = window.__app;
    const g = () => JSON.stringify(a.el.guide.getBoundingClientRect());
    const shown = g();
    a.el.alerts.style.display = 'none';
    const hidden = g();
    a.el.alerts.style.display = '';
    return { same: shown === hidden, shown, hidden };
  });

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const cases = [
    { name: '1:3', viewport: { width: 412, height: 860 }, jvSize: '1:3' },
    { name: '2:3', viewport: { width: 412, height: 860 }, jvSize: '2:3' },
    { name: 'full', viewport: { width: 412, height: 860 }, jvSize: 'full' },
    { name: 'small phone 2:3', viewport: { width: 360, height: 640 }, jvSize: '2:3' },
    { name: 'landscape', viewport: { width: 900, height: 480 }, jvSize: '1:3' },
  ];
  for (const c of cases) {
    const { ctx, page, errors } = await open(browser, c.viewport, { jvSize: c.jvSize });
    const st = await toAlerts(page);
    await sleep(700);
    const L = await layout(page);
    const file = `alerts-${c.name.replace(/[^a-z0-9]+/gi, '-')}.png`;
    await page.screenshot({ path: join(OUT, file) });
    const kinds = L.cards.map((x) => x.cls);
    check(`${c.name}: the R&R card and the break chip are up with the junction view`, st.ready && kinds.includes('rr-card') && kinds.includes('alert-chip'), { st, kinds });
    if (c.name === 'landscape') {
      check(`${c.name}: in the guidance column, under the junction view`, L.cards.every((x) => x.r <= L.guide.r + 1 && x.y >= (L.jvBottom ?? L.bannerBottom) - 1), { cards: L.cards, guide: L.guide, jvBottom: L.jvBottom });
    } else if (c.jvSize === 'full') {
      check(`${c.name}: right under the full screen junction view (it gives up their height), above the arrival panel`, L.cards.every((x) => x.y >= (L.jvBottom ?? 0) - 1 && x.b <= (L.etaTop ?? L.H)) && Math.min(...L.cards.map((x) => x.y)) - (L.jvBottom ?? 0) < 40, { cards: L.cards, etaTop: L.etaTop, jvBottom: L.jvBottom });
    } else {
      check(`${c.name}: at the top, right under the junction view`, L.cards.every((x) => x.y >= (L.jvBottom ?? 0) - 1) && Math.min(...L.cards.map((x) => x.y)) - (L.jvBottom ?? 0) < 40, { cards: L.cards, jvBottom: L.jvBottom });
    }
    check(`${c.name}: nothing covers their buttons (×, Stop here, Find R&R)`, L.tappable.length >= 4 && L.tappable.every((t) => t.ok), L.tappable);
    check(`${c.name}: clear of the recenter button, the arrival panel, the speed and the simulator bar`, L.clashes.length === 0, L.clashes);
    if (c.name !== 'landscape' && c.jvSize !== 'full') {
      const f = await framing(page);
      check(`${c.name}: the map is framed the same with or without them`, f.same, f);
    }
    if (c.name === '2:3') {
      // Taps, as a finger would: the R&R card's × and then the break chip's ×.
      const tapX = async (sel) => {
        const r = await page.evaluate((sel) => {
          const b = document.querySelector(`${sel} .chip-close`);
          if (!b) return null;
          const x = b.getBoundingClientRect();
          return { x: x.x + x.width / 2, y: x.y + x.height / 2 };
        }, sel);
        if (r) await page.mouse.click(r.x, r.y);
        await sleep(400);
        return page.evaluate((sel) => document.querySelector(sel)?.hidden, sel);
      };
      check(`${c.name}: a tap on the R&R card's × closes it`, await tapX('.rr-card'), null);
      check(`${c.name}: a tap on the break chip's × closes it`, await tapX('.alert-chip'), null);
    }
    check(`${c.name}: no page errors`, errors.length === 0, errors.slice(0, 3));
    await ctx.close();
  }

  // With the junction view closed: right under the banner.
  {
    const { ctx, page, errors } = await open(browser, { width: 412, height: 860 }, { jvSize: '1:3' });
    await toAlerts(page, false);
    await page.evaluate(() => {
      // (Close it, as its × does, if it came up.)
      const a = window.__app;
      if (a.panel.visible) a.panel.el.querySelector('.jv-tools button:last-child')?.click();
    });
    await sleep(700);
    const L = await layout(page);
    await page.screenshot({ path: join(OUT, 'alerts-no-view.png') });
    if (L.jvBottom == null) check('no junction view: right under the banner', L.cards.length >= 2 && Math.min(...L.cards.map((x) => x.y)) - L.bannerBottom < 90 && Math.min(...L.cards.map((x) => x.y)) >= L.bannerBottom - 1, { cards: L.cards, bannerBottom: L.bannerBottom });
    else check('no junction view: (the view stayed up) under it', L.cards.every((x) => x.y >= L.jvBottom - 1), L);
    check('no junction view: nothing covers their buttons', L.tappable.every((t) => t.ok), L.tappable);
    check('no junction view: no page errors', errors.length === 0, errors.slice(0, 3));
    await ctx.close();
  }

  await browser.close();
  const failed = results.filter((r) => !r.ok);
  require('node:fs').writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 2));
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})();
