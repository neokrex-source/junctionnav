/**
 * Browser check of the R&R guide on the demo drive (R&R Demo Timur, on the left of E35):
 *
 *  - no card while the R&R is more than 2 km on; within 2 km the card comes up with its name, the
 *    distance, "on the left" and what it has (petrol, EV charging and food around it, toilets from
 *    its tags), and the voice says so once, ending "If you want to stop there, keep to the left
 *    lane.";
 *  - about 1 km before it, once: "R&R Demo Timur coming up. If you want to stop, move into the left
 *    lane now.";
 *  - the first call waits for a gap in the turn-by-turn prompts (the demo's merge onto E35 is close
 *    by), and comes after them;
 *  - Stop here makes it the next stop: "Stopping at R&R Demo Timur. Take its exit on the left.", the
 *    route turns off E35 into it, the junction view comes up at its exit, the car stops in it and
 *    carries on to the destination; the card does not come back for it;
 *  - its × puts the card away for good on that drive, and with the guide off in Settings there is none;
 *  - no page errors. Screenshots of each step go to the shots folder.
 *
 *   VITE_AUTH_REQUIRED=false npx vite build --outDir dist-alert
 *   npx vite preview --outDir dist-alert --port 4184 &
 *   node scripts/dev/rest-guide-check.cjs http://localhost:4184/ <shots dir>
 */
const { chromium } = require('playwright');
const { mkdirSync } = require('node:fs');
const { join } = require('node:path');

const BASE = process.argv[2] ?? 'http://localhost:4184/';
const OUT = process.argv[3] ?? 'rest-guide-shots';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${!ok && detail !== undefined ? `  ${JSON.stringify(detail)}` : ''}`);
};

/** Every say() with where the car was: metres before the R&R and to the next maneuver. */
const recordSay = (page) =>
  page.evaluate(() => {
    const a = window.__app;
    window.__says = [];
    const orig = a.say.bind(a);
    a.say = (text, ...rest) => {
      const p = a.engine.progress;
      window.__says.push({ text, before: window.__rr ? Math.round(window.__rr.s - p.s) : null, next: Math.round(p.distToNext) });
      return orig(text, ...rest);
    };
  });

async function open(browser, settings) {
  const ctx = await browser.newContext({ viewport: { width: 412, height: 860 }, deviceScaleFactor: 2 });
  await ctx.route('**/*', (r) => (r.request().url().startsWith(BASE) ? r.continue() : r.fulfill({ status: 204, body: '' })));
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript((s) => {
    window.__spoken = [];
    window.speechSynthesis.speak = (u) => {
      window.__spoken.push(u.text);
      setTimeout(() => u.onend?.(), 30);
    };
    window.speechSynthesis.cancel = () => {};
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('junctionnav.settings.v1', JSON.stringify(s));
  }, { services: 'open', trafficNews: false, look: 2, appearance: 'day', pretripCheck: false, jvSize: '2:3', ...settings });
  await page.goto(BASE + '?demo');
  const guest = page.getByText('Continue without an account');
  if (await guest.waitFor({ state: 'visible', timeout: 6000 }).then(() => true, () => false)) await guest.click();
  await page.waitForFunction(() => window.__app?.sim && window.__app.engine.route && window.__app.engine.progress, null, { timeout: 30_000 });
  return { ctx, page, errors };
}

/** Drives from `d` metres before the R&R for `ms` (at the simulator's speed), then holds still. */
async function driveFrom(page, d, ms) {
  await page.evaluate(([d]) => {
    const a = window.__app;
    a.sim.paused = false;
    a.sim.jumpTo(window.__rr.s - d);
  }, [d]);
  await sleep(ms);
  await page.evaluate(() => (window.__app.sim.paused = true));
  await sleep(500);
}

const card = (page) =>
  page.evaluate(() => {
    const c = document.querySelector('.rr-card');
    return {
      shown: !!c && !c.hidden,
      name: c?.querySelector('.rr-name')?.textContent ?? '',
      dist: c?.querySelector('.rr-dist')?.textContent ?? '',
      side: c?.querySelector('.rr-side')?.textContent ?? '',
      facilities: [...(c?.querySelectorAll('.rr-fac') ?? [])].map((f) => f.getAttribute('aria-label')),
      button: c?.querySelector('.rr-go')?.textContent ?? null,
    };
  });

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });

  /* ---------------------------------------------------------------- the first call waits for a gap */
  {
    const w = await open(browser, {});
    await w.page.waitForFunction(() => window.__app.restGuide.areas.length > 0, null, { timeout: 20_000 }).catch(() => {});
    await w.page.evaluate(() => (window.__rr = window.__app.restGuide.areas[0]));
    await recordSay(w.page);
    await w.page.evaluate(() => {
      const a = window.__app;
      a.sim.paused = false;
      a.sim.jumpTo(window.__rr.s - 2080);
    });
    const said = await w.page.waitForFunction(() => window.__says.some((x) => /R&R Demo Timur in/.test(x.text)), null, { timeout: 40_000, polling: 200 }).then(() => true, () => false);
    await w.page.evaluate(() => (window.__app.sim.paused = true));
    const says = await w.page.evaluate(() => window.__says.slice());
    const i = says.findIndex((x) => /R&R Demo Timur in/.test(x.text));
    const merge = says.findIndex((x) => /[Mm]erge/.test(x.text));
    check(
      'the first call waits for the merge onto E35 to be said, then comes in the gap after it',
      said && merge >= 0 && merge < i && says[i].before < says[merge].before && says[i].before > 1000,
      says,
    );
    check('no page errors (the gap)', w.errors.length === 0, w.errors.slice(0, 3));
    await w.ctx.close();
  }

  /* ---------------------------------------------------------------- the card, the voice, Stop here */
  const { ctx, page, errors } = await open(browser, {});
  await page.waitForFunction(() => window.__app.restGuide.areas.length > 0, null, { timeout: 20_000 }).catch(() => {});
  const rr = await page.evaluate(() => (window.__rr = window.__app.restGuide.areas[0]) && { ...window.__rr });
  check('the demo drive’s R&R is found beside E35, on the left, its way in from the left lane', rr && rr.name === 'R&R Demo Timur' && rr.side === 'left' && rr.lane === 'left', rr);
  // The demo packs its maneuvers close together: let every moment count as a gap between them here.
  await page.evaluate(() => (window.__app.guidanceSoon = () => false));

  await driveFrom(page, 2700, 400);
  const far = await card(page);
  check('no card while it is more than 2 km on', !far.shown, far);

  const said0 = await page.evaluate(() => window.__spoken.length);
  // (The demo car drives at about 60 km/h here: from just outside 2 km.)
  await driveFrom(page, 2040, 5000);
  const near = await card(page);
  await page.screenshot({ path: join(OUT, '1-card.png') });
  check('within 2 km the card shows its name, the distance and the side', near.shown && near.name === 'R&R Demo Timur' && /km/.test(near.dist) && near.side === 'on the left', near);
  check('with what it has: petrol, EV charging and food around it, toilets from its tags', JSON.stringify(near.facilities) === JSON.stringify(['Petrol', 'EV charging', 'Food', 'Toilets']), near.facilities);
  const said = await page.evaluate((n) => window.__spoken.slice(n), said0);
  const line = said.find((t) => /R&R Demo Timur in/.test(t));
  check(
    'and the voice says it once, with the lane to keep to: "… If you want to stop there, keep to the left lane."',
    !!line && /on the left, with petrol, EV charging, food and toilets\. If you want to stop there, keep to the left lane\.$/.test(line) && said.filter((t) => /R&R Demo Timur in/.test(t)).length === 1,
    said,
  );

  await driveFrom(page, 1500, 1500);
  const again = await page.evaluate((n) => window.__spoken.slice(n).filter((t) => /R&R Demo Timur in/.test(t)).length, said0);
  check('not said a second time', again === 1, again);

  // About 1 km before it: the reminder to move over, once.
  await driveFrom(page, 1050, 7000);
  const reminder = await page.evaluate((n) => window.__spoken.slice(n).filter((t) => /R&R Demo Timur coming up/.test(t)), said0);
  check('about 1 km before: "R&R Demo Timur coming up. If you want to stop, move into the left lane now."', reminder.length === 1 && reminder[0] === 'R&R Demo Timur coming up. If you want to stop, move into the left lane now.', reminder);
  await page.screenshot({ path: join(OUT, '1b-near.png') });

  const before = await page.evaluate(() => window.__spoken.length);
  await page.click('.rr-card .rr-go');
  await page.waitForFunction(() => window.__app.engine.route.steps.some((st) => /R&R Demo Timur/.test(st.destinations ?? '')), null, { timeout: 10_000 }).catch(() => {});
  const chosen = await page.evaluate((n) => {
    const a = window.__app;
    const r = a.engine.route;
    return {
      stops: a.trip.stops.filter(Boolean).map((p) => p.name),
      exit: r.steps.find((st) => /R&R Demo Timur/.test(st.destinations ?? ''))?.type ?? null,
      waypoint: r.steps.some((st) => st.waypoint),
      said: window.__spoken.slice(n),
      card: !document.querySelector('.rr-card').hidden,
    };
  }, before);
  check('Stop here makes it the next stop and the route turns off into it', chosen.stops[0] === 'R&R Demo Timur' && chosen.exit === 'off ramp' && chosen.waypoint, chosen);
  check('"Stopping at R&R Demo Timur. Take its exit on the left."', chosen.said.some((t) => t === 'Stopping at R&R Demo Timur. Take its exit on the left.'), chosen.said);
  check('the card goes once it is chosen', !chosen.card, chosen);

  // On to its exit: the junction view comes up there.
  await page.evaluate(() => (window.__app.sim.paused = false));
  const jv = await page
    .waitForFunction(
      () => {
        const a = window.__app;
        const sc = a.panel.current;
        const sign = sc?.signs.find((s) => s.places.some((p) => /R&R Demo Timur/.test(p)));
        return sign ? { kind: sc.kind, taken: sign.taken, arrow: sign.arrow } : null;
      },
      null,
      { timeout: 60_000, polling: 200 },
    )
    .then((h) => h.jsonValue())
    .catch(() => null);
  await page.evaluate(() => (window.__app.sim.paused = true));
  await sleep(1200);
  await page.screenshot({ path: join(OUT, '2-exit-view.png') });
  check('the junction view comes up at the R&R’s exit, its sign naming it as the way to take', !!jv && jv.taken, jv);
  const heard = await page.evaluate((n) => window.__spoken.slice(n), before);
  check('and the guidance takes the car into it', heard.some((t) => /R&R Demo Timur/.test(t) && /exit|left/i.test(t) && !/^Stopping/.test(t)), heard);

  // Through the R&R: the stop is reached, and the drive carries on to the destination.
  await page.evaluate(() => (window.__app.sim.paused = false));
  const reached = await page.waitForFunction(() => window.__app.stopsPassed >= 1 || window.__app.engine.progress?.stopsPassed >= 1, null, { timeout: 60_000, polling: 250 }).then(() => true, () => false);
  await sleep(1500);
  const after = await page.evaluate(() => {
    const a = window.__app;
    return { view: a.view, next: a.engine.progress?.next?.type, card: !document.querySelector('.rr-card').hidden };
  });
  await page.evaluate(() => (window.__app.sim.paused = true));
  check('the car stops at the R&R and drives on to the destination', reached && after.view === 'nav', after);
  check('the card does not come back for the R&R it stopped at', !after.card, after);
  check('no page errors', errors.length === 0, errors.slice(0, 3));
  await ctx.close();

  /* ---------------------------------------------------------------- its ×, and the setting */
  const b = await open(browser, {});
  await b.page.waitForFunction(() => window.__app.restGuide.areas.length > 0, null, { timeout: 20_000 }).catch(() => {});
  await b.page.evaluate(() => (window.__rr = window.__app.restGuide.areas[0]));
  await driveFrom(b.page, 1900, 1500);
  const shown = await card(b.page);
  await b.page.click('.rr-card .chip-close');
  await driveFrom(b.page, 1200, 1500);
  const closed = await card(b.page);
  check('its × puts the card away for the rest of the drive', shown.shown && !closed.shown, { shown, closed });
  await b.ctx.close();

  const c = await open(browser, { restGuide: false });
  await c.page.evaluate(() => (window.__rr = { s: window.__app.engine.route.steps.find((st) => st.exits === '114').s - 500 }));
  await driveFrom(c.page, 1500, 2500);
  const off = await card(c.page);
  check('with the R&R guide off in Settings there is no card', !off.shown, off);
  check('no page errors (closed, off)', b.errors.length === 0 && c.errors.length === 0, [...b.errors, ...c.errors].slice(0, 3));
  await c.ctx.close();

  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  require('node:fs').writeFileSync(join(OUT, 'report.json'), JSON.stringify(results, null, 2));
  process.exit(failed.length ? 1 : 0);
})();
