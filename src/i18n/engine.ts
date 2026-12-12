/**
 * Puts a language's catalog together into what the app says and shows (see catalog.ts): the
 * same choices as the hand-written English, Malay and Japanese make, with each language's own
 * templates and word order.
 */
import type { Modifier } from '../routing/types';
import type { Catalog, PayKind, Side3 } from './catalog';
import type { Facility } from '../nav/restGuide';
import type { IncidentKind } from '../traffic/types';

type Units = 'metric' | 'imperial';
type Side = 'left' | 'right';
type Vars = Record<string, string | number | undefined>;

/** Placeholders filled in, nothing else touched (fragments keep their spacing). */
export function sub(t: string, v: Vars = {}): string {
  return t.replace(/\{(\w+)\}/g, (_, k) => (v[k] == null ? '' : String(v[k])));
}

/** A whole sentence: placeholders filled in, spaces tidied. */
export function fill(t: string, v: Vars = {}): string {
  return sub(t, v)
    .replace(/ {2,}/g, ' ')
    .replace(/ +([,.!?;:。、，．！？។៕၊။])/g, '$1')
    .trim();
}

const ENDS = /[.!?。！？។៕။]$/;

/** Two sentences as one prompt, with the stop and gap the language uses. */
export function join(C: Catalog, a: string, b: string): string {
  if (!b) return a;
  if (!a) return b;
  return `${a}${ENDS.test(a) || !C.stop ? '' : C.stop}${C.gap}${b}`;
}

export function lowerFirst(C: Catalog, t: string): string {
  return C.lowerAfter && t ? t[0].toLowerCase() + t.slice(1) : t;
}

export function upperFirst(C: Catalog, t: string): string {
  return C.caps && t ? t[0].toUpperCase() + t.slice(1) : t;
}

/** "a, b and c". */
export function list(C: Catalog, xs: string[]): string {
  const ys = xs.filter(Boolean);
  if (ys.length < 2) return ys[0] ?? '';
  return `${ys.slice(0, -1).join(C.listSep)}${C.listAnd}${ys[ys.length - 1]}`;
}

export function ordinal(C: Catalog, n: number): string {
  return C.ordinals?.[n - 1] ?? sub(C.ordinal, { n });
}

function num(C: Catalog, v: number): string {
  return String(v).replace('.', C.decimal);
}

/** 960 m rounds to a kilometre, as the hand-written languages do. */
export function roundNice(m: number): number {
  if (m < 100) return Math.max(10, Math.round(m / 10) * 10);
  if (m < 500) return Math.round(m / 50) * 50;
  return Math.round(m / 100) * 100;
}

export function spokenDistance(C: Catalog, m: number, units: Units): string {
  if (units === 'imperial') {
    const mi = m / 1609.344;
    if (mi < 0.2) return sub(C.dist.ft, { n: Math.round((m * 3.28084) / 50) * 50 });
    const v = mi < 1 ? Math.round(mi * 4) / 4 : Math.round(mi * 10) / 10;
    return v === 1 ? C.dist.mi1 : sub(C.dist.mi, { n: num(C, v) });
  }
  if (roundNice(m) < 1000) return sub(C.dist.m, { n: roundNice(m) });
  const km = Math.round(m / 100) / 10;
  return km === 1 ? C.dist.km1 : sub(C.dist.km, { n: num(C, km) });
}

export function inDistance(C: Catalog, d: string, text: string): string {
  return fill(C.inDist, { d, text: lowerFirst(C, text) });
}

/* ------------------------------------------------------------------ maneuvers */

export type ManeuverKind =
  | 'depart'
  | 'arrive'
  | 'arriveSide'
  | 'waypoint'
  | 'turn'
  | 'uturn'
  | 'continue'
  | 'keep'
  | 'ramp'
  | 'exit'
  | 'merge'
  | 'roundabout'
  | 'roundaboutExit'
  | 'endOfRoad';

export interface ManeuverParts {
  dir?: Modifier;
  side?: Side;
  road?: string;
  toward?: string;
  exit?: string;
  n?: number;
  cardinal?: number;
}

/** An instruction, without its distance (starting with a capital where the script has them). */
export function build(C: Catalog, kind: ManeuverKind, p: ManeuverParts): string {
  return upperFirst(C, built(C, kind, p));
}

function built(C: Catalog, kind: ManeuverKind, p: ManeuverParts): string {
  const onto = p.road ? sub(C.frag.onto, { road: p.road }) : '';
  // As in English: "toward" falls back to the road taken.
  const toward = p.toward ? sub(C.frag.toward, { toward: p.toward }) : onto;
  const where = onto || toward;
  const atSide = p.side ? sub(C.frag.atSide, { side: C.side[p.side] }) : '';
  const v: Vars = {
    onto,
    toward,
    where,
    atSide,
    dir: C.dir[p.dir ?? 'straight'],
    side: p.side ? C.side[p.side] : '',
    card: C.cardinal[p.cardinal ?? 0],
    exit: p.exit,
    n: p.n ?? 1,
    nth: ordinal(C, p.n ?? 1),
  };
  const m = C.m;
  switch (kind) {
    case 'depart':
      return fill(m.depart, v);
    case 'arrive':
      return fill(m.arrive, v);
    case 'arriveSide':
      return fill(m.arriveSide, { ...v, side: C.side[p.side ?? 'left'] });
    case 'waypoint':
      return fill(m.waypoint, v);
    case 'turn':
      if (p.dir === 'straight') return fill(m.straight, v);
      if (p.dir === 'slight left' || p.dir === 'slight right') return fill(m.bear, { ...v, side: C.side[p.dir === 'slight left' ? 'left' : 'right'] });
      return fill(m.turn, v);
    case 'uturn':
      return fill(m.uturn, v);
    case 'continue':
      return fill(p.dir && p.dir !== 'straight' ? m.contDir : m.cont, v);
    case 'keep':
      return fill(p.side ? m.keep : m.keepStraight, v);
    case 'ramp':
      return fill(m.ramp, v);
    case 'exit':
      return fill(p.exit ? m.exitN : m.exit, v);
    case 'merge':
      return fill(p.side ? m.mergeSide : m.merge, v);
    case 'roundabout':
      return fill(m.roundabout, v);
    case 'roundaboutExit':
      return fill(m.roundaboutExit, v);
    case 'endOfRoad':
      return fill(m.endOfRoad, { ...v, dir: C.dir[p.dir ?? 'right'] });
  }
}

/* ------------------------------------------------------------------ lanes and forks */

export type LaneWhat = 'exit' | 'ramp' | 'junction' | 'turn' | 'split';

export function laneWhat(C: Catalog, label: LaneWhat, ref: string | undefined, turnSide: Side): string {
  const w = C.lane.what;
  if (label === 'exit') return ref ? sub(w.exitN, { ref }) : w.exit;
  if (label === 'turn') return turnSide === 'left' ? w.turnLeft : w.turnRight;
  return w[label];
}

export function laneGroup(C: Catalog, side: Side3, k: number): string {
  return k === 1 ? C.lane.group1[side] : sub(C.lane.groupN[side], { k });
}

export interface LaneCtx {
  what: string;
  group: string;
  known: boolean;
  dir: Side | null;
  n: number;
  /** Spoken distance, and as written on the cue. */
  d: string;
  cue: string;
  preTunnel: boolean;
  status: string;
}

export function lanePhrase(C: Catalog, kind: 'hint' | 'early' | 'wrong' | 'late' | 'cue', c: LaneCtx): string {
  const L = C.lane;
  const dir = c.dir ? L.move[c.dir] : '';
  const count = c.n === 1 ? L.count1 : sub(L.countN, { n: c.n });
  switch (kind) {
    case 'hint':
      return fill(c.preTunnel ? (c.known ? L.hintKnownTunnel : L.hintDirTunnel) : c.known ? L.hintKnown : L.hintDir, { group: c.group, dir });
    case 'early':
      return fill(c.preTunnel ? (c.known ? L.earlyKnownTunnel : L.earlyDirTunnel) : c.known ? L.earlyKnown : L.earlyDir, { what: c.what, d: c.d, group: c.group, dir });
    case 'wrong':
      return fill(L.wrong, { what: lowerFirst(C, c.what), count, dir });
    case 'late':
      return L.late;
    case 'cue':
      if (c.status === 'ok') return L.cueOk;
      if (c.status === 'late') return L.cueLate;
      if (c.status === 'wrong') return fill(L.cueWrong, { count, dir, cue: c.cue });
      return c.known ? fill(L.cueKnown, { group: c.group, cue: c.cue }) : fill(L.cueDir, { dir, cue: c.cue });
  }
}

/** The lanes counted from the left (see lanesFromLeft in instructions.ts). */
export function lanesFromLeft(C: Catalog, l: { from: number; to: number; count: number }, inThe: boolean): string {
  const k = l.to - l.from + 1;
  const a = l.from + 1;
  const b = l.to + 1;
  const L = C.lane;
  const s =
    l.count === 2 ? (l.from === 0 ? L.twoLeft : L.twoRight) : k === 1 ? sub(L.one, { a: ordinal(C, a) }) : k === 2 ? sub(L.two, { a: ordinal(C, a), b: ordinal(C, b) }) : sub(L.range, { a, b });
  return inThe ? sub(L.inThe, { lanes: s }) : s;
}

export function forkName(C: Catalog, pos: 'left' | 'middle' | 'right' | null, n: number): string {
  return pos ? C.fork[pos] : sub(C.fork.nth, { nth: ordinal(C, n) });
}

/** "Take the right fork toward Kuala Lumpur, in the 3rd and 4th lanes from the left" (no distance). */
export function forkText(C: Catalog, name: string, toward: string, road: string, lanes: string): string {
  const where = toward ? sub(C.frag.toward, { toward }) : road ? sub(C.frag.onto, { road }) : '';
  return fill(lanes ? C.fork.takeLanes : C.fork.take, { name, where, lanes });
}

/* ------------------------------------------------------------------ tolls */

export function tollNamed(C: Catalog, name: string | null, saysPlaza: boolean): string {
  if (!name) return C.toll.plaza;
  return saysPlaza ? name : sub(C.toll.named, { name });
}

export interface Pay {
  label: string;
  card: string;
  balance: string;
  lane: string | null;
}

/** What pays the toll, in the language (`label` is the brand as written, the same everywhere). */
export function payWords(C: Catalog, kind: PayKind, en: { label: string }): Pay {
  const p = C.toll.pay[kind];
  return { label: en.label, card: p.card, balance: p.balance, lane: p.lane };
}

export function tollSpeech(C: Catalog, kind: 'early' | 'mid' | 'near', d: string, title: string, w: Pay | null): string {
  const T = C.toll;
  if (kind === 'early') return fill(T.early, { title, d, ready: w ? fill(T.readyCard, { card: w.card }) : T.readyNone });
  if (kind === 'mid') return w?.lane ? fill(T.midLane, { d, lane: w.lane }) : fill(T.mid, { d });
  return w ? fill(T.nearCard, { card: w.card }) : T.near;
}

/* ------------------------------------------------------------------ speed, arrival, tunnels */

export function speedSpeech(C: Catalog, kind: string, lim: number | null, d: string, over: boolean, units: Units): string {
  const S = C.speed;
  const l = lim != null ? sub(S.lim[units], { n: lim }) : '';
  const withLim = (t: string) => join(C, t, lim != null ? fill(S.camLim, { lim: l }) : '');
  switch (kind) {
    case 'speedNear':
      return fill(S.near, { lim: l });
    case 'speedOver':
      return fill(S.over, { lim: l });
    case 'camera':
      return join(C, withLim(fill(S.cam, { d })), over ? S.slow : '');
    case 'cameraOver':
      return S.camOver;
    case 'checkStart':
      return withLim(fill(S.checkStart, { d }));
    default:
      return S.checkEnd;
  }
}

export function arrivalSpeech(C: Catalog, side?: Side): string {
  return side ? fill(C.arrival.reachedSide, { side: C.side[side] }) : C.arrival.reached;
}

export function arrivalNear(C: Catalog, d: string, side?: Side): string {
  return side ? fill(C.arrival.nearSide, { d, side: C.side[side] }) : fill(C.arrival.near, { d });
}

export function tunnelSpeech(C: Catalog, d: string, name: string | null, len: string, long: boolean): string {
  return join(C, fill(name ? C.tunnel.sayName : C.tunnel.say, { d, name: name ?? '', len }), long ? C.tunnel.gps : '');
}

/* ------------------------------------------------------------------ durations, breaks, the R&R guide */

/** "2 hours 15 minutes", in the language's own words. */
export function duration(C: Catalog, h: number, m: number): string {
  const parts = [h ? sub(h === 1 ? C.dur.h1 : C.dur.hN, { n: h }) : '', m ? sub(m === 1 ? C.dur.m1 : C.dur.mN, { n: m }) : ''].filter(Boolean);
  return parts.join(C.spaced ? ' ' : '');
}

export function restLine(C: Catalog, rest: { name: string; d: string } | null): string {
  return rest ? fill(C.alert.restNext, { name: rest.name, d: rest.d }) : C.alert.restNone;
}

export function restGuideSpeech(
  C: Catalog,
  r: { name: string; d: string; side: 'left' | 'right' | 'over'; facilities: Facility[]; lane?: 'left' | 'right' },
  breakDue: boolean,
): string {
  const vars = { name: r.name || C.rr.generic, d: r.d, side: C.rr.side[r.side], list: list(C, r.facilities.map((f) => C.rr.spoken[f])) };
  const line = fill(r.facilities.length ? C.rr.sayWith : C.rr.say, vars);
  const said = breakDue ? join(C, line, C.rr.breakTail) : line;
  return r.lane ? join(C, said, C.rr.lane[r.lane]) : said;
}

/** About 1 km before it: "R&R Ayer Keroh coming up. If you want to stop, move into the left lane now." */
export function restNearSpeech(C: Catalog, name: string, lane: 'left' | 'right'): string {
  return join(C, name ? fill(C.rr.near, { name }) : C.rr.nearBare, C.rr.nearLane[lane]);
}

export function restGoingSpeech(C: Catalog, name: string, side: 'left' | 'right' | 'over'): string {
  return join(C, fill(C.rr.going, { name: name || C.rr.genericIn }), side === 'over' ? '' : C.rr.goingExit[side]);
}

/* ------------------------------------------------------------------ traffic */

export function warningSpeech(C: Catalog, kind: IncidentKind, d: string, minutes: number): string {
  return join(C, fill(C.traffic.warn, { what: C.traffic.ahead[kind], d }), minutes >= 2 ? fill(C.traffic.delay, { m: minutes }) : '');
}

/* ------------------------------------------------------------------ the voice's manner */

/** How the driver is addressed ('' for not at all). */
export function addressWord(C: Catalog, as: 'sir' | 'maam' | 'name' | 'none', name: string): string {
  if (as === 'none') return '';
  if (as === 'name') return name.trim() ? sub(C.persona.name, { name: name.trim() }) : '';
  return as === 'sir' ? C.persona.sir : C.persona.maam;
}

/**
 * The address worked into what is said, where the language puts it: before it ("先生，…") or
 * after it ("…, mein Herr."), the closing stop staying at the very end.
 */
export function addressed(C: Catalog, w: string, text: string): string {
  if (!w || !text) return text;
  const [, body, end] = /^([\s\S]*?)([.!?。！？។៕။]*)$/.exec(text.trim())!;
  return fill(C.persona.address, { w, text: body }) + end;
}

export function hello(C: Catalog, hour: number): string {
  const h = C.persona.hello;
  return hour >= 4 && hour < 12 ? h.morning : hour >= 12 && hour < 18 ? h.afternoon : h.evening;
}
