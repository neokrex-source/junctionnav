/**
 * Browser check of staying alert on long drives, the speed guide's highway and other-road
 * switches, and the toll voice reminder, on the demo drive (nothing is fetched).
 *
 *  - Settings → Alerts: the break reminder, talk, topics, tiredness, the speed guide
 *    switches, the toll voice reminder; "Say one now" speaks a joke, fact or riddle.
 *  - At the focus limit: a tone, "You have been driving for 2 hours. Time for a break", the
 *    break chip with the driving time and Find R&R (which lists rest areas along the route).
 *  - Then the talk: the first one says why the app is chatting; a riddle's answer follows.
 *  - The tiredness warning: the wake-up tone, the warning, the chip turns red.
 *  - The simulator's tired driver drifts across the lane.
 *  - A gap of 15 minutes is a break: the chip goes and the clock starts again.
 *  - Highways only (the default): the clock and the reminder wait on Jalan Demo, and the
 *    reminder comes once on E1. With All roads, the town road counts.
 *  - 5 minutes at a petrol station (a rest stop) is a break; 5 minutes at the roadside is not.
 *  - The speed guide off on highways: no sign or warnings on E1, still on Jalan Demo.
 *  - The toll plaza: "Plaza Tol Demo in ..." on the way to it.
 *  - The refresh melody: every 15 minutes of highway driving by default (Settings: how often, and
 *    Play it); it plays on E1 once its time is up, never on Jalan Demo.
 *
 *   VITE_AUTH_REQUIRED=false npx vite build --outDir dist-alert
 *   npx vite preview --outDir dist-alert --port 4184 &
 *   node scripts/dev/alert-check.cjs http://localhost:4184/ <shots dir>
 */
const { chromium } = require('playwright');
const { mkdirSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

const BASE = process.argv[2] ?? 'http://localhost:4184/';
const OUT = process.argv[3] ?? 'alert-shots';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${!ok && detail !== undefined ? `  ${JSON.stringify(detail)}` : ''}`);
};
const MIN = 60_000;

/** Opens the demo drive with these settings; speech and the alert sounds are recorded, not played. */
async function open(browser, settings, { demo = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 412, height: 860 }, deviceScaleFactor: 1 });
  await ctx.route('**/*', (r) => (r.request().url().startsWith(BASE) ? r.continue() : r.fulfill({ status: 204, body: '' })));
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript((s) => {
    window.__spoken = [];
    window.speechSynthesis.speak = (u) => window.__spoken.push(u.text);
    window.speechSynthesis.cancel = () => {};
    localStorage.setItem('junctionnav.settings.v1', JSON.stringify(s));
  }, { services: 'open', trafficNews: false, look: 3, appearance: 'day', ...settings });
  await page.goto(BASE + (demo ? '?demo' : ''));
  const guest = page.getByText('Continue without an account');
  if (await guest.waitFor({ state: 'visible', timeout: 6000 }).then(() => true, () => false)) await guest.click();
  if (demo) await page.waitForFunction(() => window.__app?.sim && window.__app.speedData.info.limits.length > 1, null, { timeout: 30_000 });
  else await page.waitForFunction(() => window.__app?.map?.map?.isStyleLoaded?.(), null, { timeout: 30_000 });
  await page.evaluate(() => {
    const a = window.__app;
    window.__tones = [];
    a.voice.alert = (k) => window.__tones.push(k);
    window.__melodies = [];
    a.voice.melody = (n) => window.__melodies.push(n);
  });
  return { ctx, page, errors };
}

const spoken = (page) => page.evaluate(() => window.__spoken.filter((t) => t));
const waitSaid = (page, re, ms = 20_000) =>
  page.waitForFunction((src) => window.__spoken.some((t) => new RegExp(src).test(t)), re.source, { timeout: ms }).then(() => true, () => false);

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });

  /* ---------------------------------------------------------------- settings */
  {
    const { ctx, page, errors } = await open(browser, {}, { demo: false });
    await page.click('.searchbar .mini');
    await page.waitForSelector('dialog.settings[open]');
    await page.locator('.set-tab', { hasText: 'Alerts' }).click();
    const ui = await page.evaluate(() => {
      const d = document.querySelector('dialog.settings');
      const opts = (id) => [...d.querySelector(`#${id}`).options].map((o) => o.textContent);
      return {
        focus: opts('focusLimit'),
        focusValue: d.querySelector('#focusLimit').value,
        roads: opts('focusRoads'),
        roadsValue: d.querySelector('#focusRoads').value,
        talk: opts('talkMode'),
        topics: [...d.querySelectorAll('.talk-topics input')].map((b) => [b.value, b.checked]),
        drowsy: d.querySelector('#drowsyDetect').checked,
        speedHighway: d.querySelector('#speedHighway').checked,
        speedTown: d.querySelector('#speedTown').checked,
        toll: opts('tollVoice'),
        tollValue: d.querySelector('#tollVoice').value,
        melody: opts('refreshMelody'),
        melodyValue: d.querySelector('#refreshMelody').value,
        // Everything, the explanations behind the "i" buttons too.
        text: d.textContent,
      };
    });
    check('Settings has Stay alert: a break reminder after 2 hours by default', ui.focusValue === '120' && ui.focus.includes('After 2 hours (recommended)') && ui.focus.includes('Off'), ui.focus);
    check('it counts highway driving only by default, or all roads', ui.roadsValue === 'highway' && JSON.stringify(ui.roads) === JSON.stringify(['Highways only', 'All roads']) && /A stop of 5 minutes or more at an R&R, a petrol station, a car park or a restaurant counts as a break/.test(ui.text), { roads: ui.roads, value: ui.roadsValue });
    check('talk to keep me awake, with eight topics all on', ui.talk.length === 3 && ui.topics.length === 8 && ui.topics.every(([, on]) => on), ui.topics);
    check('the tiredness check is on', ui.drowsy && /signs of tiredness/.test(ui.text));
    check('the speed guide can be switched for highways and other roads', ui.speedHighway && ui.speedTown && /Speed limit guide on highways/.test(ui.text) && /Speed limit guide on other roads/.test(ui.text));
    check('the toll voice reminder: 2 km and 600 m by default', ui.tollValue === 'full' && ui.toll.length === 3, ui.toll);
    check(
      'the refresh melody on highways: every 15 minutes by default, 10 minutes to an hour, or off',
      ui.melodyValue === '15' && JSON.stringify(ui.melody) === JSON.stringify(['Every 10 minutes', 'Every 15 minutes', 'Every 20 minutes', 'Every 30 minutes', 'Every 45 minutes', 'Every hour', 'Off']) && /Refresh melody on highways/.test(ui.text),
      ui.melody,
    );
    // The explanation of the break reminder behind its "i", one bubble open at a time.
    const tipBtn = (title) => page.locator('#set-panel-alerts .tip-head', { hasText: title }).locator('.tip-btn');
    await tipBtn('Break reminder').click();
    const tip1 = await page.evaluate(() => [...document.querySelectorAll('#set-panel-alerts .tip-pop')].filter((p) => !p.hidden).map((p) => p.textContent));
    await tipBtn('Talk to keep me awake').click();
    const tip2 = await page.evaluate(() => [...document.querySelectorAll('#set-panel-alerts .tip-pop')].filter((p) => !p.hidden).map((p) => p.textContent));
    await tipBtn('Talk to keep me awake').click();
    const tip3 = await page.evaluate(() => [...document.querySelectorAll('#set-panel-alerts .tip-pop')].filter((p) => !p.hidden).length);
    check('Alerts tab: each explanation opens from the "i" by its title, one at a time, and closes again', tip1.length === 1 && /A stop of 5 minutes or more/.test(tip1[0]) && tip2.length === 1 && /Jokes, riddles and facts/.test(tip2[0]) && tip3 === 0, { tip1, tip2, tip3 });
    await page.click('text=Play it');
    await sleep(200);
    const played = await page.evaluate(() => window.__melodies.length);
    check('"Play it" plays the melody', played === 1, played);
    await page.locator('#focusLimit').scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(OUT, '01-settings-stay-alert.png') });
    await page.click('text=Say one now');
    await sleep(300);
    let said = await spoken(page);
    check('"Say one now" speaks a joke, fact or riddle', said.length >= 1 && said[0].length > 20, said);
    check('and says it twice ("Once more: …")', said.length >= 2 && said[1].startsWith('Once more: ') && said[0].endsWith(said[1].slice('Once more: '.length)), said);
    // In Malay.
    await page.locator('.set-tab', { hasText: 'App' }).click();
    await page.selectOption('#lang', 'ms');
    await page.locator('.set-tab', { hasText: 'Alerts' }).click();
    const n0 = (await spoken(page)).length;
    await page.click('text=Say one now');
    await sleep(300);
    said = await spoken(page);
    const ms = said[n0] ?? '';
    check('and in Malay with the app in Malay', /^(Ini satu lawak|Masa untuk lawak|Satu jenaka pendek|Teka-teki|Ini satu teka-teki|Kuiz pendek|Fakta|Tahukah anda|Di seluruh dunia|Dari dunia haiwan|Petua ringkas|Tip berguna)/.test(ms), ms);
    // Only riddles chosen: the answer follows.
    for (const b of await page.$$('.talk-topics input')) if ((await b.getAttribute('value')) !== 'riddles') await b.uncheck();
    await page.locator('.set-tab', { hasText: 'App' }).click();
    await page.selectOption('#lang', 'en');
    await page.locator('.set-tab', { hasText: 'Alerts' }).click();
    const before = (await spoken(page)).length;
    await page.click('text=Say one now');
    await sleep(300);
    said = (await spoken(page)).slice(before);
    check('a riddle is said twice, then its answer twice', said.length === 4 && /\?$/.test(said[0]) && /^Once more: .+\?$/.test(said[1]) && /^The answer: /.test(said[2]) && said[3] === `Once more: ${said[2].slice('The answer: '.length)}`, said);
    check('no page errors in Settings', errors.length === 0, errors.slice(0, 3));
    await ctx.close();
  }

  /* ---------------------------------------------------------------- the break, the talk, tiredness */
  {
    // (All roads: the demo starts on Jalan Demo, a town road.)
    const { ctx, page, errors } = await open(browser, { focusLimit: 120, focusRoads: 'all', talkMode: 'tired', talkTopics: ['riddles', 'jokes'], simSpeed: 8 });
    // The demo road is short and busy with turns: let every moment count as quiet for this check.
    await page.evaluate(() => {
      const w = window.__app.alertWatch;
      const orig = w.update.bind(w);
      w.update = (x) => orig({ ...x, quiet: true });
      window.__app.sim.factor = 8;
      w.driven = 119.5 * 60_000;
    });
    // (Between midnight and 6 am the limit comes a quarter sooner, so it may already be past.)
    const limitSaid = await waitSaid(page, /^You have been driving for (2 hours|1 hour 55 minutes)(, sir)?\. Time for a break of at least 15 minutes\./);
    const after = await page.evaluate(() => ({ tones: window.__tones.slice(), chip: window.__app.el.alertChip.hidden ? null : window.__app.el.alertChip.innerText.replace(/\s+/g, ' '), state: window.__app.el.alertChip.dataset.state }));
    check('at the focus limit: a tone and "You have been driving for 2 hours. Time for a break"', limitSaid && after.tones.includes('camera'), { tones: after.tones, spoken: await spoken(page) });
    check('the break chip shows the driving time and Find R&R', /Time for a break/.test(after.chip ?? '') && /(Driving )?(2 hours|1 hour 55 minutes)/.test(after.chip ?? '') && /Find R&R/.test(after.chip ?? '') && after.state === 'due', after.chip);
    await page.screenshot({ path: join(OUT, '02-break-chip.png') });
    // The talk starts a few minutes (of the sped-up drive) later.
    await page.evaluate(() => (window.__app.alertWatch.nextTalk = 1));
    const talked = await waitSaid(page, /^I will chat a little to help you stay awake(, sir)?\./, 30_000);
    const talk = (await spoken(page)).find((t) => t.startsWith('I will chat'));
    check('the first chat says why, then a joke or riddle', talked && /stay awake(, sir)?\. (Here is a joke\.|Joke time\.|A quick one for you\.|This one might make you smile\.|Riddle time\. Have a think\.|Here is a riddle\.|Quick quiz\.|Try this one\.) .{10,}/.test(talk ?? ''), talk);
    await page.waitForFunction(() => window.__spoken.some((t) => t.startsWith('Once more: ')), null, { timeout: 15_000 }).catch(() => {});
    const again = (await spoken(page)).find((t) => t.startsWith('Once more: '));
    check('then says it again ("Once more: …"), so it is not missed', !!again && (talk ?? '').endsWith(again.slice('Once more: '.length)), { talk, again });
    // From here on at normal speed, so a riddle's wait for its answer does not use up the short
    // demo road before the tiredness steps.
    await page.evaluate(() => window.__app.sim && (window.__app.sim.factor = 1));
    if (/\?$/.test(talk ?? '')) {
      const answered = await waitSaid(page, /^The answer: /, 40_000);
      check('a riddle’s answer follows a few seconds later', answered, await spoken(page));
    }
    // Guidance cuts in over the talk.
    const cut = await page.evaluate(() => {
      const a = window.__app;
      let urgent = null;
      const orig = a.voice.speak.bind(a.voice);
      a.voice.speak = (t, l, u) => {
        urgent = u;
        a.voice.speak = orig;
      };
      a.talkUntil = Date.now() + 5000;
      a.say('In 500 metres, keep left.', false);
      return urgent;
    });
    check('guidance cuts in over a joke instead of waiting for it', cut === true, cut);
    // Find R&R lists the rest areas along the route.
    await page.click('.alert-find');
    await page.waitForFunction(() => window.__app.navOverlay === 'search', null, { timeout: 5000 }).catch(() => {});
    const find = await page.evaluate(() => ({ overlay: window.__app.navOverlay, title: window.__app.resultsTitle }));
    check('Find R&R opens the rest areas along the route', find.overlay === 'search' && /Rest|R&R/i.test(find.title), find);
    await page.evaluate(() => {
      window.__app.navOverlay = null;
      window.__app.renderSheet();
    });

    // The tiredness warning.
    await page.evaluate(() => window.__app.sayAlertEvent({ kind: 'drowsy', driven: 125 * 60_000, signs: ['wander', 'speed'] }, window.__app.engine.progress.s));
    await waitSaid(page, /^Stay alert(, sir)?\. Your car seems to be wandering in the lane\./, 8000);
    await page.evaluate(() => (window.__app.alertWatch.drowsyAt = window.__app.alertClock));
    await sleep(800);
    const drowsy = await page.evaluate(() => ({ tones: window.__tones.slice(), state: window.__app.el.alertChip.dataset.state, chip: window.__app.el.alertChip.innerText.replace(/\s+/g, ' ') }));
    check('signs of tiredness: the wake-up tone and "Stay alert. Your car seems to be wandering in the lane"', drowsy.tones.includes('wake'), drowsy.tones);
    check('the chip turns red: Signs of tiredness', drowsy.state === 'drowsy' && /Signs of tiredness/.test(drowsy.chip), drowsy);
    await page.screenshot({ path: join(OUT, '03-tired-chip.png') });

    // The simulator's tired driver drifts across the lane.
    const drift = await page.evaluate(async () => {
      const a = window.__app;
      const sim = a.sim;
      // What the simulator and the engine are doing, so a failure says why.
      const look = () => ({ s: Math.round(sim.s), len: Math.round(sim.route.line.length), ticking: !!sim.timer, paused: sim.paused, prog: a.engine.progress ? Math.round(a.engine.progress.s) : null, fixAge: a.lastFix ? Date.now() - a.lastFix.time : null });
      // In the demo's tunnels the simulator, like a phone, has no GPS, and the app carries the car
      // along the road line itself (offset exactly 0). So the drift is watched on a stretch with no
      // tunnel: the first one ahead long enough for 12 s, else the first from the start.
      const len = sim.route.line.length;
      const gaps = [...sim.outages].sort((p, q) => p[0] - q[0]).concat([[len, len]]);
      const openFrom = (start) => {
        let at = start;
        for (const [g0, g1] of gaps) {
          if (g1 < at) continue;
          if (g0 - at >= 550) return at + 50;
          at = Math.max(at, g1 + 30);
        }
        return null;
      };
      const from = openFrom(sim.s) ?? openFrom(0);
      sim.paused = false;
      if (from != null) sim.jumpTo(from);
      const before = { ...look(), from, gaps: sim.outages.map(([g0, g1]) => [Math.round(g0), Math.round(g1)]) };
      sim.tired = 1;
      sim.factor = 1;
      const out = [];
      const states = [];
      for (let i = 0; i < 24; i++) {
        await new Promise((r) => setTimeout(r, 500));
        out.push(a.engine.progress?.offset ?? 0);
        if (i % 6 === 5) states.push(look());
      }
      sim.tired = 0;
      return { out, before, states };
    });
    const offsets = drift.out;
    const spread = Math.max(...offsets) - Math.min(...offsets);
    check('the simulator’s tired driver drifts across the lane', spread > 1.5, { offsets: offsets.map((o) => o.toFixed(2)), before: drift.before, states: drift.states });

    // A 15-minute gap is a break.
    await page.evaluate(() => {
      const a = window.__app;
      a.alertLastFix -= 16 * 60_000;
    });
    await page.waitForFunction(() => window.__app.alertWatch.driven < 60_000, null, { timeout: 5000 }).catch(() => {});
    const rest = await page.evaluate(() => ({ driven: window.__app.alertWatch.driven, chip: window.__app.el.alertChip.hidden, toast: document.querySelector('.toast')?.textContent ?? '' }));
    check('a 15-minute stop is a break: the clock starts again and the chip goes', rest.driven < 60_000 && rest.chip && /Break taken/.test(rest.toast), rest);
    check('no page errors on the drive', errors.length === 0, errors.slice(0, 3));
    await ctx.close();
  }

  /* ---------------------------------------------------------------- highways only (the default) */
  {
    const { ctx, page, errors } = await open(browser, { focusLimit: 120, talkMode: 'off', simSpeed: 8 });
    await page.evaluate(() => {
      const a = window.__app;
      const orig = a.alertWatch.update.bind(a.alertWatch);
      a.alertWatch.update = (x) => orig({ ...x, quiet: true });
      a.sim.factor = 8;
      a.sim.speedAt = () => 60 / 3.6;
      a.sim.jumpTo(30);
      a.alertWatch.driven = 119.5 * 60_000;
    });
    // 8 s at 8 times: over a minute of driving on Jalan Demo, which does not count.
    await sleep(8000);
    const town = await page.evaluate(() => ({ driven: window.__app.alertWatch.driven / 60_000, highwayOnly: window.__app.alertWatch.config.highwayOnly, said: window.__spoken.filter((t) => /driving for/.test(t)) }));
    check('highways only: on Jalan Demo the clock waits and no break reminder comes', town.highwayOnly === true && Math.abs(town.driven - 119.5) < 0.05 && town.said.length === 0, town);
    await page.evaluate(() => {
      const a = window.__app;
      a.sim.speedAt = () => 100 / 3.6;
      a.sim.jumpTo(a.speedData.info.limits.find((l) => l.kmh === 110).s0 + 20);
    });
    const onE1 = await waitSaid(page, /^You have been driving for [^.]+\. Time for a break/, 20_000);
    check('and on E1 it counts, and the reminder comes at the limit', onE1, await spoken(page));
    check('no page errors (highways only)', errors.length === 0, errors.slice(0, 3));
    await ctx.close();
  }

  /* ---------------------------------------------------------------- 5 minutes at a petrol station */
  {
    const { ctx, page, errors } = await open(browser, { focusLimit: 120, focusRoads: 'all', talkMode: 'off', simSpeed: 8 });
    await page.evaluate(() => {
      const a = window.__app;
      a.sim.factor = 8;
      a.sim.speedAt = () => 0;
      a.sim.jumpTo(30);
      a.alertWatch.driven = 50 * 60_000;
    });
    await sleep(800);
    // Standing at the roadside (a rest stop with no place there) for 5 minutes of the drive: still driving.
    const stand = (kind) =>
      page.evaluate((kind) => {
        const a = window.__app;
        a.rest.resting = { since: Date.now() - (5.1 * 60_000) / a.sim.factor, at: a.lastFix.lngLat, place: kind ? { kind, name: 'Petronas Demo' } : null };
      }, kind);
    await stand(null);
    await sleep(1500);
    const roadside = await page.evaluate(() => window.__app.alertWatch.driven / 60_000);
    check('5 minutes stopped at the roadside is not a break', roadside > 50, roadside);
    await stand('fuel');
    await page.waitForFunction(() => window.__app.alertWatch.driven < 60_000, null, { timeout: 5000 }).catch(() => {});
    const fuel = await page.evaluate(() => ({ driven: window.__app.alertWatch.driven, toast: document.querySelector('.toast')?.textContent ?? '' }));
    check('5 minutes at a petrol station is a break: the clock starts again', fuel.driven < 60_000 && /Break taken/.test(fuel.toast), fuel);
    check('no page errors (rest stop)', errors.length === 0, errors.slice(0, 3));
    await ctx.close();
  }

  /* ---------------------------------------------------------------- the refresh melody on highways */
  {
    const { ctx, page, errors } = await open(browser, { focusLimit: 0, talkMode: 'off' });
    await page.evaluate(() => {
      const w = window.__app.alertWatch;
      const orig = w.update.bind(w);
      w.update = (x) => orig({ ...x, quiet: true });
    });
    // On Jalan Demo (a town road): none, however long the count.
    await page.evaluate(() => {
      const a = window.__app;
      a.sim.speedAt = () => 60 / 3.6;
      a.sim.jumpTo(30);
      a.alertWatch.highwayMs = 20 * 60_000;
    });
    await sleep(4000);
    const town = await page.evaluate(() => ({ melodies: window.__melodies.slice(), config: window.__app.alertWatch.config }));
    check('no melody on a town road', town.melodies.length === 0 && town.config.refreshMin === 15, town);
    // On E1: once its 15 minutes of highway driving are up.
    await page.evaluate(() => {
      const a = window.__app;
      a.sim.speedAt = () => 100 / 3.6;
      // (The jump itself is a position update: start its count from nothing first.)
      a.alertWatch.highwayMs = 0;
      a.sim.jumpTo(a.speedData.info.limits.find((l) => l.kmh === 110).s0 + 20);
      a.alertWatch.highwayMs = 14.95 * 60_000;
    });
    const played = await page.waitForFunction(() => window.__melodies.length > 0, null, { timeout: 20_000, polling: 200 }).then(() => true, () => false);
    const after = await page.evaluate(() => ({ melodies: window.__melodies.slice(), count: window.__app.alertWatch.highwayMs }));
    check('on E1 the melody plays once 15 minutes of highway driving are up, and its count starts again', played && after.melodies.length === 1 && after.count < MIN, after);
    check('no page errors (melody)', errors.length === 0, errors.slice(0, 3));
    await ctx.close();
  }

  /* ---------------------------------------------------------------- the speed guide by road and the toll reminder */
  {
    const { ctx, page, errors } = await open(browser, { speedHighway: false, speedTown: true });
    const at = (where, kmh) =>
      page.evaluate(
        ([where, kmh]) => {
          const a = window.__app;
          const i = a.speedData.info;
          const s = where === 'e1' ? i.limits.find((l) => l.kmh === 110).s0 + 20 : 30;
          a.sim.speedAt = () => kmh / 3.6;
          a.sim.jumpTo(s);
        },
        [where, kmh],
      );
    await sleep(1500);
    const town = await page.evaluate(() => window.__app.engine.progress.speedo.limit?.kmh ?? null);
    // The toll plaza on the demo expressway ramp: the reminder on the way.
    await page.waitForFunction(() => window.__app.engine.tolls.length > 0, null, { timeout: 15_000 }).catch(() => {});
    const plaza = await page.evaluate(() => window.__app.engine.tolls[0]?.s ?? null);
    await page.evaluate((s) => {
      const a = window.__app;
      a.sim.speedAt = () => 90 / 3.6;
      a.sim.jumpTo(Math.max(0, s - 1900));
    }, plaza);
    const toll = await waitSaid(page, /^(Plaza Tol Demo in|Toll plaza in|Toll plaza ahead)/, 40_000);
    check('the toll reminder is spoken on the way to the plaza', plaza != null && toll, (await spoken(page)).filter((t) => /[Tt]oll|Plaza/.test(t)));
    await page.evaluate(() => {
      window.__mark = window.__spoken.length;
      window.__tones = [];
    });
    await at('e1', 125);
    await sleep(3500);
    const hw = await page.evaluate(() => ({ limit: window.__app.engine.progress.speedo.limit, sign: window.__app.el.speed.querySelector('.spd-sign').hidden, tones: window.__tones.slice(), spoken: window.__spoken.slice(window.__mark).filter((t) => /speed limit/i.test(t)) }));
    check('speed guide off on highways: still on Jalan Demo (80)', town === 80, town);
    check('and no sign or warning on E1, even at 125 km/h', hw.limit === null && hw.sign && !hw.tones.includes('over') && hw.spoken.length === 0, hw);

    check('no page errors', errors.length === 0, errors.slice(0, 3));
    await ctx.close();
  }

  writeFileSync(join(OUT, 'results.json'), JSON.stringify({ results }, null, 2));
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  await browser.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
