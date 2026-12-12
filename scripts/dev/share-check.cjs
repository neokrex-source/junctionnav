/**
 * Browser check of places shared into the app (Android's Share, geo: links), with what only the
 * Android app can do stood in for (follow a short link; open a link in a hidden browser page, where
 * Google Maps' scripts find a named place and move to its full link):
 *
 *  - a short Google Maps link of a named place (which leads to its name and address only) opens
 *    the place's card at the coordinates Google Maps found, named, with its address, and says
 *    it is asking Google Maps while it waits;
 *  - the same link again straight after (a cold start brings it twice) is not opened twice;
 *  - a geo: link from another app opens its point, and so does a Google Maps link tapped in
 *    another app (once Android opens those here);
 *  - on the web, a short link says it opens in the Android app;
 *  - while navigating, a shared place offers Add as stop and Go here instead;
 *  - no page errors.
 *
 *   VITE_AUTH_REQUIRED=false npx vite build --outDir dist-alert
 *   npx vite preview --outDir dist-alert --port 4184 &
 *   node scripts/dev/share-check.cjs http://localhost:4184/ <shots dir>
 */
const { chromium } = require('playwright');
const { mkdirSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

const BASE = process.argv[2] ?? 'http://localhost:4184/';
const OUT = process.argv[3] ?? 'share-shots';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${!ok && detail !== undefined ? `  ${JSON.stringify(detail)}` : ''}`);
};

const SHARE = 'io.github.neokrexsource.junctionnav://share?text=';
const SHORT = 'https://maps.app.goo.gl/zYwefHC2CoNKYL1T8?g_st=iw';
// Where such a link leads for a named place: its name and address, Google's id, no coordinates.
const LONG = 'https://maps.google.com/?q=Suria+KLCC,+Kuala+Lumpur+City+Centre,+50088+Kuala+Lumpur&ftid=0x31cc37d12d669c1f:0xe4a4c8b7a0f3c6b9&entry=gps&g_st=iw';
const AT = [101.7122917, 3.1579272];
// Where Google Maps moves once its scripts have found the place.
const MOVED = `https://www.google.com/maps/place/Suria+KLCC/@3.1584016,101.7096471,17z/data=!3m1!4b1!4m6!3m5!1s0x31cc37d12d669c1f:0xe4a4c8b7a0f3c6b9!8m2!3d${AT[1]}!4d${AT[0]}!16s%2Fg%2F1tdg7nkc?entry=ttu`;

async function open(browser, { demo = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 412, height: 860 }, deviceScaleFactor: 2 });
  await ctx.route('**/*', (r) => (r.request().url().startsWith(BASE) ? r.continue() : r.fulfill({ status: 204, body: '' })));
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript(() => {
    window.speechSynthesis.speak = () => {};
    window.speechSynthesis.cancel = () => {};
    localStorage.setItem('junctionnav.settings.v1', JSON.stringify({ services: 'open', trafficNews: false, look: 2, appearance: 'day', pretripCheck: false }));
  });
  await page.goto(BASE + (demo ? '?demo' : ''));
  const guest = page.getByText('Continue without an account');
  if (await guest.waitFor({ state: 'visible', timeout: 6000 }).then(() => true, () => false)) await guest.click();
  if (demo) await page.waitForFunction(() => window.__app?.sim && window.__app.engine.route && window.__app.engine.progress, null, { timeout: 30_000 });
  else await page.waitForFunction(() => window.__app?.map?.map?.isStyleLoaded?.(), null, { timeout: 30_000 });
  return { ctx, page, errors };
}

/** As the Android app: the short link followed, and Google Maps asked (taking a moment, as it does). */
const asAndroid = (page) =>
  page.evaluate(
    ([LONG, MOVED]) => {
      const o = window.__app.smart.o;
      window.__calls = { resolve: [], find: [], search: 0, toasts: [] };
      o.resolveLink = async (u) => (window.__calls.resolve.push(u), LONG);
      o.findPlace = async (u, t) => (window.__calls.find.push([u, t]), await new Promise((r) => setTimeout(r, 1500)), MOVED);
      const s = window.__app.smart;
      const orig = s.search.bind(s);
      s.search = (...a) => (window.__calls.search++, orig(...a));
      // What the toasts say, as they come.
      new MutationObserver(() => {
        const t = document.querySelector('.toast');
        if (t?.classList.contains('is-on')) window.__calls.toasts.push(t.textContent);
      }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class'] });
    },
    [LONG, MOVED],
  );

const placeCard = (page) =>
  page.evaluate(() => {
    const a = window.__app;
    return {
      view: a.view,
      name: a.place?.name ?? null,
      at: a.place?.lngLat ?? null,
      sub: a.place?.sub ?? null,
      box: a.el.q.value,
      sheet: document.querySelector('.sheet')?.innerText.replace(/\s+/g, ' ').slice(0, 200) ?? '',
      calls: window.__calls ?? null,
    };
  });

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });

  /* ---------------------------------------------------------------- shared into the app */
  {
    const { ctx, page, errors } = await open(browser);
    await asAndroid(page);
    const shared = `Suria KLCC\n${SHORT}`;
    await page.evaluate((u) => window.__app.onAppUrl(u), SHARE + encodeURIComponent(shared));
    await page.waitForFunction(() => window.__app.view === 'place', null, { timeout: 10_000 }).catch(() => {});
    await sleep(600);
    const card = await placeCard(page);
    await page.screenshot({ path: join(OUT, '1-shared-place.png') });
    check('a shared short link of a named place opens its card at the coordinates Google Maps found', card.view === 'place' && card.name === 'Suria KLCC' && Math.abs(card.at[0] - AT[0]) < 1e-6 && Math.abs(card.at[1] - AT[1]) < 1e-6, card);
    check(
      'with its address under the name; the link followed, then Google Maps asked once, with 30 s for it',
      /^From the Google Maps link · Kuala Lumpur City Centre, 50088 Kuala Lumpur/.test(card.sub ?? '') && card.calls.resolve.length === 1 && card.calls.find.length === 1 && card.calls.find[0][0] === LONG && card.calls.find[0][1] === 30000,
      card,
    );
    const toastNow = await page.evaluate(() => document.querySelector('.toast')?.classList.contains('is-on') ?? false);
    check('while it waits: "Asking Google Maps where the place is…", put away once the place is found', card.calls.toasts.includes('Asking Google Maps where the place is…') && !toastNow, { toasts: card.calls.toasts, toastNow });
    check('the search box shows the place', card.box === 'Suria KLCC', card.box);
    // The same link again at once (a cold start brings it as the launch link and as an event).
    await page.evaluate((u) => window.__app.onAppUrl(u), SHARE + encodeURIComponent(shared));
    await sleep(600);
    const twice = await page.evaluate(() => window.__calls.search);
    check('the same link straight after is not opened twice', twice === 1, twice);
    // Another app's "show on a map".
    await page.evaluate(() => window.__app.onAppUrl('geo:0,0?q=3.1478,101.6869(Merdeka%20118)'));
    await page.waitForFunction(() => window.__app.view === 'place' && Math.abs(window.__app.place.lngLat[1] - 3.1478) < 1e-6, null, { timeout: 10_000 }).catch(() => {});
    const geo = await placeCard(page);
    check('a geo: link opens its point', geo.view === 'place' && Math.abs(geo.at[0] - 101.6869) < 1e-6 && Math.abs(geo.at[1] - 3.1478) < 1e-6, geo);
    // A Google Maps link tapped in another app, once Android opens them here.
    await page.evaluate(() => window.__app.onAppUrl('https://maps.google.com/?q=3.1390,101.6869&entry=gps'));
    await page.waitForFunction(() => window.__app.view === 'place' && Math.abs(window.__app.place.lngLat[1] - 3.139) < 1e-6, null, { timeout: 10_000 }).catch(() => {});
    const tapped = await placeCard(page);
    check('a Google Maps link tapped in another app opens its place', tapped.view === 'place' && Math.abs(tapped.at[0] - 101.6869) < 1e-6 && Math.abs(tapped.at[1] - 3.139) < 1e-6, tapped);
    check('the sign-in link is still the sign-in link (no place opened)', await page.evaluate(() => {
      const before = window.__calls.search;
      void window.__app.onAppUrl('io.github.neokrexsource.junctionnav://auth-callback#error=x');
      return window.__calls.search === before;
    }));
    check('no page errors (shared)', errors.length === 0, errors.slice(0, 3));
    await ctx.close();
  }

  /* ---------------------------------------------------------------- pasted into the search box */
  {
    const { ctx, page, errors } = await open(browser);
    await asAndroid(page);
    await page.fill('#q', SHORT);
    // While Google Maps looks (1.5 s here): a note saying so.
    await page.waitForFunction(() => /Asking Google Maps/.test(document.querySelector('.suggest')?.innerText ?? ''), null, { timeout: 5000 }).catch(() => {});
    const waitingNote = await page.evaluate(() => document.querySelector('.suggest')?.innerText ?? '');
    await page.screenshot({ path: join(OUT, '0-search-asking.png') });
    await page.waitForFunction(() => /Suria KLCC/.test(document.querySelector('.suggest')?.innerText ?? ''), null, { timeout: 8000 }).catch(() => {});
    const result = await page.evaluate(() => document.querySelector('.suggest')?.innerText.replace(/\s+/g, ' ') ?? '');
    check('a link pasted into search says "Asking Google Maps where the place is…" while it looks', /Asking Google Maps where the place is…/.test(waitingNote), waitingNote);
    check('then lists the place', /Suria KLCC From the Google Maps link · Kuala Lumpur City Centre/.test(result) && !/Asking Google Maps/.test(result), result);
    // A name typed straight after does not wait for the link (nor get its result).
    await page.fill('#q', 'Jalan Ampang');
    await sleep(2500);
    const after = await page.evaluate(() => document.querySelector('.suggest')?.innerText ?? '');
    check('typing something else meanwhile is not overwritten by the link’s result', !/Suria KLCC|Asking Google Maps/.test(after), after);
    check('no page errors (search box)', errors.length === 0, errors.slice(0, 3));
    await ctx.close();
  }

  /* ---------------------------------------------------------------- the web */
  {
    const { ctx, page, errors } = await open(browser);
    await page.evaluate((u) => window.__app.onAppUrl(u), SHARE + encodeURIComponent(SHORT));
    await sleep(1200);
    const toast = await page.evaluate(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent).join(' | '));
    check('on the web a short link says it opens in the Android app', /Short links open in the Android app/.test(toast), toast);
    check('no page errors (web)', errors.length === 0, errors.slice(0, 3));
    await ctx.close();
  }

  /* ---------------------------------------------------------------- while navigating */
  {
    const { ctx, page, errors } = await open(browser, { demo: true });
    await asAndroid(page);
    await page.evaluate((u) => window.__app.onAppUrl(u), SHARE + encodeURIComponent(SHORT));
    await page.waitForFunction(() => window.__app.navOverlay === 'place', null, { timeout: 10_000 }).catch(() => {});
    await sleep(800);
    const nav = await page.evaluate(() => {
      const a = window.__app;
      return { view: a.view, overlay: a.navOverlay, name: a.navPlace?.name ?? null, buttons: [...document.querySelectorAll('.sheet .sheet-row button')].map((b) => b.textContent) };
    });
    await page.screenshot({ path: join(OUT, '2-shared-while-navigating.png') });
    check('while navigating, a shared place offers Add as stop and Go here instead', nav.view === 'nav' && nav.overlay === 'place' && nav.name === 'Suria KLCC' && nav.buttons.includes('Add as stop') && nav.buttons.includes('Go here'), nav);
    check('no page errors (navigating)', errors.length === 0, errors.slice(0, 3));
    await ctx.close();
  }

  await browser.close();
  writeFileSync(join(OUT, 'results.json'), JSON.stringify({ results }, null, 2));
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
