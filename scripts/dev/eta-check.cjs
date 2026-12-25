/**
 * Browser check of the arrival panel at the bottom while driving, on the demo drive (nothing is
 * fetched): compact (flat 40 px buttons, slim padding), with the time left and the arrival time
 * side by side and both large, the time left in the traffic's colour, small captions (distance and
 * delay, "arrival"), the next stop on a small line when there is one, and nothing cut off on a
 * 412 px or a 360 px phone with four or five buttons and a long trip. Screenshots of each.
 *
 *   VITE_AUTH_REQUIRED=false npx vite build --outDir dist-alert
 *   npx vite preview --outDir dist-alert --port 4184 &
 *   node scripts/dev/eta-check.cjs http://localhost:4184/ <shots dir>
 */
const { chromium } = require('playwright');
const { mkdirSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

const BASE = process.argv[2] ?? 'http://localhost:4184/';
const OUT = process.argv[3] ?? 'eta-shots';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${!ok && detail !== undefined ? `  ${JSON.stringify(detail)}` : ''}`);
};

async function open(browser, width, settings = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 860 }, deviceScaleFactor: 2 });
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
  await page.waitForFunction(() => window.__app?.sim && window.__app.engine.progress && document.querySelector('.eta .eta-val'), null, { timeout: 30_000 });
  await page.evaluate(() => {
    window.__app.sim.paused = true;
    // The simulator bar is the demo's own; out of the way to see the panel as when driving.
    document.querySelector('.nav-stack > .sim')?.setAttribute('hidden', '');
  });
  await sleep(500);
  return { ctx, page, errors };
}

/** Paint the panel for a trip `left` seconds long, with `delay` of it traffic (none: no live traffic). */
const paint = (page, left, delay, opts = {}) =>
  page.evaluate(
    ([left, delay, opts]) => {
      const a = window.__app;
      const p = { ...a.engine.progress, remainingTime: left - (delay ?? 0), remaining: opts.remaining ?? a.engine.progress.remaining };
      if (opts.stop) p.nextStop = { number: 1, eta: new Date(Date.now() + 25 * 60_000), dist: 18_400 };
      a.etaKey = '';
      if (opts.clear) a.traffic.incidentsAt = Date.now();
      if (opts.clear) Object.defineProperty(a.traffic, 'live', { value: true, configurable: true });
      a.paintEta(p, delay == null ? null : { time: left, delay, stopTime: null });
    },
    [left, delay, opts],
  );

const read = (page) =>
  page.evaluate(() => {
    const eta = document.querySelector('.eta');
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return [Math.round(r.left * 10) / 10, Math.round(r.right * 10) / 10, Math.round(r.top * 10) / 10, Math.round(r.bottom * 10) / 10];
    };
    const vals = [...eta.querySelectorAll('.eta-val')];
    const caps = [...eta.querySelectorAll('.eta-cap')];
    const btns = [...eta.querySelectorAll('.eta-btns .icon-btn')].filter((b) => !b.hidden && b.getBoundingClientRect().width > 0);
    const left = eta.querySelector('.eta-left');
    return {
      height: eta.getBoundingClientRect().height,
      eta: box(eta),
      text: box(eta.querySelector('.eta-text')),
      btnBox: box(eta.querySelector('.eta-btns')),
      vals: vals.map((v) => ({ text: v.textContent, size: parseFloat(getComputedStyle(v).fontSize), cut: v.scrollWidth > v.clientWidth + 0.5, box: box(v), color: getComputedStyle(v).color })),
      caps: caps.map((c) => ({ text: c.textContent, cut: c.scrollWidth > c.clientWidth + 0.5 })),
      btns: btns.map((b) => [Math.round(b.getBoundingClientRect().width), Math.round(b.getBoundingClientRect().height), getComputedStyle(b).boxShadow === 'none' || b.classList.contains('danger')]),
      level: [...left.classList].find((c) => c.startsWith('is-')),
      // What can be seen of each number (units hidden on a narrow panel left out).
      visible: vals.map((v) => [...v.childNodes].filter((n) => n.nodeType === 3 || getComputedStyle(n).display !== 'none').map((n) => n.textContent).join('')),
      delay: left.querySelector('.eta-traffic')?.textContent ?? null,
      sub: eta.querySelector('.eta-sub').hidden ? null : eta.querySelector('.eta-sub').textContent,
      subCut: (() => {
        const s = eta.querySelector('.eta-sub');
        return !s.hidden && s.scrollWidth > s.clientWidth + 0.5;
      })(),
      ok: getComputedStyle(document.documentElement).getPropertyValue('--ok').trim(),
    };
  });

(async () => {
  const browser = await chromium.launch();

  // The everyday case: 412 px, four buttons, no live traffic.
  {
    const { ctx, page, errors } = await open(browser, 412);
    await paint(page, 25 * 60, null, { remaining: 18_400 });
    await sleep(150);
    const r = await read(page);
    check('the panel is compact: under 58 px tall (was about 70)', r.height <= 58, r.height);
    check('its buttons are flat 40 px discs inside it', r.btns.length >= 4 && r.btns.every(([w, hgt, flat]) => w === 40 && hgt === 40 && flat), r.btns);
    check('time left and arrival time side by side, both large (28 px)', r.vals.length === 2 && r.vals.every((v) => v.size >= 27) && r.vals[0].box[1] <= r.vals[1].box[0] && Math.abs(r.vals[0].box[2] - r.vals[1].box[2]) < 2, r.vals);
    check('the time left first, then the clock', /^25min$/.test(r.vals[0].text) && /^\d{1,2}[:.]\d{2}/.test(r.vals[1].text), r.vals.map((v) => v.text));
    check('captions under them: the distance, and "arrival"', r.caps[0].text === '18 km' && /arrival/i.test(r.caps[1].text), r.caps);
    check('with no live traffic the time left is plain (no traffic colour)', r.level === 'is-none' && r.vals[0].color === r.vals[1].color, { level: r.level, colors: r.vals.map((v) => v.color) });
    check('no stop line without a stop', r.sub === null, r.sub);
    await page.locator('.eta').screenshot({ path: join(OUT, 'eta-412.png') });

    // Live traffic, clear road: the time left in green.
    await paint(page, 25 * 60, 0, { clear: true });
    await sleep(150);
    const c = await read(page);
    check('live traffic and a clear road: the time left in green', c.level === 'is-clear' && c.vals[0].color !== c.vals[1].color && c.delay === null, { level: c.level, color: c.vals[0].color });
    await page.locator('.eta').screenshot({ path: join(OUT, 'eta-clear.png') });

    // Traffic adding 13 min to 52: red, the delay under it.
    await paint(page, 52 * 60, 13 * 60);
    await sleep(150);
    const t = await read(page);
    check('traffic: the time left in the traffic colour (red for a quarter of the time), "+13 min" under it', t.level === 'is-major' && t.delay === '+13 min' && /^52min$/.test(t.vals[0].text) && !t.caps[0].cut, { level: t.level, delay: t.delay, caps: t.caps });
    await page.locator('.eta').screenshot({ path: join(OUT, 'eta-traffic.png') });

    // A next stop: one small line under the two.
    await paint(page, 95 * 60, 6 * 60, { stop: true, remaining: 142_000 });
    await sleep(150);
    const st = await read(page);
    check('a next stop: on a small line below, the two readings unchanged', /^Stop 1: \d{1,2}[:.]\d{2}.* · 18 km$/.test(st.sub ?? '') && !st.subCut && st.height <= 74 && /^1h35min$/.test(st.vals[0].text), { sub: st.sub, height: st.height, vals: st.vals.map((v) => v.text) });
    await page.locator('.eta').screenshot({ path: join(OUT, 'eta-stop.png') });
    check('no page errors', !errors.length, errors.slice(0, 3));
    await ctx.close();
  }

  // Tight: five buttons (the drive camera's too), long trips with traffic, on 412 and 360 px; at night.
  for (const width of [412, 360])
    for (const appearance of ['day', 'night']) {
      const { ctx, page } = await open(browser, width, { appearance });
      await page.evaluate(() => {
        window.__app.el.dcBtn.hidden = false;
      });
      await paint(page, (10 * 60 + 45) * 60, 35 * 60, { remaining: 812_000 });
      await sleep(200);
      const r = await read(page);
      const label = `${width} px, five buttons, ${appearance}`;
      check(`${label}: a 10 h 45 min trip and the clock both whole, nothing cut off`, r.vals.every((v) => !v.cut) && r.vals[1].box[1] <= r.btnBox[0] - 4 && r.caps.every((c) => !c.cut) && /^10h45(min)?$/.test(r.visible[0]) && r.delay === '+35 min', { vals: r.vals, visible: r.visible, caps: r.caps, btns: r.btnBox });
      check(`${label}: still large (at least 19 px, the captions 11 to 12) and compact`, r.vals.every((v) => v.size >= 19) && r.height <= 58, { sizes: r.vals.map((v) => v.size), height: r.height });
      await page.locator('.eta').screenshot({ path: join(OUT, `eta-${width}-5btn-${appearance}.png`) });
      await ctx.close();
    }

  await browser.close();
  writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 2));
  console.log(`${results.filter((r) => r.ok).length}/${results.length} passed`);
  process.exit(results.every((r) => r.ok) ? 0 : 1);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
