import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  arrivalNearSpeech,
  arrivalSpeech,
  catalogPack,
  describeStep,
  forkSpeech,
  joinSpeech,
  LANGS,
  lanePhrase,
  lanesFromLeft,
  speedSpeech,
  speedWords,
  spokenInstruction,
  stoppedNearSpeech,
  t as uiText,
  tollSpeech,
  tollTitle,
  tunnelLabels,
  tunnelSpeech,
  turnSidePhrase,
  type LangCode,
  type UiKey,
  type Units,
} from '../src/routing/instructions';
import { CATALOGS } from '../src/i18n/index';
import { EN_REF } from '../src/i18n/en';
import type { Catalog } from '../src/i18n/catalog';
import * as E from '../src/i18n/engine';
import { isHand, LANGUAGES, type CatLang } from '../src/i18n/langs';
import type { Lane, Modifier, Step } from '../src/routing/types';
import type { LaneState } from '../src/nav/lanes';
import type { TollPay } from '../src/nav/tollPay';
import { payWords } from '../src/nav/tollPay';
import type { SpeedPrompt } from '../src/nav/speedWatch';
import type { TunnelState } from '../src/nav/tunnels';
import type { IncidentKind, NewsKind, RouteIncident } from '../src/traffic/types';
import { clearSpeech, etaChangeSpeech, fasterSpeech, kindName, nearSpeech, newsKindName, summarySpeech, tt, warningSpeech, type TrafficKey } from '../src/traffic/texts';
import { chipWords, drivenWords, drowsySpeech, limitSpeech, remindSpeech, restedText, restGoingSpeech, restGuideSpeech, restGuideWords, restNearSpeech } from '../src/talk/speech';
import { pretripWords, restWords, spokenDuration } from '../src/voice/persona';
import { compass } from '../src/pins/heading';
import { profilePhrase } from '../src/ui/profileView';
import type { Facility } from '../src/nav/restGuide';
import type { ProfileKind } from '../src/junction/scene';

/* ------------------------------------------------------------------ what the app says, case by case */

const lanes = (...valid: boolean[]): Lane[] => valid.map((v) => ({ indications: [], valid: v }));

function step(over: Partial<Step>): Step {
  return {
    index: 3,
    type: 'turn',
    location: [101.6, 3.1],
    bearingBefore: 0,
    bearingAfter: 90,
    name: '',
    drivingSide: 'left',
    distance: 1000,
    duration: 40,
    intersections: [{ location: [101.6, 3.1], bearings: [180, 90], entry: [false, true], in: 0, out: 1 }],
    s: 5000,
    ...over,
  } as Step;
}

function split(ahead: number[], take: number, over: Partial<Step> = {}, laneData?: Lane[]): Step {
  const bearings = [180, ...ahead.map((d) => (d + 360) % 360)];
  return step({
    type: 'fork',
    modifier: ahead[take] < 0 ? 'slight left' : ahead[take] > 0 ? 'slight right' : 'straight',
    bearingAfter: bearings[take + 1],
    destinations: 'E35: Kuala Lumpur, Sungai Buloh',
    intersections: [{ location: [101.6, 3.1], bearings, entry: bearings.map((_, i) => i !== 0), in: 0, out: take + 1, ...(laneData ? { lanes: laneData } : {}) }],
    ...over,
  });
}

const MODS: Modifier[] = ['uturn', 'sharp right', 'right', 'slight right', 'straight', 'slight left', 'left', 'sharp left'];

/** Steps of every kind, with and without a road, a destination, a side. */
function steps(): Record<string, Step> {
  const out: Record<string, Step> = {};
  for (const b of [0, 45, 90, 135, 180, 225, 270, 315]) {
    out[`depart ${b}`] = step({ type: 'depart', bearingAfter: b, name: b % 90 ? 'Jalan Ampang' : '' });
  }
  out.arrive = step({ type: 'arrive' });
  out['arrive left'] = step({ type: 'arrive', modifier: 'left' });
  out['arrive right'] = step({ type: 'arrive', modifier: 'right' });
  out.waypoint = step({ type: 'arrive', waypoint: 2 } as Partial<Step>);
  for (const m of MODS) {
    out[`turn ${m}`] = step({ type: 'turn', modifier: m });
    out[`turn ${m} road`] = step({ type: 'turn', modifier: m, name: 'Jalan Tun Razak' });
    out[`turn ${m} toward`] = step({ type: 'turn', modifier: m, destinations: 'Petaling Jaya' });
    out[`turn ${m} both`] = step({ type: 'turn', modifier: m, name: 'Jalan Tun Razak', destinations: 'Petaling Jaya' });
    out[`continue ${m}`] = step({ type: 'continue', modifier: m, name: 'Lebuhraya Persekutuan' });
    out[`end ${m}`] = step({ type: 'end of road', modifier: m, destinations: 'Klang' });
  }
  out['keep left'] = step({ type: 'new name', modifier: 'slight left', destinations: 'E1: Ipoh' });
  out['keep right bare'] = step({ type: 'continue', modifier: 'slight right' });
  out['fork right'] = step({ type: 'fork', modifier: 'slight right', destinations: 'Seremban', intersections: [] });
  out['fork straight'] = step({ type: 'fork', modifier: 'straight', name: 'E2', intersections: [] });
  out['exit 114 left'] = step({ type: 'off ramp', modifier: 'slight left', exits: '114', destinations: 'E2: Nilai, KLIA' });
  out['exit right'] = step({ type: 'off ramp', modifier: 'slight right', destinations: 'Bangi' });
  out['exit bare'] = step({ type: 'off ramp' });
  out['ramp left'] = step({ type: 'on ramp', modifier: 'slight left', destinations: 'Kuala Lumpur' });
  out['ramp bare'] = step({ type: 'on ramp', modifier: 'straight' });
  out['merge right'] = step({ type: 'merge', modifier: 'slight right', name: 'E1' });
  out['merge bare'] = step({ type: 'merge', destinations: 'Ipoh' });
  out['roundabout 2'] = step({ type: 'roundabout', exit: 2, name: 'Jalan Sultan' } as Partial<Step>);
  out['roundabout 3 named'] = step({ type: 'roundabout', exit: 3, rotaryName: 'Bulatan Kampung Pandan' } as Partial<Step>);
  out['roundabout 1'] = step({ type: 'rotary', exit: 1 } as Partial<Step>);
  out['exit roundabout'] = step({ type: 'exit roundabout', name: 'Jalan Pahang' });
  out['exit rotary bare'] = step({ type: 'exit rotary' });
  return out;
}

function laneState(over: Record<string, unknown>, target: Record<string, unknown>): LaneState {
  const st = step({ type: 'off ramp', modifier: 'slight left', exits: '114', destinations: 'Nilai' });
  return {
    target: { step: st, count: 4, from: 0, to: 0, side: 'left', known: true, worst: 1, checkable: true, adviseAt: 1000, fromS: 4000, fast: true, label: 'exit', viaTunnel: null, ...target },
    dist: 900,
    status: 'advise',
    current: null,
    move: null,
    changes: 1,
    ...over,
  } as unknown as LaneState;
}

const INCIDENTS: IncidentKind[] = ['accident', 'jam', 'closure', 'laneClosed', 'roadworks', 'flooding', 'weather', 'hazard', 'breakdown', 'other'];
const NEWS: NewsKind[] = ['accident', 'jam', 'closure', 'flood', 'roadworks', 'other'];
const PAYS: TollPay[] = ['tng', 'etc', 'easypass', 'etoll', 'phrfid', 'vietc', 'hipass', 'etag', 'hketoll', 'fastag', 'mtag', 'generic', 'none'];
const FACS: Facility[][] = [[], ['fuel'], ['fuel', 'food'], ['fuel', 'ev', 'food', 'toilets', 'prayer']];
const PROFILES: (ProfileKind | 'm' | 'ft')[] = ['flyover', 'ascend', 'underpass', 'tunnel', 'descend', 'level', 'uphill', 'downhill', 'flat', 'm', 'ft'];

/** Everything the app says or shows while driving, for one language. */
function sayings(lang: LangCode): Record<string, string> {
  const out: Record<string, string> = {};
  const units: Units[] = ['metric', 'imperial'];
  for (const [k, st] of Object.entries(steps())) {
    out[`action ${k}`] = describeStep(st, lang).action;
    out[`now ${k}`] = spokenInstruction(st, null, lang, 'metric');
    for (const d of [80, 300, 960, 1000, 1500, 2400]) out[`in ${d} ${k}`] = spokenInstruction(st, d, lang, 'metric');
    for (const d of [100, 500, 1609, 4000]) out[`in ${d}i ${k}`] = spokenInstruction(st, d, lang, 'imperial');
  }
  // Forks: two, three or four ways on, with lanes or without, toward a place, onto a road, or neither.
  const forks: Record<string, Step> = {
    'two right lanes': split([-20, 20], 1, {}, lanes(false, false, true, true)),
    'two left one lane': split([-20, 20], 0, {}, lanes(true, false, false)),
    'three middle road': split([-25, 0, 25], 1, { destinations: '', name: 'Jalan Duta' }, lanes(false, true, false, false)),
    'three right range': split([-25, 0, 25], 2, {}, lanes(false, true, true, true, false)),
    'four second bare': split([-40, -12, 12, 40], 1, { destinations: '' }),
    'two lane road': split([-20, 20], 0, {}, lanes(true, false)),
  };
  for (const [k, st] of Object.entries(forks)) {
    out[`fork now ${k}`] = forkSpeech(st, null, lang, 'metric') ?? '';
    out[`fork in ${k}`] = forkSpeech(st, 1000, lang, 'metric') ?? '';
  }
  // Lanes.
  const labels: [string, Record<string, unknown>][] = [
    ['exit 114', { label: 'exit' }],
    ['exit bare', { label: 'exit', step: step({ type: 'off ramp' }) }],
    ['ramp', { label: 'ramp' }],
    ['junction', { label: 'junction' }],
    ['turn left', { label: 'turn', step: step({ type: 'turn', modifier: 'left' }) }],
    ['turn right', { label: 'turn', step: step({ type: 'turn', modifier: 'sharp right' }) }],
    ['split', { label: 'split' }],
  ];
  const groups: [string, Record<string, unknown>][] = [
    ['left 1', { side: 'left', from: 0, to: 0 }],
    ['right 2', { side: 'right', from: 2, to: 3 }],
    ['middle 1', { side: 'middle', from: 1, to: 1 }],
    ['middle 2', { side: 'middle', from: 1, to: 2 }],
    ['left unknown', { side: 'left', known: false }],
  ];
  const tunnel = { viaTunnel: { fromS: 4500 } };
  for (const [lk, lt] of labels) {
    for (const [gk, gt] of groups) {
      for (const pre of [false, true]) {
        const tgt = { ...lt, ...gt, ...(pre ? tunnel : {}) };
        const key = `${lk} ${gk}${pre ? ' tunnel' : ''}`;
        const base = laneState({}, tgt);
        out[`lane hint ${key}`] = lanePhrase('hint', base, lang, 'metric');
        out[`lane early ${key}`] = lanePhrase('early', base, lang, 'metric');
        out[`lane early i ${key}`] = lanePhrase('early', { ...base, dist: 1600 }, lang, 'imperial');
        out[`lane cue ${key}`] = lanePhrase('cue', base, lang, 'metric');
        for (const n of [1, 2]) {
          for (const move of ['left', 'right'] as const) {
            const wrong = { ...base, status: 'wrong', move, changes: n } as LaneState;
            out[`lane wrong ${key} ${n} ${move}`] = lanePhrase('wrong', wrong, lang, 'metric');
            out[`lane cue wrong ${key} ${n} ${move}`] = lanePhrase('cue', wrong, lang, 'metric');
          }
        }
      }
    }
  }
  out['lane late'] = lanePhrase('late', laneState({ status: 'late' }, {}), lang, 'metric');
  out['lane cue ok'] = lanePhrase('cue', laneState({ status: 'ok' }, {}), lang, 'metric');
  out['lane cue late'] = lanePhrase('cue', laneState({ status: 'late' }, {}), lang, 'metric');
  for (const sp of [
    { from: 1, to: 1, count: 4 },
    { from: 2, to: 3, count: 4 },
    { from: 1, to: 3, count: 5 },
    { from: 0, to: 0, count: 2 },
    { from: 1, to: 1, count: 2 },
    { from: 0, to: 0, count: 3 },
  ]) {
    out[`lanes ${JSON.stringify(sp)}`] = lanesFromLeft(sp, lang);
    out[`lanes bare ${JSON.stringify(sp)}`] = lanesFromLeft(sp, lang, false);
  }
  out['turnSide left'] = turnSidePhrase('left', lang);
  out['turnSide right'] = turnSidePhrase('right', lang);
  out['join'] = joinSpeech('Speed camera in 500 metres', 'Slow down.', lang);
  out['join stop'] = joinSpeech('Speed camera in 500 metres.', 'Slow down.', lang);
  // Tolls.
  for (const name of [null, 'Plaza Tol Sungai Besi', 'Sungai Besi', 'Gombak Toll Plaza']) out[`toll title ${name}`] = tollTitle(name, lang);
  for (const pay of PAYS) {
    for (const kind of ['early', 'mid', 'near'] as const) {
      for (const name of [null, 'Sungai Besi']) {
        const st = { plaza: { id: 'p', s: 9000, at: [101.7, 3.0], name }, dist: kind === 'early' ? 2000 : kind === 'mid' ? 800 : 200 };
        out[`toll ${kind} ${pay} ${name}`] = tollSpeech(kind, st as never, pay, lang, 'metric');
      }
    }
    out[`pay ${pay}`] = JSON.stringify(payWords(pay, lang));
  }
  // Speed.
  const prompts: SpeedPrompt[] = [
    { kind: 'speedNear', key: 'a', limit: 90 },
    { kind: 'speedOver', key: 'b', limit: 110 },
    { kind: 'camera', key: 'c', limit: 90, dist: 600 },
    { kind: 'camera', key: 'd', limit: null, dist: 300, over: true },
    { kind: 'camera', key: 'e', limit: 80, dist: 800, over: true },
    { kind: 'cameraOver', key: 'f', limit: 90 },
    { kind: 'checkStart', key: 'g', limit: 110, dist: 12000 },
    { kind: 'checkStart', key: 'h', limit: null, dist: 4000 },
    { kind: 'checkEnd', key: 'i', limit: 110 },
  ] as SpeedPrompt[];
  for (const p of prompts) for (const u of units) out[`speed ${p.key} ${u}`] = speedSpeech(p, lang, u);
  out['speed words'] = JSON.stringify(speedWords(lang));
  // Arrival.
  out['arrived'] = arrivalSpeech(lang);
  out['arrived left'] = arrivalSpeech(lang, 'left');
  out['arrived right'] = arrivalSpeech(lang, 'right');
  out['arriving'] = arrivalNearSpeech(300, lang, 'metric');
  out['arriving left'] = arrivalNearSpeech(250, lang, 'metric', 'left');
  out['arriving right i'] = arrivalNearSpeech(250, lang, 'imperial', 'right');
  out['stopped near'] = stoppedNearSpeech(180, lang, 'metric');
  // Tunnels.
  for (const name of [null, 'SMART Tunnel']) {
    for (const length of [400, 1200, 3000]) {
      const t = { span: { id: 't', fromS: 1000, toS: 1000 + length, length, entrance: [101.7, 3.1], name, names: {}, highway: 'motorway', source: 'osm' }, phase: 'ahead', dist: 500, toExit: 500 + length, progress: 0 } as unknown as TunnelState;
      out[`tunnel ${name} ${length}`] = tunnelSpeech(t, lang, 'metric');
    }
  }
  const tl = tunnelLabels(lang);
  out['tunnel labels'] = JSON.stringify({ ...tl, length: tl.length('1.2 km') });
  // Traffic.
  for (const kind of INCIDENTS) {
    for (const delay of [0, 300]) {
      const i = { id: 'i', kind, delay, s: 3000, endS: 4000 } as unknown as RouteIncident;
      out[`warn ${kind} ${delay}`] = warningSpeech(i, 2500, lang, 'metric');
    }
    out[`near ${kind}`] = nearSpeech(kind, 800, lang, 'metric');
    out[`kind ${kind}`] = kindName(lang, kind);
  }
  for (const k of NEWS) out[`news kind ${k}`] = newsKindName(lang, k);
  for (const k of Object.keys(EN_REF.traffic.ui) as TrafficKey[]) out[`tt ${k}`] = tt(lang, k, { m: '7', d: '2 km', t: '10:15', s: '9', via: 'E2', a: 'Bangi', b: 'Kajang' });
  out['faster'] = fasterSpeech(420, lang);
  out['faster auto'] = fasterSpeech(420, lang, 10);
  out['summary'] = summarySpeech(600, '10:45', lang);
  out['summary none'] = summarySpeech(30, '10:45', lang);
  out['clear'] = clearSpeech(lang);
  out['later'] = etaChangeSpeech(480, '11:05', lang);
  out['earlier'] = etaChangeSpeech(-480, '10:35', lang);
  // Breaks.
  const H = 3_600_000;
  for (const ms of [45 * 60_000, H, H + 4 * 60_000, H + 7 * 60_000, 2 * H + 15 * 60_000, 4 * H + 30 * 60_000]) out[`driven ${ms}`] = drivenWords(ms, lang);
  const rest = { name: 'R&R Ayer Keroh', dist: 12000 };
  for (const r of [null, rest]) {
    out[`limit ${!!r}`] = limitSpeech(2 * H, r, lang, 'metric');
    for (const level of [1, 2, 3] as const) out[`remind ${level} ${!!r}`] = remindSpeech(2 * H + 30 * 60_000, level, r, lang, 'metric');
    out[`drowsy wander ${!!r}`] = drowsySpeech(['wander'], lang, r, 'metric');
    out[`drowsy speed ${!!r}`] = drowsySpeech(['speed'], lang, r, 'metric');
  }
  out['rested'] = restedText(lang);
  out['chip'] = JSON.stringify(chipWords(lang));
  // The R&R guide.
  out['rr words'] = JSON.stringify(restGuideWords(lang));
  for (const side of ['left', 'right', 'over'] as const) {
    for (const fac of FACS) {
      for (const name of ['', 'R&R Dengkil']) {
        for (const due of [false, true]) out[`rr ${side} ${fac.join('+')} ${name} ${due}`] = restGuideSpeech({ name, dist: 2000, side, facilities: fac }, due, lang, 'metric');
      }
    }
    out[`rr going ${side}`] = restGoingSpeech('R&R Dengkil', side, lang);
    out[`rr going bare ${side}`] = restGoingSpeech('', side, lang);
  }
  // With the lane its way in leaves from, and the reminder about 1 km before it.
  for (const lane of ['left', 'right'] as const) {
    for (const name of ['', 'R&R Dengkil']) {
      for (const due of [false, true]) out[`rr lane ${lane} ${name} ${due}`] = restGuideSpeech({ name, dist: 2000, side: 'over', facilities: ['fuel', 'food'], lane }, due, lang, 'metric');
      out[`rr near ${lane} ${name}`] = restNearSpeech(name, lane, lang);
    }
  }
  // The voice's plain words, the junction view, compass.
  for (const sec of [300, 3600, 5400, 7260]) out[`duration ${sec}`] = spokenDuration(sec, lang);
  for (const pay of PAYS) out[`pretrip ${pay}`] = JSON.stringify(pretripWords(lang, pay));
  out['rest words'] = JSON.stringify(restWords(lang));
  for (const k of PROFILES) out[`profile ${k}`] = profilePhrase(k as ProfileKind, lang);
  for (let h = 0; h < 360; h += 45) {
    out[`compass ${h}`] = compass(h, lang);
    out[`compass long ${h}`] = compass(h, lang, true);
  }
  for (const k of Object.keys(LANGS.en.ui) as UiKey[]) out[`ui ${k}`] = uiText(lang, k, { d: '3 km', n: '2', dir: 'NE' });
  return out;
}

/* ------------------------------------------------------------------ the engine against the English */

describe('the catalog engine', () => {
  let german: Catalog;
  beforeAll(() => {
    // The English reference, run as if it were a catalog language.
    german = CATALOGS.de;
    CATALOGS.de = EN_REF;
    LANGS.de = catalogPack(EN_REF);
  });
  afterAll(() => {
    CATALOGS.de = german;
    LANGS.de = catalogPack(german);
  });

  it('puts the English reference together into exactly the English the app speaks and shows', () => {
    const en = sayings('en');
    const ref = sayings('de');
    const diff = Object.keys(en).filter((k) => en[k] !== ref[k]).map((k) => `${k}\n  en:  ${en[k]}\n  ref: ${ref[k]}`);
    expect(diff.slice(0, 40).join('\n')).toBe('');
    expect(Object.keys(en).length).toBeGreaterThan(900);
  });
});

/* ------------------------------------------------------------------ each language's catalog */

/** Every string in a catalog, by its path ("m.turn", "ui.search"). */
function leaves(x: unknown, path = ''): [string, string][] {
  if (typeof x === 'string') return [[path, x]];
  if (Array.isArray(x)) return x.flatMap((v, i) => leaves(v, `${path}[${i}]`));
  if (x && typeof x === 'object') return Object.entries(x).flatMap(([k, v]) => leaves(v, path ? `${path}.${k}` : k));
  return [];
}
const holes = (t: string) => [...t.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

const CAT_LANGS = LANGUAGES.map((l) => l.code).filter((c): c is CatLang => !isHand(c));

/** Words the language really does share with English ("Tunnel" in German, "rest area" on Indonesian toll roads). */
const SAME_WORD: Partial<Record<CatLang, string[]>> = {
  de: ['Tunnel', 'Start'],
  id: ['Pin', 'Rest area'],
  fil: ['Pin', 'Toll plaza'],
};

describe('the languages from catalogs', () => {
  it('has a catalog for every language in the picker that is not written out in the code', () => {
    expect(CAT_LANGS.sort()).toEqual(Object.keys(CATALOGS).sort());
  });

  for (const lang of CAT_LANGS) {
    describe(lang, () => {
      const C = () => CATALOGS[lang]!;

      it('fills the same blanks as the English in every template', () => {
        const ref = new Map(leaves(EN_REF));
        const bad: string[] = [];
        // English puts no polite address into a sentence; the others put the address word in.
        const own: Record<string, string> = { 'persona.address': '{text}{w}' };
        const optional = (path: string) => path.startsWith('ordinals');
        for (const [path, text] of leaves(C())) {
          if (path === 'speech' || path === 'decimal' || optional(path)) continue;
          const want = ref.get(path);
          if (want == null) {
            bad.push(`${path}: not in the English`);
            continue;
          }
          const need = own[path] ?? want;
          if (holes(text).join() !== holes(need).join()) bad.push(`${path}: {${holes(text)}} for {${holes(need)}} in "${text}"`);
        }
        for (const path of ref.keys()) if (!optional(path) && !leaves(C()).some(([p]) => p === path)) bad.push(`${path}: missing`);
        expect(bad.join('\n')).toBe('');
      });

      it('says and shows everything with every blank filled', () => {
        const en = sayings('en');
        const all = sayings(lang);
        // Words that come as a set (the toll card, the chips) are checked word by word.
        const texts = (v: string): string[] => (v.startsWith('{') ? leaves(JSON.parse(v)).map(([, x]) => x) : [v]);
        const bad = Object.entries(all).filter(
          ([k, v]) => en[k] !== 'null' && texts(v).some((x) => !x.trim() || /[{}]|undefined|null|NaN|\s{2}/.test(x)),
        );
        expect(bad.slice(0, 12).map(([k, v]) => `${k}: ${v}`).join('\n')).toBe('');
      });

      it('is in its own language, not English left behind', () => {
        // Names, brands and units are the same everywhere, and a few words are the same in the language.
        const same = /^(\{\w+\}|[\d\s.,:/·+-]*|m|ft|km|N|E|S|W|NE|NW|SE|SW|EV)$/;
        const ref = new Map(leaves(EN_REF));
        const left = leaves(C()).filter(([p, v]) => ref.get(p) === v && !same.test(v) && !SAME_WORD[lang]?.includes(v) && /[A-Za-z]{3,}/.test(v.replace(/\{\w+\}/g, '')));
        expect(left.map(([k, v]) => `${k}: ${v}`).join('\n')).toBe('');
      });

      it('speaks with the voice of its own language', () => {
        expect(LANGS[lang].speechLang).toBe(C().speech);
        expect(C().speech.toLowerCase().startsWith(lang === 'zh-TW' ? 'zh-tw' : lang.toLowerCase())).toBe(true);
      });
    });
  }
});

/* ------------------------------------------------------------------ a few lines read by hand */

describe('reads naturally', () => {
  const st = step({ type: 'turn', modifier: 'right', name: 'Jalan Tun Razak' });
  it.each([
    ['zh', '前方500米，右转进入Jalan Tun Razak'],
    ['zh-TW', '前方500公尺，右轉進入Jalan Tun Razak'],
    ['ko', '500미터 앞에서 Jalan Tun Razak 방향 우회전하세요'],
    ['de', 'In 500 Meter: Rechts auf Jalan Tun Razak abbiegen'],
    ['id', 'Dalam 500 meter, belok kanan ke Jalan Tun Razak'],
    ['th', 'อีก 500 เมตร เลี้ยวขวาเข้าสู่ Jalan Tun Razak'],
    ['vi', 'Sau 500 mét, rẽ phải vào Jalan Tun Razak'],
    ['fil', 'Pagkalipas ng 500 metro, kumanan papunta sa Jalan Tun Razak'],
  ] as [LangCode, string][])('%s: a turn onto a road', (lang, said) => {
    expect(spokenInstruction(st, 500, lang, 'metric')).toBe(said);
  });

  it('counts lanes from the left in words a voice reads right', () => {
    expect(lanesFromLeft({ from: 0, to: 0, count: 4 }, 'vi')).toContain('thứ nhất');
    expect(lanesFromLeft({ from: 1, to: 1, count: 4 }, 'ko')).toContain('두 번째');
    expect(lanesFromLeft({ from: 2, to: 2, count: 4 }, 'de')).toContain('dritte');
  });

  it('says "keep straight" (not "keep left") where the road splits and the route goes straight on', () => {
    // TomTom's "straight on" at a split, with no bearings to tell the forks apart.
    const straight = step({ type: 'fork', modifier: 'straight', destinations: 'Klang', intersections: [] });
    expect(spokenInstruction(straight, 400, 'en', 'metric')).toBe('In 400 metres, keep straight toward Klang');
    expect(spokenInstruction(straight, 400, 'ms', 'metric')).toBe('Dalam 400 meter, terus lurus menghala ke Klang');
    expect(spokenInstruction(straight, 400, 'ja', 'metric')).toBe('400メートル先、Klang方面、直進です');
    for (const lang of LANGUAGES.map((l) => l.code)) expect(spokenInstruction(straight, null, lang, 'metric')).not.toBe(spokenInstruction(step({ type: 'continue', modifier: 'slight left', destinations: 'Klang' }), null, lang, 'metric'));
  });

  it('has a voice prompt for every slight left and right, in every language, saying which way', () => {
    // Each maneuver once bearing left and once bearing right: the two must not sound the same.
    const pairs: [string, (m: Modifier) => Step][] = [
      ['bear', (m) => step({ type: 'turn', modifier: m, name: 'Jalan Ampang' })],
      ['bear toward', (m) => step({ type: 'turn', modifier: m, destinations: 'Kuala Lumpur' })],
      ['keep', (m) => step({ type: 'continue', modifier: m, name: 'Jalan Tun Razak' })],
      ['keep, new name', (m) => step({ type: 'new name', modifier: m, destinations: 'Ipoh' })],
      ['fork', (m) => split([-15, 15], m === 'slight left' ? 0 : 1)],
      ['fork, no bearings', (m) => step({ type: 'fork', modifier: m, destinations: 'Seremban', intersections: [] })],
      ['exit', (m) => step({ type: 'off ramp', modifier: m, exits: '114', destinations: 'Nilai' })],
      ['ramp', (m) => step({ type: 'on ramp', modifier: m, destinations: 'Seremban' })],
    ];
    for (const lang of LANGUAGES.map((l) => l.code)) {
      for (const [what, make] of pairs) {
        for (const d of [400, null]) {
          const [l, r] = (['slight left', 'slight right'] as Modifier[]).map((m) => forkSpeech(make(m), d, lang, 'metric') ?? spokenInstruction(make(m), d, lang, 'metric'));
          expect(l, `${lang} ${what} ${d}`).not.toBe(r);
          for (const x of [l, r]) expect(x, `${lang} ${what} ${d}`).not.toMatch(/undefined|null|\{|\}/);
        }
      }
    }
  });

  it('keeps one engine sentence per catalog sentence (join adds the language’s own stop)', () => {
    const zh = CATALOGS.zh!;
    expect(E.join(zh, '前方有测速摄像头', '请减速。')).toBe('前方有测速摄像头。请减速。');
    const th = CATALOGS.th!;
    expect(E.join(th, 'ข้างหน้ามีกล้องตรวจจับความเร็ว', 'โปรดลดความเร็ว')).toBe('ข้างหน้ามีกล้องตรวจจับความเร็ว โปรดลดความเร็ว');
  });
});
