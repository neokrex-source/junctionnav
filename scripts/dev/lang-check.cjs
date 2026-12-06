/**
 * Browser check of the languages: the picker in Settings → App with every language in its own name,
 * the screens switching language when one is saved, Test voice speaking it, and the demo drive
 * spoken and shown in each of the eleven languages that come from catalogs.
 *
 *   VITE_AUTH_REQUIRED=false npx vite build --outDir dist-alert
 *   npx vite preview --outDir dist-alert --port 4184 &
 *   node scripts/dev/lang-check.cjs http://localhost:4184/ <shots dir>
 */
const { chromium } = require('playwright');
const { mkdirSync } = require('node:fs');
const { join } = require('node:path');

const BASE = process.argv[2] ?? 'http://localhost:4184/';
const OUT = process.argv[3] ?? 'lang-shots';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${!ok && detail !== undefined ? `  ${JSON.stringify(detail)}` : ''}`);
};

/** What each language looks like: its script, or words only it uses. */
const LOOKS = {
  zh: /[一-鿿]/,
  'zh-TW': /[一-鿿]/,
  ko: /[가-힯]/,
  de: /\b(abbiegen|halten|fahren|Sie|Meter|Kilometer|Ausfahrt|Richtung|Guten|Ziel)\b/,
  id: /\b(belok|Dalam|meter|kilometer|Anda|jalan|arah|Selamat|tiba)\b/i,
  th: /[฀-๿]/,
  vi: /(Sau|rẽ|đi|mét|bạn|Chào|đến|Giữ|bên|phía)/,
  fil: /\b(Pagkalipas|kumanan|kumaliwa|metro|kilometro|papunta|papuntang|Manatili|kanan|kaliwa|Magandang|darating)\b/,
  km: /[ក-៿]/,
  lo: /[຀-໿]/,
  my: /[က-႟]/,
};
/** English that would mean a phrase was left untranslated. */
const ENGLISH = /\b(metres|kilometres|Turn|Keep|Head|toward|Good (morning|afternoon|evening)|minutes|arrive)\b/;

async function open(browser, settings, { demo = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 412, height: 860 }, deviceScaleFactor: 1 });
  await ctx.route('**/*', (r) => (r.request().url().startsWith(BASE) ? r.continue() : r.fulfill({ status: 204, body: '' })));
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript((s) => {
    window.__spoken = [];
    window.__langs = [];
    window.speechSynthesis.speak = (u) => {
      window.__spoken.push(u.text);
      window.__langs.push(u.lang);
      setTimeout(() => u.onend?.(), 40);
    };
    window.speechSynthesis.cancel = () => {};
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('junctionnav.settings.v1', JSON.stringify(s));
  }, { services: 'open', trafficNews: false, look: 2, appearance: 'day', ...settings });
  await page.goto(BASE + (demo ? '?demo' : ''));
  const guest = page.getByText('Continue without an account');
  if (await guest.waitFor({ state: 'visible', timeout: 6000 }).then(() => true, () => false)) await guest.click();
  if (demo) await page.waitForFunction(() => window.__app?.sim && window.__app.engine.route, null, { timeout: 30_000 });
  else await page.waitForFunction(() => window.__app?.map?.map?.isStyleLoaded?.(), null, { timeout: 30_000 });
  return { ctx, page, errors };
}

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });

  /* ---------------------------------------------------------------- the picker */
  {
    const { ctx, page, errors } = await open(browser, { lang: 'en' }, { demo: false });
    await page.click('.searchbar .mini');
    await page.waitForSelector('dialog.settings[open]');
    await page.locator('.set-tab', { hasText: 'App' }).click();
    const options = await page.evaluate(() => [...document.querySelector('dialog.settings #lang').options].map((o) => [o.value, o.textContent]));
    const codes = options.map(([v]) => v);
    check('Settings → App → Language lists fourteen languages', codes.join() === 'en,ms,zh,zh-TW,ja,ko,de,id,th,vi,fil,km,lo,my', codes);
    const named = Object.fromEntries(options);
    check('each language in its own name, with the English name beside it', named['zh-TW'] === '中文（台灣） · Chinese, Taiwan' && named.ko === '한국어 · Korean' && named.de === 'Deutsch · German' && named.my === 'မြန်မာ · Burmese' && named.en === 'English', named);
    await page.evaluate(() => document.querySelector('dialog.settings #lang').scrollIntoView({ block: 'center' }));
    await page.screenshot({ path: join(OUT, '01-picker.png') });

    await page.selectOption('dialog.settings #lang', 'ko');
    // Test voice speaks the chosen language.
    await page.locator('.set-tab', { hasText: 'Drive' }).click();
    await page.evaluate(() => (window.__spoken = []));
    await page.locator('dialog.settings button', { hasText: 'Test voice' }).click();
    await page.waitForFunction(() => window.__spoken.length > 0, null, { timeout: 8000 }).catch(() => {});
    const sample = await page.evaluate(() => ({ said: window.__spoken.join(' | '), lang: window.__langs.at(-1) }));
    check('Test voice speaks Korean with a Korean voice', /300미터 앞에서 Kuala Lumpur 방면 왼쪽으로 가세요/.test(sample.said) && sample.lang === 'ko-KR', sample);

    await page.locator('dialog.settings button', { hasText: 'Save' }).click();
    await page.waitForFunction(() => document.querySelector('#q')?.placeholder === '장소 검색', null, { timeout: 8000 }).catch(() => {});
    const after = await page.evaluate(() => ({ placeholder: document.querySelector('#q').placeholder, saved: JSON.parse(localStorage.getItem('junctionnav.settings.v1')).lang }));
    check('saving switches the screens to Korean and keeps the choice', after.placeholder === '장소 검색' && after.saved === 'ko', after);
    await page.screenshot({ path: join(OUT, '02-korean.png') });
    check('no page errors in the picker', errors.length === 0, errors.slice(0, 3));
    await ctx.close();
  }

  /* ---------------------------------------------------------------- a language this version does not have */
  {
    const { ctx, page, errors } = await open(browser, { lang: 'xx' }, { demo: false });
    const lang = await page.evaluate(() => window.__app.settings.lang);
    check('a saved language this version does not know falls back to English', lang === 'en', lang);
    check('no page errors with an unknown language', errors.length === 0, errors.slice(0, 3));
    await ctx.close();
  }

  /* ---------------------------------------------------------------- the demo drive in each language */
  for (const [lang, looks] of Object.entries(LOOKS)) {
    const { ctx, page, errors } = await open(browser, { lang });
    await page.waitForFunction(() => window.__spoken.filter((t) => t).length >= 2, null, { timeout: 30_000 }).catch(() => {});
    await sleep(500);
    const st = await page.evaluate(() => ({
      said: window.__spoken.filter((t) => t),
      voice: window.__langs.at(-1),
      action: document.querySelector('.b-action')?.textContent ?? '',
      search: document.querySelector('#q')?.placeholder ?? '',
      speech: window.__app.L ? null : null,
    }));
    const said = st.said.slice(0, 4);
    check(`${lang}: the drive is spoken in the language`, said.length >= 2 && said.every((t) => looks.test(t)) && !said.some((t) => ENGLISH.test(t)), said);
    check(`${lang}: the next turn on the banner is in the language`, looks.test(st.action) && !ENGLISH.test(st.action), st.action);
    check(`${lang}: spoken with the language's voice`, typeof st.voice === 'string' && st.voice.toLowerCase().startsWith(lang === 'zh-TW' ? 'zh-tw' : lang === 'zh' ? 'zh-cn' : lang.toLowerCase()), st.voice);
    if (lang === 'zh-TW' || lang === 'th' || lang === 'de') await page.screenshot({ path: join(OUT, `03-drive-${lang}.png`) });
    check(`${lang}: no page errors`, errors.length === 0, errors.slice(0, 3));
    await ctx.close();
  }

  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(failed.length ? `${failed.length} of ${results.length} failed` : `all ${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})();
