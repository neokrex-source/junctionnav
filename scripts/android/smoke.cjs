#!/usr/bin/env node
// Installs the Android app on a running emulator, drives its WebView with Playwright and writes
// screenshots plus report.json to <out dir>. Fails when something the app needs is missing in
// the Android WebView: offline map storage, Android's voice, keeping the screen on, WebGL.
// Usage (needs adb and an emulator): node scripts/android/smoke.cjs <app-debug.apk> <out dir> [version]
const { _android } = require('playwright');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const [apk, out, version = ''] = process.argv.slice(2);
const PKG = 'io.github.neokrexsource.junctionnav';
const KL = [101.6869, 3.1478];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const adb = (...args) => {
  try {
    return execFileSync('adb', args, { encoding: 'utf8', timeout: 120_000 }).trim();
  } catch (e) {
    // Everything adb said, and how it ended (a code, or a signal when it was stopped).
    const said = [e.stderr, e.stdout].map((x) => String(x ?? '').trim()).filter(Boolean).join(' | ');
    throw new Error(`adb ${args.join(' ')} failed (${e.signal ? `signal ${e.signal}` : `exit ${e.status}`})${said ? `: ${said.slice(0, 400)}` : ''}`);
  }
};

/**
 * What the phone looked like when the app's page went away or adb failed: whether the emulator is
 * still connected, whether the app is still running, and the crash, memory and WebView lines of
 * the Android log. The check that failed gets it in the report (info.diag) and the log.
 */
function deviceDiag(why) {
  const run = (...args) => {
    try {
      return execFileSync('adb', args, { encoding: 'utf8', timeout: 30_000 }).trim();
    } catch (e) {
      return `(failed: ${e.signal ?? e.status} ${String(e.stderr ?? '').trim().slice(0, 200)})`;
    }
  };
  const log = run('logcat', '-d', '-t', '1500');
  const lines = log
    .split('\n')
    .filter((l) => /FATAL|AndroidRuntime|Fatal signal|lowmemorykiller|lmkd|Low on memory|onRenderProcessGone|Render process|crash|has died|ANR in|Killing .*junctionnav|junctionnav.*(died|killed)|OutOfMemory|cr_AwContents|chromium.*(Renderer|renderer)/i.test(l))
    .slice(-60);
  return {
    why: String(why).slice(0, 300),
    at: new Date().toISOString(),
    devices: run('devices', '-l'),
    state: run('get-state'),
    appPid: run('shell', 'pidof', PKG),
    memory: run('shell', 'cat', '/proc/meminfo').split('\n').slice(0, 4).join('; '),
    log: lines,
    // The app's own lines and the system's about its activity: shows a screen rebuilt or relaunched.
    appLog: log
      .split('\n')
      .filter((l) => /junctionnav|ActivityTaskManager|cr_AwContents|cr_WebView|chromium/i.test(l))
      .slice(-40),
    activities: run('shell', 'dumpsys', 'activity', 'activities')
      .split('\n')
      .filter((l) => l.includes('junctionnav'))
      .slice(0, 12)
      .map((l) => l.trim()),
  };
}

/** Set when the app's page closes: what is there afterwards (see the 'close' listener). */
let afterClose = null;

/**
 * An MP4 with its index (moov) moved to the end, as a phone's camera writes it: the chunk offsets
 * (stco, co64) moved back by the index's size. For checking that the app puts it first again.
 */
function indexLast(b) {
  const boxes = (buf, start, end) => {
    const out = [];
    for (let at = start; at < end; ) {
      let size = buf.readUInt32BE(at);
      let head = 8;
      const type = buf.toString('latin1', at + 4, at + 8);
      if (size === 1) {
        size = Number(buf.readBigUInt64BE(at + 8));
        head = 16;
      } else if (size === 0) size = end - at;
      out.push({ type, at, size, head });
      at += size;
    }
    return out;
  };
  const top = boxes(b, 0, b.length);
  const moov = top.find((x) => x.type === 'moov');
  const mdat = top.findIndex((x) => x.type === 'mdat');
  if (!moov || top.indexOf(moov) > mdat) throw new Error(`not index-first: ${top.map((x) => x.type).join(',')}`);
  const idx = Buffer.from(b.subarray(moov.at, moov.at + moov.size));
  const walk = (start, end) => {
    for (const x of boxes(idx, start, end)) {
      if (['moov', 'trak', 'mdia', 'minf', 'stbl'].includes(x.type)) walk(x.at + x.head, x.at + x.size);
      else if (x.type === 'stco' || x.type === 'co64') {
        const n = idx.readUInt32BE(x.at + x.head + 4);
        for (let k = 0; k < n; k++) {
          if (x.type === 'stco') {
            const p = x.at + x.head + 8 + 4 * k;
            idx.writeUInt32BE(idx.readUInt32BE(p) - moov.size, p);
          } else {
            const p = x.at + x.head + 8 + 8 * k;
            idx.writeBigUInt64BE(idx.readBigUInt64BE(p) - BigInt(moov.size), p);
          }
        }
      }
    }
  };
  walk(moov.head, moov.size);
  return Buffer.concat([...top.filter((x) => x !== moov).map((x) => b.subarray(x.at, x.at + x.size)), idx]);
}

const report = { version, checks: {}, info: {}, problems: [] };
const save = () => fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const check = (name, ok, detail) => {
    report.checks[name] = { ok: !!ok, ...(detail !== undefined ? { detail } : {}) };
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail !== undefined ? `: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`);
    // The app's page gone, or adb failing: what the phone looked like then.
    if (!ok && /has been closed|Target closed|adb .*failed|Command failed: adb/i.test(typeof detail === 'string' ? detail : JSON.stringify(detail ?? ''))) {
      const d = deviceDiag(name);
      (report.info.diag ??= []).push(d);
      report.checks[name].diag = d;
      console.log(`diag ${name}: ${JSON.stringify(d)}`);
    }
  };
  const [device] = await _android.devices();
  if (!device) throw new Error('No Android device or emulator found');
  report.info.device = `${device.model()} (${device.serial()})`;
  const shot = async (name) => device.screenshot({ path: path.join(out, `${name}.png`) });
  // The emulator runs slowly, and its own apps (launcher, Messages) sometimes stop answering; the
  // "isn't responding" dialog then takes the back key meant for JunctionNav. Ask Android not to
  // show those, and before each back press tap "Wait" on any that still appears.
  for (const cmd of ['settings put global hide_error_dialogs 1', 'settings put secure anr_show_background 0', 'pm disable-user --user 0 com.google.android.apps.messaging']) {
    await device.shell(cmd).catch(() => {});
  }
  const pressBack = async () => {
    for (let i = 0; i < 3; i++) {
      const focus = (await device.shell('dumpsys window | grep -m1 mCurrentFocus')).toString();
      if (!/Not Responding|isn't responding|Application Error/i.test(focus)) break;
      report.problems.push(`system dialog in the way: ${focus.trim().slice(0, 160)}`);
      const wait = await device.wait({ text: 'Wait' }, { timeout: 2000 }).then(() => true, () => false);
      if (wait) await device.tap({ text: 'Wait' }).catch(() => {});
      else await device.shell('am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS').catch(() => {});
      await sleep(800);
    }
    await device.shell('input keyevent KEYCODE_BACK');
  };

  await device.installApk(fs.readFileSync(apk));
  // As if the user tapped "Allow" on the location prompt, and a GPS fix in Kuala Lumpur.
  await device.shell(`pm grant ${PKG} android.permission.ACCESS_FINE_LOCATION`);
  await device.shell(`pm grant ${PKG} android.permission.ACCESS_COARSE_LOCATION`);
  try {
    adb('emu', 'geo', 'fix', String(KL[0]), String(KL[1]));
  } catch (e) {
    report.problems.push(`geo fix: ${e.message}`);
  }
  report.info.webviewPackage = (await device.shell('dumpsys webviewupdate | grep -m1 "Current WebView package"')).toString().trim();
  await device.shell(`am start -W -n ${PKG}/.MainActivity`);
  await sleep(1500);
  await shot('0-launch');

  const webview = await device.webView({ pkg: PKG }, { timeout: 90_000 });
  const page = await webview.page();
  page.on('pageerror', (e) => report.problems.push(`page error: ${e.message}`));
  page.on('console', (m) => {
    const t = m.text();
    if (m.type() === 'error' || /^\[(map|offline|sw|voice|terrain|traffic)\]/.test(t)) report.problems.push(`console ${m.type()}: ${t.slice(0, 300)}`);
  });
  report.info.start = { pid: execFileSync('adb', ['shell', 'pidof', PKG], { encoding: 'utf8' }).trim(), timeOrigin: await page.evaluate(() => performance.timeOrigin) };
  page.on('close', () => {
    const at = new Date().toISOString();
    report.problems.push(`the app's page closed at ${at}`);
    const diag = deviceDiag('page closed');
    report.info.pageClosed = { at, diag };
    console.log(`page closed: ${JSON.stringify(diag)}`);
    // Was the page started again (a new start time: the screen rebuilt, or a new process if the
    // pid differs) or is the same page still there (only the connection to it dropped)?
    afterClose = (async () => {
      for (let t = 0; t < 25; t++) {
        for (const w of device.webViews().filter((x) => x.pkg() === PKG).reverse()) {
          try {
            const p = await w.page();
            const seen = await p.evaluate(() => ({ timeOrigin: performance.timeOrigin, href: location.href, view: window.__app?.view ?? null, place: window.__app?.place?.name ?? null }));
            report.info.pageClosed.after = { t, pid: execFileSync('adb', ['shell', 'pidof', PKG], { encoding: 'utf8' }).trim(), samePage: seen.timeOrigin === report.info.start.timeOrigin, ...seen };
            return;
          } catch {
            /* that one is gone; try the next */
          }
        }
        await sleep(1000);
      }
      report.info.pageClosed.after = { error: 'no page of the app came back within 25 s' };
    })().catch((e) => {
      report.info.pageClosed.after = { error: String(e?.message ?? e).slice(0, 300) };
    });
  });
  await page.waitForSelector('.auth:not([hidden])', { timeout: 60_000 });
  await sleep(800);
  await shot('1-sign-in');

  // What the app relies on, inside this WebView.
  const env = await page.evaluate(async () => {
    const cap = window.Capacitor;
    const r = {
      ua: navigator.userAgent,
      platform: cap?.getPlatform?.(),
      native: cap?.isNativePlatform?.() ?? false,
      plugins: ['TextToSpeech', 'KeepAwake', 'App', 'SystemBars'].map((p) => [p, !!cap?.isPluginAvailable?.(p)]),
      webgl2: !!document.createElement('canvas').getContext('webgl2'),
      speechSynthesisInWebView: 'speechSynthesis' in window,
      online: navigator.onLine,
    };
    // Offline maps storage: write and read back a small file the way the pack download does.
    try {
      const root = await navigator.storage.getDirectory();
      const fh = await root.getFileHandle('smoke.txt', { create: true });
      const w = await fh.createWritable({ keepExistingData: false });
      await w.write('junction');
      await w.close();
      r.opfs = (await (await fh.getFile()).text()) === 'junction';
      await root.removeEntry('smoke.txt');
    } catch (e) {
      r.opfs = false;
      r.opfsError = String(e);
    }
    r.gunzip = typeof DecompressionStream === 'function';
    return r;
  });
  report.info.userAgent = env.ua;
  check('runs as the Android app', env.native && env.platform === 'android', env.platform);
  for (const [p, ok] of env.plugins) check(`plugin ${p}`, ok);
  check('WebGL 2 (map and 3D views)', env.webgl2);
  check('offline map storage (write and read a file)', env.opfs, env.opfsError);
  check('decompression for the offline pack', env.gunzip);

  // Sign up with a local account, as a first-time user would.
  await page.click('#auth-tab-signup');
  await page.fill('#auth-name', 'Anuar');
  await page.fill('#auth-email', 'android@example.com');
  await page.fill('#auth-password', 'Junction2026');
  await page.click('.auth-submit');
  await page.waitForSelector('.auth', { state: 'hidden', timeout: 30_000 });
  await page.waitForFunction(() => window.__app, null, { timeout: 30_000 });
  // The first map tiles: on the emulator's network they can take twenty seconds or so.
  await page.waitForFunction(() => window.__app.map.tilesOk > 0 || window.__app.map.styleFailed, null, { timeout: 40_000 }).catch(() => {});
  await sleep(1500);
  await shot('2-map');
  // The online map: which style is up, whether its tiles arrive, and a direct look at the tile server.
  const map = await page.evaluate(async () => {
    const m = window.__app.map;
    const st = m.currentStyle;
    const r = {
      style: typeof st === 'string' ? st : Object.keys(st?.sources ?? {}).join(','),
      tilesOk: m.tilesOk,
      tileErrors: m.tileErrors,
      lastError: m.lastError ? String(m.lastError).slice(0, 300) : null,
      fellBack: m.styleFailed,
      canvas: [m.map.getCanvas().width, m.map.getCanvas().height],
    };
    for (const u of ['https://tiles.openfreemap.org/planet', 'https://tiles.openfreemap.org/fonts/Noto%20Sans%20Regular/0-255.pbf']) {
      try {
        const res = await fetch(u, { cache: 'no-store' });
        r[u.split('/').slice(3, 5).join('/')] = `${res.status} ${res.headers.get('content-type')}`;
      } catch (e) {
        r[u.split('/').slice(3, 5).join('/')] = String(e);
      }
    }
    return r;
  });
  report.info.map = map;
  check('online map tiles load (no fallback)', map.tilesOk > 0 && !map.fellBack, map);
  if (!(map.tilesOk > 0 && !map.fellBack)) {
    // Back to the usual map with the fallback switched off, watching every tile's state, to tell
    // a slow start from tiles that never finish.
    report.info.mapRetry = await page.evaluate(async () => {
      const a = window.__app;
      const m = a.map;
      const fails = [];
      m.fail = (r) => fails.push(String(r));
      const errors = [];
      m.map.on('error', (e) => errors.push(String(e?.error?.message ?? e).slice(0, 200)));
      a.refreshMapSource(true);
      const states = () => {
        const out = {};
        for (const [id, tm] of Object.entries(m.map.style?.tileManagers ?? {})) {
          const tiles = tm._inViewTiles?.getAllTiles?.() ?? [];
          if (tiles.length) out[id] = tiles.reduce((acc, t) => ((acc[t.state] = (acc[t.state] || 0) + 1), acc), {});
        }
        return out;
      };
      const t0 = performance.now();
      const samples = [];
      let first = null;
      while (performance.now() - t0 < 90_000) {
        await new Promise((r) => setTimeout(r, 3000));
        const t = Math.round((performance.now() - t0) / 1000);
        samples.push(`${t}s ok=${m.tilesOk} ${JSON.stringify(states())}`);
        if (m.tilesOk > 0 && first == null) first = t;
        if (m.tilesOk > 8) break;
      }
      const res = performance
        .getEntriesByType('resource')
        .filter((e) => /openfreemap/.test(e.name))
        .slice(-12)
        .map((e) => `${e.name.split('/').slice(3).join('/').slice(0, 80)} ${Math.round(e.duration)}ms`);
      return { firstTileAfter: first, samples, fails, errors: errors.slice(0, 8), resources: res, style: typeof m.currentStyle === 'string' ? m.currentStyle : Object.keys(m.currentStyle.sources).join(',') };
    });
    console.log('map retry', JSON.stringify(report.info.mapRetry));
    await shot('2b-map-retry');
  }

  // The offline map for where you are: with the fix in Kuala Lumpur the app starts the Peninsular
  // Malaysia download by itself on Wi-Fi, or offers it on mobile data. The check then stops it.
  const auto = await page.evaluate(async () => {
    const a = window.__app;
    const seen = () => {
      const card = document.querySelector('.offline-ask');
      return {
        jobs: [...a.offline.jobs.entries()].map(([id, j]) => [id, j.status]),
        card: !!card && !card.hidden,
        text: card?.textContent ?? '',
        connection: navigator.connection?.type ?? null,
        position: a.myPos ?? null,
        answers: localStorage.getItem('junctionnav.offline.auto'),
      };
    };
    const t0 = Date.now();
    let s = seen();
    while (Date.now() - t0 < 60_000 && !s.jobs.length && !s.card) {
      await new Promise((r) => setTimeout(r, 1000));
      s = seen();
    }
    a.settings.offlineAuto = false;
    for (const [id] of s.jobs) await a.offline.cancel(id).catch(() => {});
    const card = document.querySelector('.offline-ask');
    if (card) card.hidden = true;
    return s;
  });
  report.info.offlineAuto = auto;
  check('the offline map for Kuala Lumpur downloads by itself on Wi-Fi, or is offered on mobile data', auto.jobs.some(([id]) => id === 'peninsular-my') || /Peninsular Malaysia/.test(auto.text), auto);

  // Settings, scrolled to the offline maps, then the Android back button closes it.
  await page.click('button[aria-label="Settings"]');
  await page.click('dialog.settings [role="tab"][data-tab="offline"]');
  await page.waitForSelector('dialog.settings .off');
  await page.$eval('dialog.settings .off', (el) => el.scrollIntoView({ block: 'center' }));
  await sleep(2500);
  await shot('3-settings-offline');
  await pressBack();
  await sleep(1200);
  const closed = await page.evaluate(() => !document.querySelector('dialog[open]'));
  check('back button closes Settings', closed);

  const app = await page.evaluate(async () => {
    const a = window.__app;
    const cap = window.Capacitor;
    // Native plugin calls the way Capacitor's own proxies make them, with a time limit.
    const call = (plugin, method, options = {}) =>
      Promise.race([
        cap.Plugins?.[plugin]?.[method] ? cap.Plugins[plugin][method](options) : cap.nativePromise(plugin, method, options),
        new Promise((_, no) => setTimeout(() => no(new Error(`${plugin}.${method} did not answer`)), 15_000)),
      ]);
    const T = { getSupportedLanguages: () => call('TextToSpeech', 'getSupportedLanguages'), speak: (o) => call('TextToSpeech', 'speak', o) };
    const K = { keepAwake: () => call('KeepAwake', 'keepAwake'), isKeptAwake: () => call('KeepAwake', 'isKeptAwake'), allowSleep: () => call('KeepAwake', 'allowSleep') };
    const r = { packUrl: a.offline.manifestUrl, packSupported: a.offline.supported };
    try {
      const res = await fetch(a.offline.manifestUrl, { cache: 'no-store' });
      const m = res.ok ? await res.json() : null;
      r.pack = m ? { name: m.name, files: m.files.map((f) => f.name) } : `HTTP ${res.status}`;
    } catch (e) {
      r.pack = String(e);
    }
    try {
      r.ttsLanguages = (await T.getSupportedLanguages()).languages.length;
      await T.speak({ text: 'Keep right toward Kuala Lumpur', lang: 'en-GB' });
      r.ttsSpoke = true;
    } catch (e) {
      r.ttsError = String(e?.message ?? e);
    }
    try {
      await K.keepAwake();
      r.keptAwake = (await K.isKeptAwake()).isKeptAwake;
      await K.allowSleep();
    } catch (e) {
      r.keepAwakeError = String(e?.message ?? e);
    }
    // Traffic news (no key): the feed the Traffic news workflow publishes.
    try {
      const busy = !!a.traffic.newsReq;
      const t0 = Date.now();
      await a.traffic.refreshNews(true);
      r.trafficNews = { url: a.traffic.o?.newsUrl?.() ?? null, items: a.traffic.news.length, updated: a.traffic.newsUpdated, busyBefore: busy, ms: Date.now() - t0 };
      if (!a.traffic.newsUpdated && r.trafficNews.url) {
        // No news: does the feed answer the page at all, and how?
        const t1 = Date.now();
        r.trafficNews.probe = await fetch(`${r.trafficNews.url}?probe=${t1}`, { cache: 'no-store', signal: AbortSignal.timeout(20_000) })
          .then(async (res) => ({ status: res.status, bytes: (await res.text()).length, ms: Date.now() - t1 }))
          .catch((e) => ({ error: String(e), ms: Date.now() - t1 }));
      }
    } catch (e) {
      r.trafficNews = String(e);
    }
    r.trafficButton = !!document.querySelector('#btn-traffic');
    r.position = await new Promise((res) =>
      navigator.geolocation.getCurrentPosition(
        (p) => res([p.coords.longitude, p.coords.latitude]),
        (e) => res(`error ${e.code}: ${e.message}`),
        { enableHighAccuracy: true, timeout: 20_000 },
      ),
    );
    return r;
  });
  report.info.app = app;
  check('offline maps can be downloaded from the site', app.packSupported && typeof app.pack === 'object', app.pack);
  check('keeps the screen on', app.keptAwake === true, app.keepAwakeError);
  // The emulator image may have no voice installed; the plugin answering is what the app needs.
  check("Android's voice answers", app.ttsSpoke || /not available|no engine|language/i.test(app.ttsError ?? ''), app.ttsSpoke ? `${app.ttsLanguages} languages` : app.ttsError);
  check('GPS position reaches the app', Array.isArray(app.position), app.position);
  // The feed may be empty in a quiet hour; that it answers is what counts.
  check('traffic news feed answers', app.trafficButton && typeof app.trafficNews === 'object' && !!app.trafficNews.updated, app.trafficNews);

  // Places around you: the real data from the site, into the app's own storage and its worker.
  try {
    const t0 = Date.now();
    const pl = await page.evaluate(async () => {
      const svc = window.__app.placesSvc;
      const st = await svc.update(false, true);
      const hits = await svc.client.search('mcdonald', [101.6869, 3.139], 3).catch(() => []);
      return { count: st?.count ?? 0, cells: st?.cells, mb: st ? +(st.bytes / 1048576).toFixed(1) : 0, area: st?.area, status: svc.status, search: hits.map((h) => h.name) };
    });
    report.info.places = { ...pl, seconds: Math.round((Date.now() - t0) / 1000) };
    check('places around you download from the site', pl.count > 1000 && pl.search.length > 0, report.info.places);
  } catch (e) {
    check('places around you download from the site', false, String(e?.message ?? e).slice(0, 300));
  }

  // Search: a Google Maps share link, followed by the app itself (a web page cannot), and a rough
  // address placed by the places around you. Real share links of places in Kuala Lumpur; one is enough.
  try {
    const sr = await page.evaluate(async () => {
      const links = ['https://maps.app.goo.gl/jp5v5NVdPH9gjGpD9', 'https://maps.app.goo.gl/9JuMioce8MazLrfE6', 'https://maps.app.goo.gl/rt3kgFSsZXm5NvnD9'];
      const links_out = [];
      for (const l of links) {
        try {
          const r = await window.__app.smart.search(`Look at this place ${l}`, null, 'en');
          links_out.push({ l, name: r[0]?.name, sub: r[0]?.sub, at: r[0]?.lngLat, kind: r[0]?.kind });
        } catch (e) {
          links_out.push({ l, error: String(e?.message ?? e) });
        }
      }
      const area = await window.__app.placesSvc.client.area('Jalan Bukit Bintang', '55100', 'Kuala Lumpur').catch((e) => String(e));
      return { links: links_out, area };
    });
    report.info.search = sr;
    const nearKL = (p) => Array.isArray(p) && Math.abs(p[0] - 101.69) < 0.4 && Math.abs(p[1] - 3.14) < 0.4;
    check('a Google Maps share link opens in search', sr.links.some((x) => x.kind === 'coords' && nearKL(x.at)), sr.links);
    check('a rough address finds its street from the places around you', Array.isArray(sr.area) && sr.area.some((a) => a.by === 'street' && nearKL([a.lon, a.lat])), sr.area);
  } catch (e) {
    check('a Google Maps share link opens in search', false, String(e?.message ?? e).slice(0, 300));
  }

  // A named place's share link (maps.app.goo.gl/…?g_st=iw) leads to its name and address and
  // Google's id for it, with no coordinates (maps.google.com/?q=Name,+Address&ftid=0x…:0x…), and the
  // page Google sends for it has none either. The app opens it in a hidden browser page, where
  // Google Maps' scripts find the place and move to its full link. Checked on public landmarks:
  // Chinatown's link in that form (its id from its full link, whose exact pin is the answer), and
  // a link with only a name and address.
  try {
    const pg = await page.evaluate(async () => {
      const a = window.__app;
      const out = {};
      try {
        const long = await a.smart.o.resolveLink('https://maps.app.goo.gl/9JuMioce8MazLrfE6');
        const pin = long.match(/!3d(-?[\d.]+)!4d(-?[\d.]+)/);
        const id = long.match(/!1s(0x[0-9a-f]+:0x[0-9a-f]+)/i);
        out.truth = pin ? [Number(pin[2]), Number(pin[1])] : null;
        if (id) {
          out.shared = `https://maps.google.com/?q=Chinatown+Kuala+Lumpur,+Kuala+Lumpur+City+Centre,+Kuala+Lumpur&ftid=${id[1]}&entry=gps&g_st=iw`;
          const t0 = performance.now();
          out.moved = await a.smart.o.findPlace(out.shared, 30000).catch((e) => `failed: ${String(e?.message ?? e)}`);
          out.findMs = Math.round(performance.now() - t0);
          const r = await a.smart.search(out.shared, null, 'en');
          out.sharedResult = r.slice(0, 2).map((x) => ({ name: x.name, sub: x.sub, at: x.lngLat, kind: x.kind }));
        }
      } catch (e) {
        out.sharedError = String(e?.message ?? e).slice(0, 200);
      }
      const named = 'https://maps.google.com/?q=Petronas+Twin+Towers,+Kuala+Lumpur+City+Centre,+50088+Kuala+Lumpur';
      const t1 = performance.now();
      const r = await a.smart.search(named, [101.6869, 3.1478], 'en').catch((e) => [{ name: String(e), lngLat: [NaN, NaN] }]);
      out.namedMs = Math.round(performance.now() - t1);
      out.namedResult = r.slice(0, 2).map((x) => ({ name: x.name, sub: x.sub, at: x.lngLat, kind: x.kind }));
      return out;
    });
    report.info.mapsPages = pg;
    const metres = (a, b) => {
      const k = Math.PI / 180;
      const x = (b[0] - a[0]) * k * Math.cos(((a[1] + b[1]) / 2) * k);
      const y = (b[1] - a[1]) * k;
      return Math.round(Math.hypot(x, y) * 6371000);
    };
    console.log('maps pages', JSON.stringify(pg).slice(0, 2000));
    const got = pg.sharedResult?.[0];
    check(
      "a named place's share link (name, address and Google's id, no coordinates) gets the place's exact coordinates from Google Maps",
      !!pg.truth && got?.kind === 'coords' && Array.isArray(got.at) && metres(got.at, pg.truth) < 30,
      { got, truth: pg.truth, off: got?.at && pg.truth ? metres(got.at, pg.truth) : null, moved: pg.moved, ms: pg.findMs, error: pg.sharedError },
    );
    const twin = [101.71165, 3.15785];
    const top = pg.namedResult?.[0];
    check(
      'a link with only a name and address finds the place (Google Maps, or the name searched near you)',
      Array.isArray(top?.at) && Number.isFinite(top.at[0]) && metres(top.at, twin) < 1500,
      { top, off: top?.at && Number.isFinite(top.at[0]) ? metres(top.at, twin) : null, ms: pg.namedMs },
    );
  } catch (e) {
    check("a named place's share link (name, address and Google's id, no coordinates) gets the place's exact coordinates from Google Maps", false, String(e?.message ?? e).slice(0, 300));
  }

  // Sharing into the app: a Google Maps link sent from another app (Android's Share), and another
  // app's geo: link ("show on a map"). The place's card opens, to go there.
  try {
    const placeShown = (name, at) =>
      page
        .waitForFunction(
          ([name, at]) => {
            const a = window.__app;
            const p = a.view === 'place' ? a.place : null;
            return !!p && (!name || p.name === name) && Math.abs(p.lngLat[0] - at[0]) < 1e-4 && Math.abs(p.lngLat[1] - at[1]) < 1e-4;
          },
          [name, at],
          { timeout: 20_000 },
        )
        .then(() => true, () => false);
    const text = 'Suria KLCC https://www.google.com/maps/place/Suria+KLCC/@3.1579,101.7119,17z/data=!3m1!4b1!4m6!3m5!1s0x31cc37d12d669c1f:0xe4a4c8b7a0f3c6b9!8m2!3d3.1578797!4d101.7122917';
    await device.shell(`am start -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT '${text}' -n ${PKG}/.MainActivity`);
    const sent = await placeShown('Suria KLCC', [101.7122917, 3.1578797]);
    await sleep(800);
    await shot('3b-shared-place');
    check('a Google Maps link shared into the app opens its place', sent, await page.evaluate(() => ({ view: window.__app.view, place: window.__app.place && { name: window.__app.place.name, at: window.__app.place.lngLat } })));
    await device.shell(`am start -a android.intent.action.VIEW -d 'geo:0,0?q=3.1478,101.6869(Merdeka 118)' -n ${PKG}/.MainActivity`);
    const geo = await placeShown(null, [101.6869, 3.1478]);
    check("another app's geo: link opens its place", geo, await page.evaluate(() => ({ view: window.__app.view, place: window.__app.place && { name: window.__app.place.name, at: window.__app.place.lngLat } })));
    await page.evaluate(() => window.__app.setView('browse'));
  } catch (e) {
    check('a Google Maps link shared into the app opens its place', false, String(e?.message ?? e).slice(0, 300));
  }

  // Google Maps links tapped anywhere: Android opens them in the one app chosen for their address,
  // and only one app can have an address. Settings, App shows where they open. The check goes
  // through what the user does in Android's Settings (here with pm): JunctionNav chosen first, while
  // Google Maps still holds the links; then Google Maps lets go (Open supported links off). A
  // Google Maps link tapped without naming an app then opens here, and a place's own Google Maps
  // button still goes to Google Maps.
  try {
    const GMAPS = 'com.google.android.apps.maps';
    const linkState = () => page.evaluate(() => window.Capacitor.Plugins.MapsLinks.state());
    const settingsText = async () => {
      await page.evaluate(() => void window.__app.editSettings());
      await page.waitForSelector('dialog.settings[open]', { timeout: 10_000 });
      await page.locator('.set-tab', { hasText: 'App' }).click();
      await page.waitForSelector('dialog.settings[open] #maps-links-state', { timeout: 10_000 });
      await page.waitForFunction(() => !/Checking/.test(document.querySelector('#maps-links-state')?.textContent ?? 'Checking'), null, { timeout: 10_000 }).catch(() => {});
      const t = await page.evaluate(() => document.querySelector('#maps-links-state')?.textContent ?? '');
      return t;
    };
    const closeSettings = () => page.evaluate(() => document.querySelector('dialog.settings')?.close());
    const focus = async () => (await device.shell('dumpsys window | grep -m1 mCurrentFocus')).toString().trim();
    const tap = () => device.shell(`am start -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d 'https://maps.google.com/?q=3.1390,101.6869'`);
    await page.evaluate(() => {
      const a = window.__app;
      window.__appUrls = [];
      const orig = a.onAppUrl.bind(a);
      a.onAppUrl = (u) => (window.__appUrls.push(u), orig(u));
    });
    const hosts = ['maps.app.goo.gl', 'maps.google.com', 'www.google.com', 'google.com', 'goo.gl'];
    const steps = {};
    steps.before = { state: await linkState(), shown: await settingsText() };
    await closeSettings();
    check('Settings shows where Google Maps links open', /Google Maps links open in (Google Maps|the browser)\./.test(steps.before.shown), steps.before);
    // JunctionNav chosen while Google Maps still holds the links: they still go to Google Maps.
    steps.select = (await device.shell(`pm set-app-links-user-selection --user cur --package ${PKG} true ${hosts.join(' ')}`)).toString().trim();
    steps.chosen = { state: await linkState(), shown: await settingsText() };
    await closeSettings();
    await tap();
    await sleep(3000);
    steps.chosen.tapped = { focus: await focus(), urls: await page.evaluate(() => window.__appUrls.slice()) };
    await device.shell(`am start -n ${PKG}/.MainActivity`);
    await sleep(1500);
    // Google Maps lets go (its Open supported links off), as Settings says to.
    steps.letGo = (await device.shell(`pm set-app-links-allowed --user cur --package ${GMAPS} false`)).toString().trim();
    steps.after = { state: await linkState(), shown: await settingsText() };
    await shot('3c-settings-google-links');
    await closeSettings();
    report.info.mapsLinks = steps;
    console.log('maps links', JSON.stringify(steps).slice(0, 2500));
    // The long links' addresses; maps.app.goo.gl (share links) is reported for what Android does with it.
    const long = ['maps.google.com', 'www.google.com', 'google.com', 'goo.gl'];
    check(
      'with Google Maps let go and JunctionNav chosen, Google Maps links open in JunctionNav, and Settings says so',
      long.every((x) => steps.after.state.opens?.[x] === 'self') && /^✓ Google Maps links open in JunctionNav/.test(steps.after.shown),
      { shown: steps.after.shown, opens: steps.after.state.opens, apps: steps.after.state.apps },
    );
    // A Google Maps link tapped elsewhere (no app named): Android opens it here.
    await page.evaluate(() => {
      window.__app.setView('browse');
      window.__appUrls = [];
    });
    await tap();
    const tapped = await page
      .waitForFunction(() => window.__app.view === 'place' && Math.abs(window.__app.place.lngLat[1] - 3.139) < 1e-6 && Math.abs(window.__app.place.lngLat[0] - 101.6869) < 1e-6, null, { timeout: 20_000 })
      .then(() => true, () => false);
    await sleep(800);
    await shot('3d-tapped-google-link');
    check('a Google Maps link tapped elsewhere opens in JunctionNav, once chosen', tapped, await page.evaluate(() => ({ urls: window.__appUrls, view: window.__app.view, at: window.__app.place?.lngLat })));
    // The place's Google Maps button: Google Maps (or the browser), not back into JunctionNav.
    const n = await page.evaluate(() => window.__appUrls.length);
    // Tapped as a finger would: the place card's own Google Maps button (the one on screen).
    const clicked = tapped
      ? await page.evaluate(() => {
          const b = [...document.querySelectorAll('a.pill')].find((a) => /Google Maps/.test(a.textContent ?? '') && a.offsetParent);
          b?.scrollIntoView({ block: 'center' });
          b?.click();
          return !!b;
        })
      : false;
    if (clicked) {
      await sleep(3000);
      const f = await focus();
      report.info.googleButtonFocus = f;
      await device.shell(`am start -n ${PKG}/.MainActivity`);
      await sleep(2000);
      const back = await page.evaluate((n) => window.__appUrls.slice(n), n);
      check("a place's Google Maps button opens Google Maps, not JunctionNav again", back.length === 0 && !f.includes(PKG), { back, focus: f });
    } else check("a place's Google Maps button opens Google Maps, not JunctionNav again", false, 'no place card with a Google Maps button');
    // A share link (maps.app.goo.gl) tapped elsewhere: Google Play services holds that address; it
    // looks the link up and opens where it leads, a google.com/maps link, which comes here.
    await page.evaluate(() => {
      window.__app.setView('browse');
      window.__appUrls = [];
    });
    await device.shell(`am start -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d 'https://maps.app.goo.gl/9JuMioce8MazLrfE6'`);
    const viaShare = await page
      .waitForFunction(() => window.__app.view === 'place' && /Chinatown/.test(window.__app.place?.name ?? ''), null, { timeout: 40_000 })
      .then(() => true, () => false);
    const share = { focus: await focus(), urls: await page.evaluate(() => window.__appUrls.slice()), place: await page.evaluate(() => window.__app.place && { name: window.__app.place.name, at: window.__app.place.lngLat }) };
    report.info.mapsLinksShare = share;
    await shot('3e-tapped-share-link');
    check('a share link (maps.app.goo.gl) tapped elsewhere reaches JunctionNav, by way of Google Play services', viaShare, share);
    if (!viaShare) await device.shell(`am start -n ${PKG}/.MainActivity`);
    await sleep(1000);
    await page.evaluate(() => window.__app.setView('browse'));
  } catch (e) {
    check('a Google Maps link tapped elsewhere opens in JunctionNav, once chosen', false, String(e?.message ?? e).slice(0, 300));
  }

  // The demo drive: guidance, the radar pulse and the 3D junction view, as installed.
  await page.evaluate(() => window.__app.startDemo(true));
  await page.waitForFunction(() => window.__app.sim, null, { timeout: 30_000 });
  await page.evaluate(() => {
    const a = window.__app;
    a.sim.paused = true;
    a.sim.jumpTo(a.engine.junctions[0].s - 220); // inside the 300 m where the junction view shows
  });
  await sleep(6000);
  const jv = await page.evaluate(() => {
    const el = document.querySelector('.jv');
    return el && !el.hidden ? Math.round(el.getBoundingClientRect().height) : 0;
  });
  check('3D junction view shows on the demo drive', jv > 100, `${jv} px high`);
  await shot('4-junction-view');
  // Back while navigating sends the app to the background instead of closing it.
  report.info.beforeBack = await page.evaluate(() => ({
    view: window.__app.view,
    dialogs: [...document.querySelectorAll('dialog[open]')].map((d) => d.className || d.getAttribute('aria-label')),
    sheetOpen: !document.querySelector('.sheet')?.hidden,
    preview: !!window.__app.preview?.isOpen,
  }));
  await page.evaluate(() => {
    window.__hidden = false;
    document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && (window.__hidden = true));
  });
  await pressBack();
  // The emulator draws the map and the 3D view in software, so give the app up to 10 s.
  let top = '';
  let wentHidden = null;
  const t0 = Date.now();
  for (let i = 0; i < 20; i++) {
    await sleep(500);
    top = (await device.shell('dumpsys activity activities')).toString().match(/topResumedActivity=.*|mResumedActivity.*/)?.[0] ?? '';
    wentHidden = await page.evaluate(() => window.__hidden).catch(() => null);
    if (wentHidden === true || (top && !top.includes(PKG))) break;
  }
  report.info.backToBackgroundMs = Date.now() - t0;
  await shot('5-after-back-in-nav');
  check('back while navigating keeps the app running in the background', wentHidden === true || (top && !top.includes(PKG)), { top: top.slice(0, 140), wentHidden, before: report.info.beforeBack });
  // And it is still running: bring it back.
  await device.shell(`am start -n ${PKG}/.MainActivity`);
  await sleep(1500);
  const still = await page.evaluate(() => window.__app.view).catch((e) => String(e));
  check('still navigating when brought back', still === 'nav', still);

  // Website mode: the app downloads the latest website build, runs it in place of the built-in
  // copy with the same account and Android features, then goes back to the built-in copy.
  try {
    await page.evaluate(() => window.__app.endNav());
    await sleep(1500);
    await page.evaluate(() => {
      void window.__app.setAppMode('web');
    });
    await page.waitForFunction(() => window.__appCopy === 'web' && !!window.__app, null, { timeout: 180_000, polling: 1000 });
    await sleep(5000);
    const web = await page.evaluate(() => ({
      copy: window.__appCopy,
      mode: JSON.parse(localStorage.getItem('junctionnav.settings.v1') || '{}').appMode,
      downloaded: JSON.parse(localStorage.getItem('junctionnav.webApp') || 'null'),
      signedIn: !document.querySelector('.auth:not([hidden])'),
      plugins: ['TextToSpeech', 'KeepAwake', 'App', 'Filesystem'].filter((p) => !window.Capacitor.isPluginAvailable(p)),
      packUrl: window.__app.offline.manifestUrl,
    }));
    report.info.websiteMode = web;
    check('website mode runs the latest website build in the app', web.copy === 'web' && web.mode === 'web' && !!web.downloaded, web.downloaded);
    check('website mode keeps the account, the Android features and the offline maps address', web.signedIn && web.plugins.length === 0 && /offline\/manifest\.json$/.test(web.packUrl), web);
    await page.click('button[aria-label="Settings"]');
    await page.click('dialog.settings [role="tab"][data-tab="app"]');
    await page.waitForSelector('dialog.settings #appMode');
    await page.$eval('dialog.settings #appMode', (el) => el.scrollIntoView({ block: 'center' }));
    await sleep(1200);
    await shot('6-settings-website-mode');
    await pressBack();
    await sleep(1000);
    await page.evaluate(() => {
      void window.__app.setAppMode('built-in');
    });
    await page.waitForFunction(() => window.__appCopy === 'built-in' && !!window.__app, null, { timeout: 60_000, polling: 1000 });
    await sleep(2000);
    const builtIn = await page.evaluate(() => ({ copy: window.__appCopy, signedIn: !document.querySelector('.auth:not([hidden])') }));
    check('switches back to the built-in version', builtIn.copy === 'built-in' && builtIn.signedIn, builtIn);
  } catch (e) {
    check('website mode', false, String(e?.message ?? e).slice(0, 400));
  }

  // The drive camera, with the emulator's back camera (its virtual scene) and moving GPS fixes:
  // the space for 3 hours set aside first (really allocated, not a sparse file), recording in a
  // foreground service, each moment's position in the track, the parts served in byte ranges to
  // the player, the replay, the back button, and the space given back.
  try {
    for (const p of ['CAMERA', 'POST_NOTIFICATIONS']) await device.shell(`pm grant ${PKG} android.permission.${p}`).catch(() => {});
    await device.shell(`am start -n ${PKG}/.MainActivity`);
    await sleep(1000);
    const dc = (fn, arg) =>
      page.evaluate(
        ([fn, arg]) =>
          window.Capacitor.Plugins.DriveCam[fn](arg).then(
            (r) => ({ ok: true, r }),
            (e) => ({ ok: false, code: e.code, message: e.message, data: e.data }),
          ),
        [fn, arg ?? {}],
      );
    const dir = `/sdcard/Android/data/${PKG}/files/drivecam`;
    const reserve = async () => {
      const t = (await device.shell(`stat -c %s ${dir}/.reserve 2>/dev/null; du -k ${dir}/.reserve 2>/dev/null`)).toString().trim().split(/\s+/);
      return t.length >= 2 ? { size: Number(t[0]), allocated: Number(t[1]) * 1024 } : null;
    };
    const space = await dc('space', { quality: '480p' });
    report.info.driveCamSpace = space;
    check('drive camera: works out the space 3 hours take (480p, about 2.1 GB) and what is free', space.ok && space.r.need > 2.0e9 && space.r.need < 2.2e9 && space.r.free > 0, space.ok ? { need: space.r.need, free: space.r.free, fits: space.r.fits } : space);
    const started = await dc('start', { quality: '480p' });
    report.info.driveCamStart = started;
    await sleep(1500);
    const held = await reserve();
    check('drive camera: the space for 3 hours is set aside before recording (allocated on disk)', started.ok && started.r.reserved === true && held && held.allocated > 1.9e9, { started: started.ok ? { reserved: started.r.reserved } : started, held });
    // About 20 seconds of driving east, a fix a second.
    for (let i = 0; i < 20; i++) {
      try {
        adb('emu', 'geo', 'fix', String(KL[0] + i * 0.00014), String(KL[1]));
      } catch {
        /* the next one */
      }
      await sleep(1000);
    }
    const mid = await dc('status');
    const svc = (await device.shell(`dumpsys activity services ${PKG}/.DriveCamService`)).toString();
    report.info.driveCamService = svc.match(/isForeground=\w+.*|foregroundServiceType=\S+/g)?.slice(0, 3);
    await shot('7-drive-camera-recording');
    check('drive camera: records in a foreground service (keeps going with the screen off)', mid.ok && mid.r.recording === true && mid.r.elapsedMs > 10_000 && /isForeground=true/.test(svc), { status: mid.ok ? mid.r : mid, service: report.info.driveCamService });
    await dc('stop');
    await page.waitForFunction(() => window.Capacitor.Plugins.DriveCam.status().then((s) => !s.recording), null, { timeout: 20_000, polling: 500 }).catch(() => {});
    await sleep(800);
    const after = await reserve();
    check('drive camera: the space set aside is given back when it stops', after === null, after);
    const list = await dc('list');
    const drive = list.ok ? list.r.drives[0] : null;
    report.info.driveCamDrive = drive && { id: drive.id, durationMs: drive.durationMs, bytes: drive.bytes, segments: drive.segments.length, error: mid.r?.error };
    check('drive camera: the drive is kept, with its length and size', !!drive && drive.segments.length >= 1 && drive.bytes > 50_000 && drive.durationMs > 15_000 && drive.durationMs < 40_000, report.info.driveCamDrive ?? list);
    if (drive) {
      const served = await page.evaluate(async (d) => {
        const out = {};
        const track = await fetch(d.track, { cache: 'no-store' }).then((r) => r.text());
        const pts = track.split('\n').filter(Boolean).map((l) => JSON.parse(l));
        out.points = pts.length;
        out.east = pts.length > 1 ? pts.at(-1).lng - pts[0].lng : 0;
        out.timed = pts.every((p, i) => i === 0 || p.t >= pts[i - 1].t);
        const part = await fetch(d.segments[0].url, { headers: { Range: 'bytes=0-99' } });
        out.range = { status: part.status, contentRange: part.headers.get('content-range'), length: (await part.arrayBuffer()).byteLength };
        const v = document.createElement('video');
        v.muted = true;
        v.preload = 'auto';
        v.src = d.segments[0].url;
        await new Promise((res, rej) => {
          v.onloadedmetadata = res;
          v.onerror = () => rej(new Error(`video error ${v.error?.code}`));
          setTimeout(() => rej(new Error('no metadata in 20 s')), 20_000);
        }).catch((e) => (out.videoError = e.message));
        out.video = { duration: v.duration, width: v.videoWidth, height: v.videoHeight };
        if (v.duration > 5) {
          v.currentTime = v.duration - 2;
          await new Promise((res) => {
            v.onseeked = res;
            setTimeout(res, 10_000);
          });
          out.seekedTo = v.currentTime;
        }
        return out;
      }, drive);
      report.info.driveCamServed = served;
      check('drive camera: each moment of the video has its position (the track follows the drive)', served.points >= 10 && served.east > 0.0015 && served.timed, served);
      check('drive camera: the video plays in the app, and seeks (byte ranges from the app)', served.range.status === 206 && /^bytes 0-99\/\d+$/.test(served.range.contentRange ?? '') && served.range.length === 100 && served.video.duration > 10 && served.video.width >= 320 && served.seekedTo > served.video.duration - 3, served);
      // The replay screen: video, map and car, then the back button closes it.
      await page.evaluate(() => void window.__app.openRecordings());
      await page.waitForSelector('dialog.dc-dlg[open] .dc-row', { timeout: 15_000 });
      await page.click('.dc-row button[data-act="play"]');
      await page.waitForFunction(() => document.querySelector('dialog.dc-replay[open] .dc-video')?.readyState >= 1, null, { timeout: 20_000 }).catch(() => {});
      await page.click('.dc-play').catch(() => {});
      await sleep(4000);
      const rp = await page.evaluate(() => ({
        open: !!document.querySelector('dialog.dc-replay[open]'),
        t: document.querySelector('.dc-video')?.currentTime,
        dist: document.querySelector('.dc-dist')?.textContent,
        car: !!document.querySelector('.dc-car'),
      }));
      await shot('8-drive-replay');
      await pressBack();
      await sleep(1000);
      rp.closedByBack = await page.evaluate(() => !document.querySelector('dialog.dc-replay'));
      check('drive camera: the replay plays with the car on the map, and back closes it', rp.open && rp.t > 1 && /km/.test(rp.dist ?? '') && rp.car && rp.closedByBack, rp);
      await page.evaluate(() => document.querySelectorAll('dialog[open]').forEach((d) => d.close()));
      // Each finished part has its index first (so the app's player starts from the first bytes) and a still, both made on the phone.
      const seg = drive.segments[0];
      const head = (url) =>
        page.evaluate(async (url) => {
          const b = new Uint8Array(await (await fetch(url, { headers: { Range: 'bytes=0-511' } })).arrayBuffer());
          const dv = new DataView(b.buffer);
          const n = dv.getUint32(0);
          return [String.fromCharCode(...b.slice(4, 8)), String.fromCharCode(...b.slice(n + 4, n + 8))];
        }, url);
      const still = (url) =>
        page.evaluate(async (url) => {
          const r = await fetch(url);
          const bmp = await createImageBitmap(await r.blob()).catch(() => null);
          return { status: r.status, type: r.headers.get('content-type'), w: bmp?.width ?? 0, h: bmp?.height ?? 0 };
        }, url);
      const fast = { boxes: await head(seg.url), thumb: await still(seg.thumb) };
      report.info.driveCamFastStart = fast;
      check('drive camera: each part is rewritten with its index first, and has a still (made on the phone)', fast.boxes[0] === 'ftyp' && fast.boxes[1] === 'moov' && fast.thumb.status === 200 && fast.thumb.type === 'image/jpeg' && fast.thumb.w >= 100 && fast.thumb.w <= 360, fast);
      // A part from before this version (its index last, as the camera writes it): made ready, then it plays and seeks.
      try {
        const oldId = '20200102-030405';
        // Kept out of the report folder (it is published with the screenshots).
        const tmp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'dc-'));
        const local = path.join(tmp, 'dc-part.mp4');
        adb('pull', `${dir}/${drive.id}/${seg.url.split('/').pop()}`, local);
        const moved = indexLast(fs.readFileSync(local));
        fs.writeFileSync(path.join(tmp, 'dc-old.mp4'), moved);
        fs.writeFileSync(path.join(tmp, 'dc-old.json'), JSON.stringify({ id: oldId, quality: '480p', start: seg.start, end: seg.start + seg.durationMs, segments: [{ file: 'seg-001.mp4', start: seg.start, durationMs: seg.durationMs, bytes: moved.length }] }));
        await device.shell(`mkdir -p ${dir}/${oldId}`);
        adb('push', path.join(tmp, 'dc-old.mp4'), `${dir}/${oldId}/seg-001.mp4`);
        adb('push', path.join(tmp, 'dc-old.json'), `${dir}/${oldId}/session.json`);
        const url = `/_drivecam_/${oldId}/seg-001.mp4`;
        const before = await head(url);
        const prep = await dc('prepare', { id: oldId, file: 'seg-001.mp4' });
        const after = await head(url);
        const again = await dc('prepare', { id: oldId });
        const plays = await page.evaluate(async (url) => {
          const v = document.createElement('video');
          v.muted = true;
          v.preload = 'auto';
          v.src = url;
          const out = {};
          await new Promise((res, rej) => {
            v.onloadedmetadata = res;
            v.onerror = () => rej(new Error(`video error ${v.error?.code}`));
            setTimeout(() => rej(new Error('no metadata in 20 s')), 20_000);
          }).catch((e) => (out.error = e.message));
          out.duration = v.duration;
          if (v.duration > 5) {
            v.currentTime = v.duration - 2;
            await new Promise((res) => {
              v.onseeked = res;
              setTimeout(res, 10_000);
            });
            out.seekedTo = v.currentTime;
          }
          return out;
        }, url);
        const oldStill = await still(`/_drivecam_/${oldId}/seg-001.jpg`);
        report.info.driveCamOldPart = { before, prep, after, again, plays, still: oldStill };
        check('drive camera: an older part (index last) is made ready before playing, then plays and seeks', before[1] === 'mdat' || before[1] === 'free' ? prep.ok && prep.r.converted === 1 && after[1] === 'moov' && again.ok && again.r.converted === 0 && !plays.error && plays.duration > 10 && plays.seekedTo > plays.duration - 3 && oldStill.status === 200 : false, report.info.driveCamOldPart);
        await dc('remove', { id: oldId });
      } catch (e) {
        check('drive camera: an older part (index last) is made ready before playing, then plays and seeks', false, String(e?.message ?? e).slice(0, 400));
      }
      const gone = await dc('remove', { id: drive.id });
      const left = await dc('list');
      check('drive camera: a recording can be deleted', gone.ok && left.ok && !left.r.drives.some((x) => x.id === drive.id), { gone, left: left.ok ? left.r.drives.length : left });
    }
  } catch (e) {
    check('drive camera', false, String(e?.message ?? e).slice(0, 400));
  }

  const failed = Object.entries(report.checks).filter(([, c]) => !c.ok).map(([n]) => n);
  report.failed = failed;
  save();
  console.log(`::notice title=Android check::${failed.length ? `failed: ${failed.join(', ')}` : 'all checks passed'} (${report.info.userAgent?.match(/Chrome\/[\d.]+/)?.[0] ?? 'WebView'})`);
  await device.close();
  process.exit(failed.length ? 1 : 0);
})().catch(async (e) => {
  console.error(e);
  if (afterClose) await Promise.race([afterClose, sleep(30_000)]);
  try {
    report.error = String(e?.stack ?? e);
    save();
  } catch {
    /* nothing */
  }
  process.exit(1);
});
