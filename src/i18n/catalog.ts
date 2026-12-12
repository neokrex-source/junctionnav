/**
 * What a language's catalog holds: every sentence the app speaks or shows while driving, as
 * templates with {placeholders}, in the language's own word order. src/i18n/en.ts is the English
 * reference (each new language follows it key by key); src/i18n/engine.ts puts them together.
 *
 * Templates are whole sentences where the grammar needs it, and small fragments ({onto},
 * {toward}, {atSide}) where a destination or a side slots into an instruction: each language puts
 * the fragment where its sentence wants it. A fragment carries its own spacing (" onto X" in
 * English, "进入X" in Chinese), so templates join them without spaces of their own.
 */
import type { Modifier } from '../routing/types';
import type { UiKey } from '../routing/instructions';
import type { IncidentKind, NewsKind } from '../traffic/types';
import type { TrafficKey } from '../traffic/texts';
import type { TollPay } from '../nav/tollPay';
import type { ProfileKind } from '../junction/scene';
import type { Facility } from '../nav/restGuide';

export type PayKind = Exclude<TollPay, 'generic' | 'none'>;
export type Side3 = 'left' | 'right' | 'middle';

export interface Catalog {
  /** The phone's text-to-speech tag (BCP-47). */
  speech: string;
  /** A space between the parts of a duration ("2 hours 15 minutes"; false for "2小时15分钟"). */
  spaced: boolean;
  /** The script has capital letters: an instruction starts with one. */
  caps: boolean;
  /** Lower-case the first letter of an instruction after "In 500 metres, " (not German, whose nouns keep theirs). */
  lowerAfter: boolean;
  /** A sentence's full stop (empty where sentences end without one), and what goes between two sentences. */
  stop: string;
  gap: string;
  /** Decimal mark in spoken distances ("1.5", "1,5"). */
  decimal: string;
  /** "a, b and c": between the first ones, and before the last. */
  listSep: string;
  listAnd: string;
  /** "the 2nd" exit, lane, fork: {n} is the number. */
  ordinal: string;
  /** Ordinals as words from the 1st, where a voice would misread the numbered form ("thứ nhất", "첫 번째"). */
  ordinals?: string[];

  /** Turn words: "Turn {dir}". */
  dir: Record<Modifier, string>;
  /** Sides: "on the {side}". */
  side: Record<'left' | 'right', string>;
  /** Compass points from north, clockwise (8): "Head {card}". */
  cardinal: string[];

  /** Fragments: onto a road, toward a place, on a side (with their own spacing). */
  frag: { onto: string; toward: string; atSide: string };
  /** Maneuvers. {dir} turn word, {side} side word, {card} compass, {where} = {onto} or else {toward}, {n} stop number, {nth} ordinal, {exit} exit number. */
  m: {
    depart: string;
    arrive: string;
    arriveSide: string;
    waypoint: string;
    straight: string;
    bear: string;
    turn: string;
    uturn: string;
    cont: string;
    contDir: string;
    keep: string;
    keepStraight: string;
    ramp: string;
    exit: string;
    exitN: string;
    merge: string;
    mergeSide: string;
    roundabout: string;
    roundaboutExit: string;
    endOfRoad: string;
  };
  /** Spoken distances: {n} the number. */
  dist: { m: string; km: string; km1: string; ft: string; mi: string; mi1: string };
  /** "In {d}, {text}" before an instruction. */
  inDist: string;
  /** "Then" before the next maneuver's icon. */
  then: string;
  /** The app's labels (search, routes, steps...). */
  ui: Record<UiKey, string>;

  lane: {
    /** What the lanes are for. */
    what: { exitN: string; exit: string; ramp: string; junction: string; turnLeft: string; turnRight: string; split: string };
    /** "the left lane", "the left {k} lanes". */
    group1: Record<Side3, string>;
    groupN: Record<Side3, string>;
    /** "left", "right" as in "Keep {dir}". */
    move: Record<'left' | 'right', string>;
    /** "one lane", "{n} lanes". */
    count1: string;
    countN: string;
    hintKnown: string;
    hintDir: string;
    hintKnownTunnel: string;
    hintDirTunnel: string;
    earlyKnown: string;
    earlyDir: string;
    earlyKnownTunnel: string;
    earlyDirTunnel: string;
    wrong: string;
    late: string;
    cueOk: string;
    cueLate: string;
    cueWrong: string;
    cueKnown: string;
    cueDir: string;
    /** Lanes counted from the left: on a two-lane road, then one, two, or a range ({a}, {b} ordinals; plain numbers for the range). */
    twoLeft: string;
    twoRight: string;
    one: string;
    two: string;
    range: string;
    /** "in {lanes}" where a sentence needs it. */
    inThe: string;
    /** After a turn's first heads-up without lane data. */
    turnSide: Record<'left' | 'right', string>;
  };
  fork: { left: string; middle: string; right: string; nth: string; take: string; takeLanes: string };

  toll: {
    plaza: string;
    named: string;
    early: string;
    readyCard: string;
    readyNone: string;
    mid: string;
    midLane: string;
    near: string;
    nearCard: string;
    /**
     * What pays the toll: the card to have ready ("your Touch n Go card"), what to check before a
     * long drive ("your Touch n Go balance"; a Japanese ETC card is a credit card, so just the
     * card), the same as a card title ("Touch n Go balance"), and the lanes for it (null where
     * plazas have none of their own, as in English).
     */
    pay: Record<PayKind, { card: string; balance: string; check: string; lane: string | null }>;
  };
  speed: {
    /** The limit as said: {n}, with the unit where the language says one. */
    lim: Record<'metric' | 'imperial', string>;
    near: string;
    over: string;
    cam: string;
    camLim: string;
    slow: string;
    camOver: string;
    checkStart: string;
    checkEnd: string;
    words: { camera: string; check: string; average: string; limit: string };
  };
  arrival: { reached: string; reachedSide: string; near: string; nearSide: string; stopped: string };
  tunnel: {
    say: string;
    sayName: string;
    gps: string;
    labels: { tunnel: string; toTunnel: string; toExit: string; inside: string; noGps: string; lights: string; length: string };
  };
  /** Durations: "{n} hours", joined by the gap. */
  dur: { h1: string; hN: string; m1: string; mN: string };
  alert: {
    restNone: string;
    restNext: string;
    limit: string;
    remind1: string;
    remind2: string;
    remind3: string;
    drowsy: string;
    wander: string;
    unsteady: string;
    rested: string;
    chip: { due: string; drowsy: string; find: string; driving: string };
  };
  rr: {
    stop: string;
    side: Record<'left' | 'right' | 'over', string>;
    fac: Record<Facility, string>;
    spoken: Record<Facility, string>;
    say: string;
    sayWith: string;
    breakTail: string;
    /** A rest area without a name: at the start of a sentence, and inside one. */
    generic: string;
    genericIn: string;
    going: string;
    goingExit: Record<'left' | 'right', string>;
    /** After the first call: the lane its way in leaves from ("If you want to stop there, keep to the left lane."). */
    lane: Record<'left' | 'right', string>;
    /** About 1 km before it: "{name} coming up.", without a name, and the lane to move into now. */
    near: string;
    nearBare: string;
    nearLane: Record<'left' | 'right', string>;
  };
  traffic: {
    kinds: Record<IncidentKind, string>;
    news: Record<NewsKind, string>;
    ui: Record<TrafficKey, string>;
    /** "Accident ahead". */
    ahead: Record<IncidentKind, string>;
    warn: string;
    delay: string;
    faster: string;
    fasterAuto: string;
    summary: string;
    summaryNone: string;
    near: string;
    clear: string;
    later: string;
    earlier: string;
    /** "There is traffic news about {road} on your route." */
    newsSay: string;
  };
  persona: {
    /** How the driver is addressed, and how an address joins a sentence ({w} the address, {text} the sentence). */
    sir: string;
    maam: string;
    name: string;
    address: string;
    hello: { morning: string; afternoon: string; evening: string };
    greet: string;
    greetDest: string;
    pretrip: string;
    pretripButler: string;
    ptToll: string;
    ptFuel: string;
    ptCar: string;
    newRoute: string;
    restFuel: string;
    restRest: string;
    restOther: string;
    restTail: string;
    restPlain: string;
    resume: string;
    resumePlain: string;
    /** "km/h" as said. */
    kmh: string;
    pretripWords: { title: string; cardTolls: string; toll: string; fuel: string; car: string; start: string; listening: string };
    restWords: { title: string; fuel: string; rest: string; parking: string; building: string; stopped: string; hint: string; resume: string };
  };
  /** The junction view's chip, the height pill, compass points. */
  jvKind: { exit: string; entry: string; fork: string; merge: string; split: string };
  profile: Record<ProfileKind | 'm' | 'ft', string>;
  compass: { short: string[]; long: string[] };
}
