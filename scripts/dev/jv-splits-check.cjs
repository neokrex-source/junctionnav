/**
 * Browser check of the junction view seen from where the driver is, on the demo drive's JCT, a
 * run of forks close together (the slip road to R&R Bukit Demo 125 m before the E1 / E35 split,
 * the Kepong exit off E35 160 m after it):
 *
 * - the 3D camera stands at the car's real distance before the split (300 m when the view comes
 *   up), follows the car in and zooms like a long lens far out, the split in the middle of the view;
 * - a pin stands on every split ahead with its distance: orange for the route's, blue for the
 *   roads leaving it, counting down as the car comes nearer, gone once the car is past;
 * - the map mode follows the car the same way, with the same pins;
 * - no page errors. Screenshots of each step go to the shots folder.
 *
 *   VITE_AUTH_REQUIRED=false npx vite build --outDir dist-alert
 *   npx vite preview --outDir dist-alert --port 4184 &
 *   node scripts/dev/jv-splits-check.cjs http://localhost:4184/ <shots dir>
 */
const { chromium } = require('playwright');
const { mkdirSync } = require('node:fs');
const { join } = require('node:path');

const BASE = process.argv[2] ?? 'http://localhost:4184/';
const OUT = process.argv[3] ?? 'jv-splits-shots';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${!ok && detail !== undefined ? `  ${JSON.stringify(detail)}` : ''}`);
};

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const ctx = await browser.newContext({ viewport: { width: 412, height: 860 }, deviceScaleFactor: 2 });
  await ctx.route('**/*', (r) => (r.request().url().startsWith(BASE) ? r.continue() : r.fulfill({ status: 204, body: '' })));
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript((s) => {
    window.speechSynthesis.speak = (u) => setTimeout(() => u.onend?.(), 10);
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('junctionnav.settings.v1', JSON.stringify(s));
  }, { services: 'open', trafficNews: false, look: 2, appearance: 'day', pretripCheck: false, jvMode: 'both', jvSize: '2:3', voice: false });
  await page.goto(BASE + '?demo');
  const guest = page.getByText('Continue without an account');
  if (await guest.waitFor({ state: 'visible', timeout: 6000 }).then(() => true, () => false)) await guest.click();
  await page.waitForFunction(() => window.__app?.sim && window.__app.engine.route, null, { timeout: 30_000 });

  const JCT = 3;
  /** Drive to `d` metres before the JCT's split and hold the car there. */
  const at = async (d) => {
    await page.evaluate(([j, d]) => {
      const a = window.__app;
      const c = a.engine.junctions[j];
      a.sim.paused = false;
      a.sim.jumpTo(c.s - d);
    }, [JCT, d]);
    await page.waitForFunction((j) => window.__app.panel.visible && window.__app.activeJ === window.__app.engine.junctions[j].id, JCT, { timeout: 15_000 }).catch(() => {});
    await sleep(250);
    await page.evaluate(() => (window.__app.sim.paused = true));
    await sleep(1200);
  };
  /** What the 3D view shows: where its camera stands, its zoom, and the pins on screen. */
  const view = () =>
    page.evaluate((j) => {
      const a = window.__app;
      const c = a.engine.junctions[j];
      const R = a.panel.renderer;
      const box = a.panel.el.querySelector('.jv-canvas').getBoundingClientRect();
      const pins = [...a.panel.el.querySelectorAll('.jv-pins .jv-pin')]
        .filter((e) => !e.hidden)
        .map((e) => {
          const m = /translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec(e.style.transform);
          return { text: e.textContent, route: e.classList.contains('is-route'), s: Number(e.dataset.s), x: m ? Number(m[1]) / box.width : null, y: m ? Number(m[2]) / box.height : null };
        });
      const sc = a.panel.current;
      return {
        carToSplit: Math.round(c.s - a.engine.progress.s),
        camDist: Math.round(R.camDist()),
        // Across the view (the camera keeps its field of view up and down).
        fov: Math.round(((2 * Math.atan(Math.tan((R.camera.fov * Math.PI) / 360) * R.camera.aspect) * 180) / Math.PI) * 10) / 10,
        pins,
        splits: (sc?.splits ?? []).map((x) => [Math.round(x.s), x.side, x.route]),
        horizon: Math.round(sc?.laneHorizon ?? 0),
      };
    }, JCT);
  const shot = async (name) => {
    const box = await page.evaluate(() => {
      const r = window.__app.panel.el.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    });
    await page.screenshot({ path: join(OUT, `${name}.png`), clip: box });
  };

  const map = async () =>
    page.evaluate(() => {
      const a = window.__app;
      const m = a.zoom.map;
      const c = m.getCenter();
      return {
        center: [c.lng, c.lat],
        zoom: Math.round(m.getZoom() * 100) / 100,
        pins: [...document.querySelectorAll('.jv-map-pin')].filter((e) => !e.hidden).map((e) => ({ text: e.textContent, route: e.classList.contains('is-route') })),
      };
    });

  /* ------------------------------------------------------------ from 300 m in (3D and map side by side) */
  await at(300);
  await sleep(800);
  const v300 = await view();
  const m300 = await map();
  await shot('1-300m');
  check('the JCT has its three splits: the slip road before it (left), its own, the exit after it (right)', JSON.stringify(v300.splits.map((x) => [Math.round(x[0] / 10) * 10 > 0 ? 1 : Math.round(x[0] / 10) * 10 < 0 ? -1 : 0, x[1], x[2]])) === JSON.stringify([[-1, 'left', false], [0, 'left', true], [1, 'right', false]]) && v300.horizon > 100, v300.splits);
  check('the camera stands at the car’s real distance before the split', Math.abs(v300.camDist - v300.carToSplit) <= 25 && v300.camDist >= 250, v300);
  check('far out it is a long lens on the split', v300.fov < 25, v300.fov);
  const own300 = v300.pins.find((p) => p.route);
  check('a pin on the route’s split with its distance', own300 && Math.abs(parseInt(own300.text, 10) - v300.carToSplit) <= 20, v300.pins);
  check('the split sits in the middle part of the view', own300 && own300.x > 0.2 && own300.x < 0.8 && own300.y > 0.25 && own300.y < 0.85, own300);
  // Before and after it (in the map; the 3D view, half as tall beside it, keeps them under its signs and chips).
  const others300 = m300.pins.filter((p) => !p.route);
  const ownMap = m300.pins.find((p) => p.route);
  check('blue pins on the roads leaving before and after it, nearest first', others300.length >= 2 && parseInt(others300[0].text, 10) < parseInt(ownMap?.text ?? '0', 10) && parseInt(others300[others300.length - 1].text, 10) > parseInt(ownMap?.text ?? '0', 10), m300.pins);

  await at(150);
  await sleep(800);
  const v150 = await view();
  const m150 = await map();
  await shot('2-150m');
  check('the camera follows the car in', Math.abs(v150.camDist - v150.carToSplit) <= 25 && v150.camDist < v300.camDist - 80, { v150: v150.camDist, v300: v300.camDist });
  check('and opens the view as it comes nearer', v150.fov > v300.fov, { v150: v150.fov, v300: v300.fov });
  const own150 = v150.pins.find((p) => p.route);
  check('the distances count down', own150 && parseInt(own150.text, 10) < parseInt(own300?.text ?? '0', 10) - 100, { v150: v150.pins, v300: v300.pins });
  check('the slip road the car has passed has no pin any more', !v150.pins.some((p) => p.s < 0), v150.pins);
  check('the exit after the split has its blue pin in the 3D view, further than the split', v150.pins.some((p) => !p.route && p.s > 0 && parseInt(p.text, 10) > parseInt(own150?.text ?? '0', 10)), v150.pins);

  /* ------------------------------------------------------------ the map beside it */
  check('the map has the same pins, the route’s in orange', m300.pins.length >= 2 && m300.pins.some((p) => p.route), m300.pins);
  check('the map follows the car and closes in on the splits', m150.zoom > m300.zoom && (m150.center[0] !== m300.center[0] || m150.center[1] !== m300.center[1]), { m300, m150 });
  const p300 = m300.pins.find((p) => p.route);
  const p150 = m150.pins.find((p) => p.route);
  check('its distances count down too', p300 && p150 && parseInt(p150.text, 10) < parseInt(p300.text, 10) - 100, { m300: m300.pins, m150: m150.pins });

  /* ------------------------------------------------------------ at the split */
  await at(70);
  const v60 = await view();
  await shot('3-near');
  check('close to the split the camera stays back enough to keep it in view, pinned', v60.camDist >= 40 && v60.pins.some((p) => p.route), v60);

  /* ------------------------------------------------------------ views of forks close together */
  const windows = await page.evaluate(() => window.__app.engine.junctions.map((c) => [Math.round(c.showFromS), Math.round(c.s), Math.round(c.hideAtS)]));
  check('one junction view at a time: each gives way once the car is past its split', windows.every((w, i) => i === 0 || windows[i - 1][2] <= Math.max(w[0], windows[i - 1][1] + 5)), windows);
  check('no page errors', errors.length === 0, errors.slice(0, 3));

  await browser.close();
  const passed = results.filter((r) => r.ok).length;
  console.log(`\n${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
