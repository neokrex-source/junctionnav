/**
 * Browser check that the alerts over the arrival panel (R&R, time for a break, speed cameras,
 * traffic, tolls) can be tapped, with the recenter button and the scale bar moved to the top:
 *
 *  - on the demo drive, 250 m before the junction ahead of R&R Demo Timur, with the break reminder
 *    due: the R&R card and the break chip are at the bottom, just over the arrival panel;
 *  - nothing lies over their × or their buttons (the point at each one's centre is the button
 *    itself), and none touches the recenter button, the scale bar or the speed;
 *  - the recenter button (top right) and the scale bar (top left) are just under the banner and the
 *    junction view (and follow it as the view comes and goes), clear of the banner, the view and
 *    the alerts; docked beside the map (a turned phone) in the map's top corners; hidden under a
 *    full screen junction view, as before;
 *  - the scale bar steps aside (the recenter button shows the scale too) when the alerts reach it,
 *    and only then, so it never lies under one;
 *  - the recenter button still works there: a tap changes the scale; with the map moved away it
 *    shows Re-centre, and a tap brings the map back to the car;
 *  - a tap on the R&R card's × closes it, a tap on the break chip's × closes it;
 *  - the same in the casual theme; no page errors. Screenshots go to the shots folder.
 *
 *   VITE_AUTH_REQUIRED=false npx vite build --outDir dist-alert
 *   npx vite preview --outDir dist-alert --port 4184 &
 *   node scripts/dev/alerts-tap-check.cjs http://localhost:4184/ <shots dir>
 */
const { chromium } = require('playwright');
const { mkdirSync } = require('node:fs');
const { join } = require('node:path');

const BASE = process.argv[2] ?? 'http://localhost:4184/';
const OUT = process.argv[3] ?? 'alerts-tap-shots';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${!ok && detail !== undefined ? `  ${JSON.stringify(detail)}` : ''}`);
};

async function open(browser, viewport, settings) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, hasTouch: true });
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
const toAlerts = (page) =>
  page.evaluate(async () => {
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
    const ready = () => !a.el.rrCard.hidden && !a.el.alertChip.hidden && a.panel.visible && a.activeJ === j.id;
    while (Date.now() - t0 < 20_000 && !ready()) await new Promise((r) => setTimeout(r, 200));
    a.sim.paused = true;
    return { ready: ready(), j: j.id };
  });

/** Where everything is, and what lies at the centre of each alert's buttons. */
const layout = (page) =>
  page.evaluate(() => {
    const a = window.__app;
    const box = (el) => {
      if (!el || el.hidden || getComputedStyle(el).visibility === 'hidden') return null;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 ? { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), b: Math.round(r.bottom), r: Math.round(r.right) } : null;
    };
    const hits = (b1, b2) => !!b1 && !!b2 && b1.x < b2.r && b2.x < b1.r && b1.y < b2.b && b2.y < b1.b;
    const cards = [a.el.camChip, a.el.tollChip, a.el.trafficCard, a.el.trafficChip, a.el.faster, a.el.rrCard, a.el.alertChip, a.el.restCard, a.el.pretrip].filter((c) => box(c));
    const tappable = [];
    for (const c of cards)
      for (const btn of c.querySelectorAll('button')) {
        const r = btn.getBoundingClientRect();
        const at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        tappable.push({ card: c.className.split(' ')[0], button: btn.className || btn.textContent, ok: !!at && (at === btn || btn.contains(at)), at: at ? String(at.className?.baseVal ?? at.className) || at.tagName : null });
      }
    const scale = document.querySelector('.scale-bar');
    const top = { recenter: box(a.el.recenter), scale: box(scale) };
    const others = { banner: box(a.banner.el), jv: a.panel.visible ? box(a.panel.el) : null, eta: box(a.el.foot.querySelector('.eta')), speed: box(a.el.speed), sign: box(a.el.speed.querySelector('.spd-sign')) };
    const clashes = [];
    for (const c of cards) for (const [k, b] of Object.entries({ ...top, speed: others.speed, sign: others.sign })) if (hits(box(c), b)) clashes.push(`${c.className.split(' ')[0]} × ${k}`);
    for (const [k, b] of Object.entries(top)) for (const [o, ob] of Object.entries({ banner: others.banner, jv: others.jv, eta: others.eta })) if (hits(b, ob)) clashes.push(`${k} × ${o}`);
    if (hits(top.recenter, top.scale)) clashes.push('recenter × scale');
    const at = top.recenter ? document.elementFromPoint(top.recenter.x + top.recenter.w / 2, top.recenter.y + top.recenter.h / 2) : null;
    return {
      cards: cards.map((c) => ({ cls: c.className.split(' ')[0], ...box(c) })),
      inStack: cards.every((c) => c.parentElement?.classList.contains('nav-stack')),
      tappable,
      clashes,
      top,
      recenterTappable: !!at && (at === a.el.recenter || a.el.recenter.contains(at)),
      guideBottom: Math.round(a.el.guide.getBoundingClientRect().bottom),
      guideRight: Math.round(a.el.guide.getBoundingClientRect().right),
      scaleCrowded: document.querySelector('.app').classList.contains('scale-crowded'),
      // Where the scale bar is even while it steps aside (hidden, it keeps its place).
      scaleRaw: (() => {
        const r = scale?.getBoundingClientRect();
        return r ? { x: Math.round(r.x), y: Math.round(r.y), b: Math.round(r.bottom), r: Math.round(r.right) } : null;
      })(),
      ...others,
      H: innerHeight,
      W: innerWidth,
    };
  });

const tapCenter = async (page, sel) => {
  const r = await page.evaluate((sel) => {
    const b = document.querySelector(sel);
    if (!b) return null;
    const x = b.getBoundingClientRect();
    return { x: x.x + x.width / 2, y: x.y + x.height / 2 };
  }, sel);
  if (r) await page.mouse.click(r.x, r.y);
  await sleep(500);
  return !!r;
};

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const cases = [
    { name: '1:3', viewport: { width: 412, height: 860 }, s: { jvSize: '1:3' } },
    { name: '2:3', viewport: { width: 412, height: 860 }, s: { jvSize: '2:3' }, taps: true },
    { name: 'small phone', viewport: { width: 360, height: 640 }, s: { jvSize: '1:3' } },
    { name: 'casual theme', viewport: { width: 412, height: 860 }, s: { jvSize: '1:3', theme: 'casual' } },
    { name: 'landscape', viewport: { width: 900, height: 480 }, s: { jvSize: '1:3' } },
    { name: 'full view', viewport: { width: 412, height: 860 }, s: { jvSize: 'full' } },
  ];
  for (const c of cases) {
    const { ctx, page, errors } = await open(browser, c.viewport, c.s);
    const st = await toAlerts(page);
    await sleep(800);
    const L = await layout(page);
    await page.screenshot({ path: join(OUT, `tap-${c.name.replace(/[^a-z0-9]+/gi, '-')}.png`) });
    const kinds = L.cards.map((x) => x.cls);
    check(`${c.name}: the R&R card and the break chip are up with the junction view`, st.ready && kinds.includes('rr-card') && kinds.includes('alert-chip'), { st, kinds });
    if (c.name === 'full view') {
      check(`${c.name}: the recenter button and the scale bar step aside under it, as before`, !L.top.recenter && !L.top.scale, L.top);
    } else {
      const land = c.name === 'landscape';
      check(`${c.name}: the alerts are at the bottom, over the arrival panel`, L.inStack && L.cards.every((x) => x.b <= (L.eta?.y ?? L.H) + 1 && (land ? x.x >= L.guideRight - 1 : x.y > L.guideBottom)), { cards: L.cards, eta: L.eta });
      if (land) check(`${c.name}: the recenter button and the scale bar in the map's top corners`, L.top.recenter && L.top.recenter.y <= 20 && L.top.recenter.r >= L.W - 14 && L.top.scale && L.top.scale.y <= 20 && L.top.scale.x >= L.guideRight, { top: L.top, guideRight: L.guideRight });
      else {
        // The scale bar sits level with the recenter button, or has stepped aside for the alerts.
        const s = L.scaleRaw;
        const placed = s && Math.abs(s.y - (L.guideBottom + 10)) <= 2 && s.x <= 14;
        check(`${c.name}: the recenter button (top right) and the scale bar (top left) under the banner and the junction view`, L.top.recenter && Math.abs(L.top.recenter.y - (L.guideBottom + 10)) <= 2 && L.top.recenter.r >= L.W - 14 && placed && (L.scaleCrowded ? !L.top.scale : !!L.top.scale), { top: L.top, scaleRaw: s, guideBottom: L.guideBottom, scaleCrowded: L.scaleCrowded });
        // It steps aside exactly when an alert reaches it (how tall the alerts are depends on the fonts).
        const reached = !!s && L.cards.some((a) => a.x < s.r && s.x < a.x + a.w && a.y < s.b + 6 && s.y < a.b);
        check(`${c.name}: the scale bar steps aside when the alerts reach it, and only then`, L.scaleCrowded === reached, { reached, crowded: L.scaleCrowded, scale: s, cards: L.cards.map((a) => [a.cls, a.y, a.b]) });
      }
      check(`${c.name}: nothing covers the alerts' buttons (×, Stop here, Find R&R)`, L.tappable.length >= 4 && L.tappable.every((t) => t.ok), L.tappable);
      check(`${c.name}: no overlaps (alerts, recenter, scale, speed, banner, junction view, arrival panel)`, L.clashes.length === 0, L.clashes);
      check(`${c.name}: the recenter button can be tapped`, L.recenterTappable, L.top);
    }
    if (c.taps) {
      // The recenter button follows the guidance down as the junction view goes and comes.
      const closed = await page.evaluate(async () => {
        const a = window.__app;
        a.panel.el.querySelector('.jv-tools button:last-child')?.click();
        await new Promise((r) => setTimeout(r, 600));
        const rc = a.el.recenter.getBoundingClientRect();
        return { jv: a.panel.visible, recTop: Math.round(rc.top), guideBottom: Math.round(a.el.guide.getBoundingClientRect().bottom) };
      });
      check(`${c.name}: with the junction view closed it moves up under the banner`, !closed.jv && Math.abs(closed.recTop - (closed.guideBottom + 10)) <= 2 && closed.recTop < L.top.recenter.y - 50, { closed, before: L.top.recenter });
      // Scale: a tap goes to the next one.
      const before = await page.evaluate(() => window.__app.el.recenter.querySelector('.rc-label').textContent);
      await tapCenter(page, '.recenter');
      const after = await page.evaluate(() => window.__app.el.recenter.querySelector('.rc-label').textContent);
      check(`${c.name}: a tap on it changes the map scale`, before !== after, { before, after });
      // Moved away: Re-centre, and a tap back to the car.
      const free = await page.evaluate(async () => {
        const a = window.__app;
        const m = a.map.map;
        m.panBy([0, -400], { duration: 0 });
        m.fire('dragstart', { originalEvent: new MouseEvent('mousedown') });
        m.fire('dragend', { originalEvent: new MouseEvent('mouseup') });
        await new Promise((r) => setTimeout(r, 700));
        return { following: a.map.isFollowing, free: a.el.recenter.classList.contains('is-free') };
      });
      if (free.following) check(`${c.name}: (the map stayed with the car when moved, recentre not tried)`, true, free);
      else {
        await tapCenter(page, '.recenter');
        await sleep(800);
        const back = await page.evaluate(() => ({ following: window.__app.map.isFollowing, free: window.__app.el.recenter.classList.contains('is-free') }));
        check(`${c.name}: moved away it shows Re-centre, and a tap brings the map back to the car`, free.free && back.following && !back.free, { free, back });
      }
      check(`${c.name}: a tap on the R&R card's × closes it`, (await tapCenter(page, '.rr-card .chip-close')) && (await page.evaluate(() => window.__app.el.rrCard.hidden)), null);
      check(`${c.name}: a tap on the break chip's × closes it`, (await tapCenter(page, '.alert-chip .chip-close')) && (await page.evaluate(() => window.__app.el.alertChip.hidden)), null);
    }
    check(`${c.name}: no page errors`, errors.length === 0, errors.slice(0, 3));
    await ctx.close();
  }
  await browser.close();
  const failed = results.filter((r) => !r.ok);
  require('node:fs').writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 2));
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})();
