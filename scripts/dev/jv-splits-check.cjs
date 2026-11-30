/**
 * Browser check of the junction view seen from where the driver is, on the demo drive's JCT, a
 * run of forks close together (the slip road to R&R Bukit Demo 125 m before the E1 / E35 split,
 * the Kepong exit off E35 160 m after it):
 *
 * - the 3D view is the driver's: the camera rides behind the car on the road (from 300 m out, when
 *   the view comes up), looks along it, and moves on with the car, past the split onto the road
 *   taken; the car is drawn on the road just above the chips, the split between it and the signs;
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
      const st = R.viewState();
      return {
        carToSplit: Math.round(c.s - a.engine.progress.s),
        cam: st,
        // Across the view (the camera keeps its field of view up and down).
        fov: Math.round(((2 * Math.atan(Math.tan((R.camera.fov * Math.PI) / 360) * R.camera.aspect) * 180) / Math.PI) * 10) / 10,
        top: R.topInset / box.height,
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
  const turn = (a, b) => Math.abs(((b - a + 540) % 360) - 180);
  check('the car is drawn where it is, 300 m before the split', v300.cam && Math.abs(v300.cam.car - v300.carToSplit) <= 3, v300.cam);
  check('the camera rides behind it on the road, looking along the road', v300.cam.back >= 12 && v300.cam.back <= 70 && turn(v300.cam.yaw, v300.cam.heading) < 25, v300.cam);
  check('the car is in the middle of the view, just above the chips', v300.cam.carScreen[0] > 0.3 && v300.cam.carScreen[0] < 0.7 && v300.cam.carScreen[1] > 0.6 && v300.cam.carScreen[1] < 0.95, v300.cam.carScreen);
  const own300 = v300.pins.find((p) => p.route);
  check('a pin on the route’s split with its distance', own300 && Math.abs(parseInt(own300.text, 10) - v300.carToSplit) <= 20, v300.pins);
  check('the split is ahead in the view, between the car and the signs', own300 && own300.x > 0.15 && own300.x < 0.85 && own300.y > v300.top && own300.y < v300.cam.carScreen[1], { own300, top: v300.top, car: v300.cam.carScreen });
  // Before and after it (in the map; the 3D view, half as tall beside it, keeps them under its signs and chips).
  const others300 = m300.pins.filter((p) => !p.route);
  const ownMap = m300.pins.find((p) => p.route);
  check('blue pins on the roads leaving before and after it, nearest first', others300.length >= 2 && parseInt(others300[0].text, 10) < parseInt(ownMap?.text ?? '0', 10) && parseInt(others300[others300.length - 1].text, 10) > parseInt(ownMap?.text ?? '0', 10), m300.pins);

  await at(150);
  await sleep(800);
  const v150 = await view();
  const m150 = await map();
  await shot('2-150m');
  const moved = Math.hypot(v150.cam.eye[0] - v300.cam.eye[0], v150.cam.eye[1] - v300.cam.eye[1]);
  check('the camera moves on along the road with the car', Math.abs(v150.cam.car - v150.carToSplit) <= 3 && moved > 110 && moved < 190, { moved, v150: v150.cam, v300: v300.cam });
  check('and opens the view as it comes nearer', v150.fov > v300.fov && v150.cam.back < v300.cam.back, { v150: [v150.fov, v150.cam.back], v300: [v300.fov, v300.cam.back] });
  const own150 = v150.pins.find((p) => p.route);
  check('the distances count down', own150 && parseInt(own150.text, 10) < parseInt(own300?.text ?? '0', 10) - 100, { v150: v150.pins, v300: v300.pins });
  check('every pin is on a split still ahead of the car', v150.pins.every((p) => p.s + v150.carToSplit >= 10), { car: v150.carToSplit, pins: v150.pins });
  check('the exit after the split has its blue pin in the 3D view, further than the split', v150.pins.some((p) => !p.route && p.s > 0 && parseInt(p.text, 10) > parseInt(own150?.text ?? '0', 10)), v150.pins);

  /* ------------------------------------------------------------ the map beside it */
  check('the map has the same pins, the route’s in orange', m300.pins.length >= 2 && m300.pins.some((p) => p.route), m300.pins);
  check('the map follows the car and closes in on the splits', m150.zoom > m300.zoom && (m150.center[0] !== m300.center[0] || m150.center[1] !== m300.center[1]), { m300, m150 });
  const p300 = m300.pins.find((p) => p.route);
  const p150 = m150.pins.find((p) => p.route);
  check('its distances count down too', p300 && p150 && parseInt(p150.text, 10) < parseInt(p300.text, 10) - 100, { m300: m300.pins, m150: m150.pins });

  /* ------------------------------------------------------------ at the split, and past it */
  await at(70);
  const v60 = await view();
  await shot('3-near');
  check('close to the split it is pinned in view, the car on screen below it', v60.pins.some((p) => p.route && p.y < v60.cam.carScreen[1]) && v60.cam.carScreen[1] < 0.97, v60);
  await at(-30);
  const vPast = await view();
  await shot('4-past');
  check('past the split the camera follows the car onto the road taken', Math.abs(vPast.cam.car - vPast.carToSplit) <= 3 && vPast.cam.car < 0 && turn(vPast.cam.yaw, vPast.cam.heading) < 25 && vPast.cam.carScreen[1] > 0.55, vPast.cam);
  check('and the split it passed has no pin any more', !vPast.pins.some((p) => p.route && p.s === 0), vPast.pins);

  /* ------------------------------------------------------------ the 3D view on its own, driving in */
  // A fresh start (the simulator only goes forward), the 3D view full width, from 260 m to past the split.
  await page.evaluate(() => {
    const st = JSON.parse(localStorage.getItem('junctionnav.settings.v1'));
    localStorage.setItem('junctionnav.settings.v1', JSON.stringify({ ...st, jvMode: 'illustration' }));
  });
  await page.goto(BASE + '?demo');
  if (await guest.waitFor({ state: 'visible', timeout: 6000 }).then(() => true, () => false)) await guest.click();
  await page.waitForFunction(() => window.__app?.sim && window.__app.engine.route, null, { timeout: 30_000 });
  const solo = [];
  for (const [d, name] of [[260, '5-3d-260m'], [120, '6-3d-120m'], [40, '7-3d-40m'], [-25, '8-3d-past']]) {
    await at(d);
    solo.push(await view());
    await shot(name);
  }
  check('full width too, the car stays in the middle above the chips all the way in and past the split', solo.every((v) => v.cam && Math.abs(v.cam.car - v.carToSplit) <= 3 && v.cam.carScreen[0] > 0.3 && v.cam.carScreen[0] < 0.7 && v.cam.carScreen[1] > 0.6 && v.cam.carScreen[1] < 0.95), solo.map((v) => [v.carToSplit, v.cam]));
  check('and the route’s split is pinned ahead until the car reaches it', solo.every((v) => (v.carToSplit > 15 ? v.pins.some((p) => p.route && p.y < v.cam.carScreen[1]) : v.carToSplit > 10 || !v.pins.some((p) => p.route && p.s === 0))), solo.map((v) => [v.carToSplit, v.pins]));

  // GPS positions come about once a second: the camera glides from one to the next, as the car
  // icon on the map does, without running ahead of the car.
  const glide = await page.evaluate(async () => {
    const R = window.__app.panel.renderer;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    await wait(3200);
    R.setDistance(220);
    await wait(1000);
    R.setDistance(195);
    const t0 = performance.now();
    const out = [];
    // (Software rendering here takes a while per frame: each sample carries its time.)
    while (performance.now() - t0 < 1600) {
      await wait(40);
      out.push([Math.round(performance.now() - t0), R.viewState().car]);
    }
    return out;
  });
  // Where the car should be drawn at each moment: from 220 to 195 m over about a second (the
  // time since the last update), then holding there. What was drawn last may be a frame old.
  const expect = (t) => 220 - 25 * Math.min(1, Math.max(0, t) / 1050);
  const fair = glide.every(([t, v]) => v >= expect(t) - 0.5 && v <= expect(t - 450) + 0.5);
  const between = glide.filter(([, v]) => v < 219.5 && v > 195.5).length;
  check('between GPS updates the camera glides along with the car, ending where it is without running ahead', glide.length >= 3 && fair && between >= 2 && Math.abs(glide[glide.length - 1][1] - 195) < 0.5, { glide });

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
