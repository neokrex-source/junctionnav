/**
 * Browser check of the drive camera's screens, with a stand-in for the phone's recorder
 * (window.__driveCamFake): the question before a drive, the REC chip and its two-tap stop, the
 * camera button, the note when 3 hours do not fit, Settings → Camera, the
 * recordings list (a still from each drive; play, save, delete) and the replay (two video segments
 * one after the other, each made ready by the phone first, a still for each part to jump to, the
 * car on its track on the map, the time bar, a tap on the track; a part that will not play tried
 * once more, then offered to the phone's own player). The replay map zooms, rotates and tilts with
 * two fingers (real touch gestures) and has a compass; Follow drives along with the car as in
 * navigation, keeps following through a pinch or the wheel, stops at a drag or twist, and off
 * again shows the whole drive. Also that the voice says
 * only the turn and how far, never the lanes. The recorder itself is checked on the Android
 * emulator (scripts/android/smoke.cjs).
 *
 *   VITE_AUTH_REQUIRED=false npx vite build --outDir dist-alert && npx vite preview --outDir dist-alert --port 4184
 *   node scripts/dev/drivecam-check.cjs http://localhost:4184/ <shots dir> <dir with seg-001.webm, seg-002.webm and a still of each, seg-001.jpg, seg-002.jpg>
 */
const { chromium } = require('playwright');
const fs = require('node:fs');
const { join } = require('node:path');

const BASE = process.argv[2] ?? 'http://localhost:4184/';
const OUT = process.argv[3] ?? 'drivecam-shots';
const MEDIA = process.argv[4] ?? 'drivecam-media';
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${JSON.stringify(detail)?.slice(0, 600)}`}`);
};

const ID = '20261224-060000';
const T0 = Date.UTC(2026, 11, 24, 6, 0, 0);
const START = [101.6869, 3.1478];
// 12 seconds east along a road at about 15 m/s, one fix a second.
const TRACK = Array.from({ length: 14 }, (_, i) => JSON.stringify({ t: T0 + i * 1000, lat: START[1], lng: START[0] + i * 0.000135, spd: 15, hdg: 90 })).join('\n');

/** The phone's recorder, played by the page: what the app asks of it is in __driveCamFake.calls. */
function fakeRecorder([ID, T0]) {
  const listeners = [];
  const f = {
    fake: true,
    calls: [],
    fits: true,
    state: { recording: false },
    emit() {
      for (const cb of listeners) cb({ ...f.state });
    },
    space: async ({ quality }) => ({ quality, free: f.fits ? 50e9 : 1.2e9, need: 4.2e9, reserve: 4.2e9, slack: 0.2e9, stored: 0.5e9, storedMs: 12_000, fits: f.fits }),
    start: async ({ quality }) => {
      f.calls.push(`start ${quality}`);
      if (!f.fits) throw Object.assign(new Error('Not enough space for 3 hours of recording.'), { code: 'NO_SPACE', data: await f.space({ quality }) });
      f.state = { recording: true, id: ID, quality, startedAt: Date.now(), elapsedMs: 0 };
      f.emit();
      return { ...(await f.space({ quality })), reserved: true };
    },
    stop: async () => {
      f.calls.push('stop');
      f.state = { recording: false };
      f.emit();
    },
    status: async () => ({ ...f.state }),
    list: async () => {
      f.calls.push('list');
      return {
        storedMs: 12_000,
        stored: 453_241,
        drives: f.removed
          ? []
          : [
              {
                id: ID,
                quality: '720p',
                start: T0,
                end: T0 + 12_300,
                durationMs: 12_000,
                bytes: 453_241,
                recording: false,
                segments: [
                  // The phone names the still; for the second the page finds it beside the video.
                  { url: `/_drivecam_/${ID}/seg-001.webm`, start: T0, durationMs: 6000, bytes: 226_737, thumb: `/_drivecam_/${ID}/seg-001.jpg` },
                  { url: `/_drivecam_/${ID}/seg-002.webm`, start: T0 + 6300, durationMs: 6000, bytes: 226_504 },
                ],
                track: `/_drivecam_/${ID}/track.jsonl`,
              },
            ],
      };
    },
    remove: async ({ id }) => {
      f.calls.push(`remove ${id}`);
      f.removed = true;
    },
    saveToPhone: async ({ id }) => {
      f.calls.push(`save ${id}`);
      return { saved: 2 };
    },
    prepare: async ({ id, file }) => {
      f.calls.push(`prepare ${id} ${file}`);
      return { converted: 0, failed: 0 };
    },
    openVideo: async ({ id, file }) => {
      f.calls.push(`open ${id} ${file}`);
    },
    onState: (cb) => listeners.push(cb),
  };
  window.__driveCamFake = f;
}

async function open(browser, settings) {
  const ctx = await browser.newContext({ viewport: { width: 412, height: 860 }, deviceScaleFactor: 2 });
  const media = { requests: [] };
  await ctx.route('**/*', async (r) => {
    const url = r.request().url();
    const m = url.match(/\/_drivecam_\/(\d{8}-\d{6})\/(seg-\d{3}\.(?:webm|jpg)|track\.jsonl)$/);
    if (m) {
      media.requests.push(m[2]);
      if (m[2] === 'track.jsonl') return r.fulfill({ status: 200, contentType: 'application/x-ndjson', body: TRACK });
      if (m[2].endsWith('.jpg')) return r.fulfill({ status: 200, contentType: 'image/jpeg', body: fs.readFileSync(join(MEDIA, m[2])) });
      // A part that cannot be played (for the fallback): not a video at all.
      if (media.broken === m[2]) return r.fulfill({ status: 200, headers: { 'content-type': 'video/webm' }, body: Buffer.from('not a video') });
      // As the app's own server does (DriveCamWebClient): byte ranges, so the player can seek.
      const body = fs.readFileSync(join(MEDIA, m[2]));
      const range = /bytes=(\d*)-(\d*)/.exec(r.request().headers().range ?? '');
      if (!range) return r.fulfill({ status: 200, headers: { 'content-type': 'video/webm', 'accept-ranges': 'bytes' }, body });
      let from = range[1] === '' ? body.length - Number(range[2]) : Number(range[1]);
      let to = range[1] === '' || range[2] === '' ? body.length - 1 : Math.min(Number(range[2]), body.length - 1);
      from = Math.max(0, from);
      media.ranges = (media.ranges ?? 0) + 1;
      return r.fulfill({
        status: 206,
        headers: { 'content-type': 'video/webm', 'accept-ranges': 'bytes', 'content-range': `bytes ${from}-${to}/${body.length}` },
        body: body.subarray(from, to + 1),
      });
    }
    return url.startsWith(BASE) ? r.continue() : r.fulfill({ status: 204, body: '' });
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript(fakeRecorder, [ID, T0]);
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
  }, { services: 'open', trafficNews: false, look: 3, appearance: 'day', pretripCheck: false, restGuide: false, refreshMelody: 0, voice: true, ...settings });
  await page.goto(BASE + '?demo');
  const guest = page.getByText('Continue without an account');
  if (await guest.waitFor({ state: 'visible', timeout: 6000 }).then(() => true, () => false)) await guest.click();
  await page.waitForFunction(() => window.__app?.sim && window.__app.engine.route && window.__app.engine.progress, null, { timeout: 30_000 });
  return { ctx, page, errors, media };
}

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  const { ctx, page, errors, media } = await open(browser, { driveCam: 'ask', driveCamQuality: '720p' });
  const calls = () => page.evaluate(() => window.__driveCamFake.calls.slice());

  /* ------------------------------------------------ the question as the drive starts, and recording */
  await page.waitForSelector('dialog.dc-ask[open]', { timeout: 8000 }).catch(() => {});
  const ask = await page.evaluate(() => {
    const d = document.querySelector('dialog.dc-ask[open]');
    return d && { title: d.querySelector('h2')?.textContent, text: d.querySelector('.hint')?.textContent, buttons: [...d.querySelectorAll('button')].map((b) => b.textContent) };
  });
  check('ask: "Record this drive?" as the drive starts, with the space set aside for 3 hours', ask?.title === 'Record this drive?' && /4\.2 GB is set aside for 3 hours at HD \(720p\)/.test(ask.text ?? '') && JSON.stringify(ask.buttons) === JSON.stringify(['Not now', 'Record']), ask);
  await page.screenshot({ path: join(OUT, '1-ask.png') });
  await page.click('dialog.dc-ask button[value="yes"]');
  await page.waitForFunction(() => !document.querySelector('.rec-chip').hidden, null, { timeout: 5000 }).catch(() => {});
  // The chip ticks once a second; on a slow machine the first tick can come late, so wait for it.
  await page.waitForFunction(() => /^REC 0:0[1-5]$/.test(document.querySelector('.rec-chip')?.textContent ?? ''), null, { timeout: 6000 }).catch(() => {});
  const rec = await page.evaluate(() => ({ chip: document.querySelector('.rec-chip')?.textContent, hidden: document.querySelector('.rec-chip')?.hidden, btn: document.querySelector('.dc-btn')?.className, btnHidden: document.querySelector('.dc-btn')?.hidden }));
  check('Record: the recorder starts at the quality chosen, the REC chip counts, the camera button shows it', JSON.stringify(await calls()) === JSON.stringify(['start 720p']) && !rec.hidden && /^REC 0:0[1-5]$/.test(rec.chip ?? '') && /is-recording/.test(rec.btn ?? '') && !rec.btnHidden, { rec, calls: await calls() });
  await page.screenshot({ path: join(OUT, '2-recording.png') });

  // Two taps on REC stop it; one is not enough.
  await page.click('.rec-chip');
  const armed = await page.evaluate(() => document.querySelector('.rec-chip')?.textContent);
  await sleep(300);
  check('one tap on REC asks for a second (no stop yet)', armed === 'Tap again to stop' && !(await calls()).includes('stop'), { armed, calls: await calls() });
  await page.click('.rec-chip');
  await sleep(300);
  const stopped = await page.evaluate(() => ({ hidden: document.querySelector('.rec-chip')?.hidden, btn: document.querySelector('.dc-btn')?.className }));
  check('the second tap stops it: the chip goes, the button is back', (await calls()).at(-1) === 'stop' && stopped.hidden && !/is-recording/.test(stopped.btn ?? ''), { stopped, calls: await calls() });

  // No room for three hours: no recording, and the note says how much.
  await page.evaluate(() => (window.__driveCamFake.fits = false));
  await page.click('.dc-btn');
  await page.waitForFunction(() => /Not enough space/.test(document.querySelector('.toast')?.textContent ?? ''), null, { timeout: 4000 }).catch(() => {});
  const note = await page.evaluate(() => document.querySelector('.toast')?.textContent ?? '');
  check('not enough space for 3 hours: it does not record, and says how much is needed and free', /Not enough space to record: 3 hours at HD \(720p\) need 4\.4 GB free, and 1\.2 GB is\./.test(note) && (await page.evaluate(() => document.querySelector('.rec-chip').hidden)), note);
  await page.evaluate(() => (window.__driveCamFake.fits = true));
  await page.click('.dc-btn');
  await sleep(400);
  check('the camera button starts it when there is room (no question: the tap is the yes)', (await calls()).at(-1) === 'start 720p' && !(await page.evaluate(() => document.querySelector('.rec-chip').hidden)), await calls());

  /* ------------------------------------------------ the voice: the turn and how far, no lanes */
  await page.evaluate(() => {
    window.__spoken.length = 0;
    const a = window.__app;
    a.sim.factor = 4;
    a.sim.paused = false;
    // Up to the first junction with lanes, from 1.3 km before it.
    const j = a.engine.junctions[0];
    a.sim.jumpTo(Math.max(0, j.s - 1300));
  });
  await sleep(14_000);
  const spoken = await page.evaluate(() => window.__spoken.slice());
  check('the voice says the turn and how far ("In 500 metres, …"), and never the lanes', spoken.some((t) => /^In \d+ metres, /.test(t)) && !spoken.some((t) => /\blanes?\b/i.test(t)), spoken);
  await page.evaluate(() => (window.__app.sim.paused = true));

  // The end of the drive stops the recording.
  await page.evaluate(() => window.__app.endNav());
  await sleep(300);
  check('ending the drive stops recording', (await calls()).at(-1) === 'stop', await calls());

  /* ------------------------------------------------ Settings → Camera → Drive camera */
  await page.evaluate(() => void window.__app.editSettings());
  await page.waitForSelector('dialog.settings[open]');
  await page.click('.set-tab[data-tab="camera"]');
  await page.waitForFunction(() => /Kept now/.test(document.querySelector('#drivecam-space')?.textContent ?? ''), null, { timeout: 4000 }).catch(() => {});
  const set = await page.evaluate(() => ({
    mode: document.querySelector('#driveCam')?.value,
    modes: [...document.querySelectorAll('#driveCam option')].map((o) => o.textContent),
    qualities: [...document.querySelectorAll('#driveCamQuality option')].map((o) => o.textContent),
    space: document.querySelector('#drivecam-space')?.textContent,
    lane: [...document.querySelectorAll('.grp > label, .grp > .tip-head > label')].map((l) => l.textContent).find((t) => /Lane/.test(t)),
  }));
  check(
    'Settings: Off / Ask before each drive / Record every drive automatically, and the quality with its 3-hour size',
    set.mode === 'ask' &&
      JSON.stringify(set.modes) === JSON.stringify(['Off', 'Ask before each drive', 'Record every drive automatically']) &&
      JSON.stringify(set.qualities) === JSON.stringify(['Standard (480p): 2.1 GB for 3 hours', 'HD (720p): 4.2 GB for 3 hours', 'Full HD (1080p): 8.3 GB for 3 hours']) &&
      /^Kept now: 12 s of 3 h \(500 MB\)\. HD \(720p\) sets aside 4\.2 GB more before recording; 50 GB is free\.$/.test(set.space ?? '') &&
      set.lane === 'Lane guide',
    set,
  );
  await page.evaluate(() => document.querySelector('#drivecam-grp')?.scrollIntoView({ block: 'center' }));
  await page.screenshot({ path: join(OUT, '3-settings.png') });

  /* ------------------------------------------------ the recordings and the replay */
  await page.click('#drivecam-grp .off-actions button');
  await page.waitForSelector('dialog.dc-dlg[open] .dc-row', { timeout: 5000 }).catch(() => {});
  await page.waitForFunction(() => document.querySelector('.dc-row .dc-thumb .dc-still.has-img'), null, { timeout: 5000 }).catch(() => {});
  const list = await page.evaluate(() => ({
    head: document.querySelector('.dc-kept')?.textContent,
    rows: [...document.querySelectorAll('.dc-row')].map((r) => {
      const img = r.querySelector('.dc-thumb img');
      const box = r.querySelector('.dc-thumb')?.getBoundingClientRect();
      return { meta: r.querySelector('.dc-meta')?.textContent, acts: [...r.querySelectorAll('.dc-acts button')].map((b) => b.textContent), still: img ? { src: img.getAttribute('src'), w: img.naturalWidth, shown: r.querySelector('.dc-still.has-img') !== null } : null, dur: r.querySelector('.dc-dur')?.textContent, size: box ? [Math.round(box.width), Math.round(box.height)] : null };
    }),
  }));
  check('the recordings: how much of 3 hours is kept, each drive with its length, size and parts', /^Kept: 12 s of 3 h 00 min · 453 kB$/.test(list.head ?? '') && list.rows.length === 1 && /^12 s · 453 kB · 2 parts · 720p$/.test(list.rows[0].meta ?? '') && JSON.stringify(list.rows[0].acts) === JSON.stringify(['Play', 'Save to phone', 'Delete']), list);
  check('each drive shows a still from its video (made by the phone), its length over it', list.rows[0].still?.src === `/_drivecam_/${ID}/seg-001.jpg` && list.rows[0].still.w > 100 && list.rows[0].still.shown && list.rows[0].dur === '0:12' && list.rows[0].size?.[0] === 116 && list.rows[0].size?.[1] >= 64, list.rows[0]);
  await page.screenshot({ path: join(OUT, '4-recordings.png') });
  await page.click('.dc-row button[data-act="save"]');
  await sleep(300);
  check('Save to phone asks the recorder to copy it to the phone\u2019s videos', (await calls()).includes(`save ${ID}`), await calls());
  await page.click('.dc-row button[data-act="play"]');
  await page.waitForSelector('.dc-replay', { timeout: 5000 });
  await page.waitForFunction(() => document.querySelector('.dc-video')?.readyState >= 1, null, { timeout: 10_000 }).catch(() => {});
  await page.waitForFunction(() => /km/.test(document.querySelector('.dc-dist')?.textContent ?? ''), null, { timeout: 10_000 }).catch(() => {});
  await sleep(800);
  const carAt = () =>
    page.evaluate(() => {
      const el = document.querySelector('.dc-car');
      const r = el?.getBoundingClientRect();
      return r ? [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)] : null;
    });
  const first = await page.evaluate(() => ({
    dist: document.querySelector('.dc-dist')?.textContent,
    src: document.querySelector('.dc-video')?.getAttribute('src'),
    clock: document.querySelector('.dc-clock')?.textContent,
    pos: document.querySelector('.dc-pos')?.textContent,
    speed: document.querySelector('.dc-speed')?.textContent,
    track: !!document.querySelector('.dc-map canvas'),
  }));
  const car0 = await carAt();
  const strip = await page.evaluate(() => ({
    poster: document.querySelector('.dc-video')?.getAttribute('poster'),
    parts: [...document.querySelectorAll('.dc-parts .dc-part')].map((b) => ({ on: b.classList.contains('is-on'), img: b.querySelector('img')?.getAttribute('src'), loaded: !!b.querySelector('.dc-still.has-img'), t: b.querySelector('.dc-part-t')?.textContent })),
  }));
  check('the replay shows the part\u2019s still until it plays, and a still for each part, the first marked', strip.poster === `/_drivecam_/${ID}/seg-001.jpg` && strip.parts.length === 2 && strip.parts[0].on && !strip.parts[1].on && strip.parts[1].img === `/_drivecam_/${ID}/seg-002.jpg` && strip.parts.every((p) => p.loaded && /^\d{2}:\d{2}/.test(p.t ?? '')), strip);
  check('each part is made ready by the phone (its index put first) before it plays', (await calls()).includes(`prepare ${ID} seg-001.webm`), await calls());
  check('the replay: the first part loads, the track is drawn, the car at its start, 12 s and 0.2 km', /^12 s · 0\.2 km$/.test(first.dist ?? '') && /seg-001\.webm$/.test(first.src ?? '') && /^0:00 \/ 0:12$/.test(first.pos ?? '') && first.speed === '54 km/h' && first.track && car0, { first, car0, media: media.requests });
  await page.screenshot({ path: join(OUT, '5-replay.png') });
  await page.click('.dc-play');
  await sleep(2500);
  const playing = await page.evaluate(() => ({ t: document.querySelector('.dc-video')?.currentTime, bar: Number(document.querySelector('.dc-bar')?.value), paused: document.querySelector('.dc-video')?.paused }));
  const car1 = await carAt();
  check('Play: the video runs, the time bar follows, the car moves along the track (east)', playing.t > 1 && playing.bar > 900 && !playing.paused && car1 && car0 && car1[0] - car0[0] > 3, { playing, car0, car1 });
  // The time bar into the second part.
  await page.evaluate(() => {
    const bar = document.querySelector('.dc-bar');
    bar.value = '9000';
    bar.dispatchEvent(new Event('input'));
    bar.dispatchEvent(new Event('change'));
  });
  await page.waitForFunction(() => /seg-002\.webm$/.test(document.querySelector('.dc-video')?.getAttribute('src') ?? ''), null, { timeout: 5000 }).catch(() => {});
  await sleep(1200);
  const second = await page.evaluate(() => ({ src: document.querySelector('.dc-video')?.getAttribute('src'), t: document.querySelector('.dc-video')?.currentTime, clock: document.querySelector('.dc-clock')?.textContent, pos: document.querySelector('.dc-pos')?.textContent }));
  check('the time bar goes into the second part at the right moment (9 s = 3 s into part 2)', /seg-002\.webm$/.test(second.src ?? '') && second.t >= 3 && second.t < 6 && /^0:(09|1[0-1]) \/ 0:12$/.test(second.pos ?? ''), second);
  // To the end: part 2 plays out; earlier, part 1 ran on into part 2 by itself.
  await page.evaluate(() => {
    const bar = document.querySelector('.dc-bar');
    bar.value = '4500';
    bar.dispatchEvent(new Event('input'));
    bar.dispatchEvent(new Event('change'));
  });
  await page.waitForFunction(() => /seg-001\.webm$/.test(document.querySelector('.dc-video')?.getAttribute('src') ?? ''), null, { timeout: 5000 }).catch(() => {});
  await page.waitForFunction(() => /seg-002\.webm$/.test(document.querySelector('.dc-video')?.getAttribute('src') ?? '') && document.querySelector('.dc-video').currentTime > 0.3, null, { timeout: 8000 }).catch(() => {});
  const onward = await page.evaluate(() => ({ src: document.querySelector('.dc-video')?.getAttribute('src'), t: document.querySelector('.dc-video')?.currentTime, paused: document.querySelector('.dc-video')?.paused }));
  check('at the end of a part the next one plays on by itself', /seg-002\.webm$/.test(onward.src ?? '') && onward.t > 0.3 && !onward.paused, onward);
  // A tap on the track goes to that moment (the car's spot 2 s in).
  await page.evaluate(() => document.querySelector('.dc-video').pause());
  const before = await page.evaluate(() => document.querySelector('.dc-video').currentTime);
  // The car marker shows where the track is on screen: tap the track 40 px behind the car (about 2 s earlier).
  const carNow = await carAt();
  await page.mouse.click(carNow[0] - 40, carNow[1]);
  await sleep(1200);
  const tapped = await page.evaluate(() => ({ src: document.querySelector('.dc-video')?.getAttribute('src'), t: document.querySelector('.dc-video')?.currentTime, pos: document.querySelector('.dc-pos')?.textContent }));
  check('a tap on the track goes to the moment the car was there', tapped.src !== undefined && Math.abs((tapped.t ?? 0) - before) > 0.2, { before, tapped });
  await page.screenshot({ path: join(OUT, '6-replay-moved.png') });
  // A tap on the first part's still: back to its start, playing.
  await page.click('.dc-parts .dc-part:nth-child(1)');
  await page.waitForFunction(() => /seg-001\.webm$/.test(document.querySelector('.dc-video')?.getAttribute('src') ?? '') && !document.querySelector('.dc-video').paused, null, { timeout: 5000 }).catch(() => {});
  const viaStill = await page.evaluate(() => ({ src: document.querySelector('.dc-video')?.getAttribute('src'), t: document.querySelector('.dc-video')?.currentTime, paused: document.querySelector('.dc-video')?.paused, on: [...document.querySelectorAll('.dc-part')].map((b) => b.classList.contains('is-on')) }));
  check('a tap on a part\u2019s still plays from there, and marks it', /seg-001\.webm$/.test(viaStill.src ?? '') && viaStill.t < 3 && !viaStill.paused && JSON.stringify(viaStill.on) === '[true,false]', viaStill);
  check('the second part was made ready too before it played', (await calls()).includes(`prepare ${ID} seg-002.webm`), await calls());

  // The replay map: two-finger gestures as on the main map, and Follow as in navigation.
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  const mapBox = await page.evaluate(() => {
    const r = document.querySelector('.dc-map').getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, top: r.top, h: r.height, left: r.left, w: r.width };
  });
  /** Two fingers about the map's middle: from (spread r, angle a, height dy) to another, in steps. */
  const fingers = async (from, to, steps = 14) => {
    const pts = (f) => {
      const rad = (f.a * Math.PI) / 180;
      const dy = f.dy ?? 0;
      return [
        { x: mapBox.x - f.r * Math.cos(rad), y: mapBox.y + dy - f.r * Math.sin(rad), id: 1 },
        { x: mapBox.x + f.r * Math.cos(rad), y: mapBox.y + dy + f.r * Math.sin(rad), id: 2 },
      ];
    };
    const mix = (k) => ({ r: from.r + (to.r - from.r) * k, a: from.a + (to.a - from.a) * k, dy: (from.dy ?? 0) + ((to.dy ?? 0) - (from.dy ?? 0)) * k });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts(from) });
    for (let i = 1; i <= steps; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pts(mix(i / steps)) });
      await sleep(20);
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(700);
  };
  const cam = () =>
    page.evaluate(() => {
      const m = document.querySelector('.dc-replay').map;
      const car = document.querySelector('.dc-car').getBoundingClientRect();
      const box = document.querySelector('.dc-map').getBoundingClientRect();
      return { zoom: m.getZoom(), bearing: ((m.getBearing() % 360) + 360) % 360, pitch: m.getPitch(), following: document.querySelector('.dc-follow').getAttribute('aria-pressed') === 'true', carY: (car.top + car.height / 2 - box.top) / box.height, carX: (car.left + car.width / 2 - box.left) / box.width };
    });
  const turned = (a, b) => Math.abs(((((b - a) % 360) + 540) % 360) - 180);
  await page.evaluate(() => document.querySelector('.dc-video').pause());
  const free0 = await cam();
  check('the replay opens on the whole drive, north up and flat, not following', !free0.following && free0.pitch < 1 && (free0.bearing < 1 || free0.bearing > 359), free0);
  await fingers({ r: 40, a: 0 }, { r: 110, a: 0 });
  const pinched = await cam();
  check('pinching out zooms the replay map in', pinched.zoom - free0.zoom > 0.6, { before: free0.zoom, after: pinched.zoom });
  await fingers({ r: 90, a: 0 }, { r: 90, a: 55 });
  const twisted = await cam();
  check('twisting two fingers rotates it', turned(pinched.bearing, twisted.bearing) > 20, { before: pinched.bearing, after: twisted.bearing });
  await fingers({ r: 60, a: 0, dy: 40 }, { r: 60, a: 0, dy: -60 });
  const tilted = await cam();
  check('two fingers up tilts it', tilted.pitch > 15, tilted);
  await page.click('.dc-map .maplibregl-ctrl-compass');
  await sleep(900);
  const north = await cam();
  check('the compass turns it back north (and flat)', (north.bearing < 1 || north.bearing > 359) && north.pitch < 1, north);
  await page.screenshot({ path: join(OUT, '6b-replay-free.png') });

  // Follow: playing from the start, the map drives along with the car (east), heading up and tilted, the car low on it.
  await page.evaluate(() => {
    const bar = document.querySelector('.dc-bar');
    bar.value = '0';
    bar.dispatchEvent(new Event('input'));
    bar.dispatchEvent(new Event('change'));
  });
  await sleep(500);
  await page.click('.dc-follow');
  await page.evaluate(() => document.querySelector('.dc-video').play());
  await sleep(1800);
  const fol = await cam();
  check('Follow: the map drives along with the car as in navigation: heading up (east), tilted, close, the car low in the middle', fol.following && Math.abs(fol.pitch - 55) < 1 && Math.abs(fol.zoom - 16.5) < 0.05 && turned(fol.bearing, 90) < 25 && fol.carY > 0.6 && fol.carY < 0.78 && Math.abs(fol.carX - 0.5) < 0.06, fol);
  await page.screenshot({ path: join(OUT, '6c-replay-follow.png') });
  await fingers({ r: 50, a: 0 }, { r: 100, a: 0 });
  await sleep(300);
  const folZoom = await cam();
  check('pinching while following keeps following, at the new zoom', folZoom.following && folZoom.zoom - fol.zoom > 0.4 && Math.abs(folZoom.pitch - 55) < 1 && folZoom.carY > 0.6 && folZoom.carY < 0.78, folZoom);
  await page.mouse.move(mapBox.x, mapBox.y);
  await page.mouse.wheel(0, 120);
  await sleep(600);
  const folWheel = await cam();
  check('the wheel while following steps the zoom (out, half a step a notch) and keeps following', folWheel.following && Math.abs(folZoom.zoom - folWheel.zoom - 0.5) < 0.15, { before: folZoom.zoom, after: folWheel.zoom });
  await fingers({ r: 90, a: 0 }, { r: 90, a: -60 });
  const folTwist = await cam();
  await sleep(800);
  const folTwist2 = await cam();
  check('twisting while following stops it; the map stays where the fingers put it', !folTwist.following && turned(folTwist.bearing, folTwist2.bearing) < 2 && turned(fol.bearing, folTwist2.bearing) > 15, { folTwist, folTwist2 });
  await page.click('.dc-follow');
  await sleep(1200);
  const back = await cam();
  check('Follow again picks the car up, heading up', back.following && Math.abs(back.pitch - 55) < 1 && turned(back.bearing, 90) < 25, back);
  await page.mouse.move(mapBox.x, mapBox.y);
  await page.mouse.down();
  await page.mouse.move(mapBox.x + 60, mapBox.y + 30, { steps: 8 });
  await page.mouse.up();
  await sleep(300);
  check('dragging the map stops following', !(await cam()).following);
  await page.click('.dc-follow');
  await sleep(900);
  await page.click('.dc-follow');
  await sleep(1000);
  const off = await cam();
  check('Follow off by its button: back to the whole drive, north up and flat', !off.following && off.pitch < 1 && (off.bearing < 1 || off.bearing > 359) && Math.abs(off.zoom - free0.zoom) < 0.3, { off, free0 });
  await page.evaluate(() => document.querySelector('.dc-video').pause());
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await page.click('.dc-close');
  await sleep(300);
  check('closing the replay leaves the app as it was', (await page.evaluate(() => !document.querySelector('.dc-replay'))) && errors.length === 0, errors.slice(0, 3));

  // A part the app's player cannot play: tried once more (made ready again), then offered to the phone's own player.
  media.broken = 'seg-002.webm';
  await page.evaluate(() => void window.__app.openRecordings());
  await page.waitForSelector('dialog.dc-dlg[open] .dc-row', { timeout: 5000 });
  await page.click('.dc-row .dc-thumb');
  await page.waitForSelector('.dc-replay', { timeout: 5000 });
  await page.waitForFunction(() => document.querySelector('.dc-video')?.readyState >= 1, null, { timeout: 10_000 }).catch(() => {});
  const preparedBefore = (await calls()).filter((c) => c === `prepare ${ID} seg-002.webm`).length;
  await page.click('.dc-parts .dc-part:nth-child(2)');
  await page.waitForFunction(() => !document.querySelector('.dc-note')?.hidden && /could not be played/.test(document.querySelector('.dc-note')?.textContent ?? ''), null, { timeout: 10_000 }).catch(() => {});
  const unplayable = await page.evaluate(() => ({ note: document.querySelector('.dc-note')?.hidden ? null : document.querySelector('.dc-note')?.textContent, buttons: [...document.querySelectorAll('.dc-note button')].map((b) => b.textContent) }));
  const preparedAfter = (await calls()).filter((c) => c === `prepare ${ID} seg-002.webm`).length;
  check('a part that will not play: tried once more, then a note offering the phone\u2019s own player (no next part after the last)', preparedAfter - preparedBefore === 2 && /^Part 2 could not be played here\.The phone’s own video player can open it\./.test(unplayable.note ?? '') && JSON.stringify(unplayable.buttons) === '["Open in video player"]', { unplayable, preparedBefore, preparedAfter });
  await page.screenshot({ path: join(OUT, '7-replay-fallback.png') });
  await page.click('.dc-note button');
  await sleep(300);
  check('"Open in video player" hands that part to the phone', (await calls()).includes(`open ${ID} seg-002.webm`), await calls());
  // Back to a part that plays: the note goes.
  await page.click('.dc-parts .dc-part:nth-child(1)');
  await page.waitForFunction(() => document.querySelector('.dc-note')?.hidden && /seg-001\.webm$/.test(document.querySelector('.dc-video')?.getAttribute('src') ?? ''), null, { timeout: 8000 }).catch(() => {});
  check('a part that plays again clears the note', await page.evaluate(() => document.querySelector('.dc-note')?.hidden === true), await page.evaluate(() => document.querySelector('.dc-note')?.textContent));
  media.broken = null;
  await page.click('.dc-close');
  await sleep(300);

  // Delete: two taps.
  await page.evaluate(() => void window.__app.openRecordings());
  await page.waitForSelector('dialog.dc-dlg[open] .dc-row', { timeout: 5000 });
  await page.click('.dc-row button[data-act="delete"]');
  const armedDel = await page.evaluate(() => document.querySelector('.dc-row button[data-act="delete"]')?.textContent);
  await page.click('.dc-row button[data-act="delete"]');
  await page.waitForFunction(() => document.querySelector('.dc-empty'), null, { timeout: 4000 }).catch(() => {});
  check('Delete takes two taps, then the drive is gone from the list', armedDel === 'Tap again to delete' && (await calls()).includes(`remove ${ID}`) && (await page.evaluate(() => !!document.querySelector('.dc-empty'))), { armedDel, calls: await calls() });

  check('no page errors', errors.length === 0, errors.slice(0, 3));
  await ctx.close();

  /* ------------------------------------------------ automatic, and off */
  {
    const w = await open(browser, { driveCam: 'auto' });
    await w.page.waitForFunction(() => window.__driveCamFake.calls.length > 0, null, { timeout: 6000 }).catch(() => {});
    const c = await w.page.evaluate(() => ({ calls: window.__driveCamFake.calls.slice(), asked: !!document.querySelector('dialog.dc-ask'), chip: !document.querySelector('.rec-chip').hidden }));
    check('automatically: it records from the start of the drive without asking', JSON.stringify(c.calls) === JSON.stringify(['start 720p']) && !c.asked && c.chip, c);
    await w.ctx.close();
  }
  {
    const w = await open(browser, { driveCam: 'off' });
    await sleep(2000);
    const c = await w.page.evaluate(() => ({ calls: window.__driveCamFake.calls.slice(), asked: !!document.querySelector('dialog.dc-ask'), btn: document.querySelector('.dc-btn')?.hidden }));
    check('off: no question, no recording, no camera button', c.calls.length === 0 && !c.asked && c.btn === true, c);
    await w.ctx.close();
  }

  await browser.close();
  fs.writeFileSync(join(OUT, 'results.json'), JSON.stringify({ results }, null, 1));
  const failed = results.filter((r) => !r.ok);
  console.log(`${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})();
