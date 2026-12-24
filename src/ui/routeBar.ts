/**
 * The route bar along the bottom of the guidance banner: the whole route from start (left) to
 * destination (right), with the car's arrow where it is now. Clear road is the theme's route
 * colour (its bright shade, which stands out on every banner); slow, jammed and closed stretches
 * take the traffic colours the map uses. The junctions the junction view shows are thin orange
 * bars across it, so they mark their places without crowding it; above it stand the road
 * conditions (the map's badges: accident, closure, lane closed, roadworks, flooding, weather,
 * hazard, breakdown) and the traffic news naming a road on the route. The stops are dots, the
 * destination a flag. What is behind the car is greyed.
 *
 * Traffic: live incidents on the route as far as the live check reaches, and beyond it the
 * traffic the router counted when it planned the route. News carries no place, only the roads it
 * names: its icon stands where the route joins the first of them (or, already on it, halfway along
 * what is left of it).
 */
import type { JunctionCandidate } from '../junction/detect';
import type { Route } from '../routing/types';
import { incidentColor, incidentRank } from '../traffic/colors';
import { roadsOfSteps } from '../traffic/roads';
import type { IncidentKind, NewsItem, RouteIncident } from '../traffic/types';
import { h } from './dom';

/** A stretch of the route to colour, metres along it, with how bad it is (the worse one shows where two overlap). */
export interface BarStretch {
  s0: number;
  s1: number;
  color: string;
  rank: number;
}

/** A marker on the bar. Junctions too close to tell apart (in pixels) share one bar. */
export interface BarMark {
  kind: 'junction' | 'stop' | 'end';
  s: number;
  /** Where the last junction it stands for is: it greys once the car is past that. */
  lastS: number;
  /** How many junctions it stands for. */
  n: number;
  glyph?: 'split' | 'join';
  side?: JunctionCandidate['side'];
}

/**
 * The traffic to colour the bar with: the live incidents on the route; past where the live check
 * reached (`liveToS`), the traffic the router counted when it planned the route, wherever no live
 * incident covers it. Sorted along the route.
 */
export function barTraffic(route: Route, live: RouteIncident[], liveToS: number): BarStretch[] {
  const out: BarStretch[] = live.map((i) => ({ s0: i.s, s1: Math.max(i.endS, i.s + 30), color: incidentColor(i), rank: incidentRank(i) }));
  for (const t of route.traffic ?? []) {
    // Where the live check reached and found nothing, the road is clear now.
    const s0 = Math.max(t.s0, liveToS);
    if (t.s1 <= s0) continue;
    if (live.some((i) => i.s < t.s1 + 100 && t.s0 < i.endS + 100)) continue;
    out.push({ s0, s1: Math.max(t.s1, s0 + 30), color: incidentColor(t), rank: incidentRank(t) });
  }
  return out.sort((a, b) => a.s0 - b.s0);
}

/**
 * The bar's colours as a CSS gradient, left to right: `clear` where there is no traffic, and each
 * stretch at least `minFrac` of the bar wide (a short jam on a long route still shows). Where
 * stretches overlap the worse one shows.
 */
export function barGradient(stretches: BarStretch[], length: number, clear: string, minFrac = 0): string {
  if (!(length > 0) || !stretches.length) return clear;
  // Fractions of the bar, widened to the minimum and kept within it.
  const parts = stretches
    .map((t) => {
      let a = Math.max(0, t.s0 / length);
      let b = Math.min(1, t.s1 / length);
      if (b - a < minFrac) {
        const mid = (a + b) / 2;
        a = Math.max(0, Math.min(1 - minFrac, mid - minFrac / 2));
        b = Math.min(1, a + minFrac);
      }
      return { a, b, color: t.color, rank: t.rank };
    })
    .filter((p) => p.b > p.a);
  // Cut the bar at every edge; each piece takes the worst stretch over it, or the clear colour.
  const cuts = [...new Set([0, 1, ...parts.flatMap((p) => [p.a, p.b])])].sort((x, y) => x - y);
  const pieces: { a: number; b: number; color: string }[] = [];
  for (let k = 0; k + 1 < cuts.length; k++) {
    const a = cuts[k];
    const b = cuts[k + 1];
    const mid = (a + b) / 2;
    let best: (typeof parts)[number] | null = null;
    for (const p of parts) if (p.a <= mid && mid < p.b && (!best || p.rank > best.rank)) best = p;
    const color = best ? best.color : clear;
    const last = pieces[pieces.length - 1];
    if (last && last.color === color) last.b = b;
    else pieces.push({ a, b, color });
  }
  if (pieces.length === 1) return pieces[0].color;
  const pc = (x: number) => `${+(x * 100).toFixed(3)}%`;
  return `linear-gradient(90deg, ${pieces.map((p) => `${p.color} ${pc(p.a)} ${pc(p.b)}`).join(', ')})`;
}

/**
 * The markers: each junction the junction view shows (those closer than `minGapPx` to the one
 * before share its bar), the intermediate stops and the destination, for a bar `widthPx` wide.
 * A junction too close to a stop or the destination gives way to it.
 */
export function barMarks(route: Route, junctions: JunctionCandidate[], widthPx: number, minGapPx = 5): BarMark[] {
  const L = route.line.length;
  if (!(L > 0)) return [];
  const gap = (minGapPx / Math.max(60, widthPx)) * L;
  const fixed: BarMark[] = route.legs.slice(0, -1).map((l) => ({ kind: 'stop' as const, s: l.endS, lastS: l.endS, n: 1 }));
  fixed.push({ kind: 'end', s: L, lastS: L, n: 1 });
  const out: BarMark[] = [];
  let cur: BarMark | null = null;
  for (const j of [...junctions].sort((a, b) => a.s - b.s)) {
    if (j.s < 0 || j.s > L) continue;
    if (fixed.some((f) => Math.abs(f.s - j.s) < gap * (f.kind === 'end' ? 1.1 : 0.8))) continue;
    if (cur && j.s - cur.s < gap) {
      cur.lastS = j.s;
      cur.n++;
      continue;
    }
    cur = { kind: 'junction', s: j.s, lastS: j.s, n: 1, glyph: j.kind === 'entry' || j.kind === 'merge' ? 'join' : 'split', side: j.side };
    out.push(cur);
  }
  return [...out, ...fixed].sort((a, b) => a.s - b.s);
}

/** Something on the road shown above the bar: a road condition (any incident but a jam, which the colour shows) or news. */
export type BarEventKind = Exclude<IncidentKind, 'jam'> | 'news';

export interface BarEvent {
  s: number;
  kind: BarEventKind;
}

/** Several close together share one icon: theirs that matters most, the first one's place. */
export interface BarEventMark {
  kind: BarEventKind;
  s: number;
  /** Where the last it stands for is: it greys once the car is past that. */
  lastS: number;
  /** How many it stands for, and of which kinds. */
  n: number;
  kinds: BarEventKind[];
}

/** Which icon shows where several meet: a closure before an accident, before flooding, and so on; the news last but one. */
export const EVENT_RANK: Record<BarEventKind, number> = {
  closure: 10,
  accident: 9,
  flooding: 8,
  laneClosed: 7,
  roadworks: 6,
  hazard: 5,
  breakdown: 4,
  weather: 3,
  news: 2,
  other: 1,
};

/** Each road (key of roads.ts) on the route and where it runs along it, metres, joined where it continues. */
const runsCache = new WeakMap<Route, Map<string, [number, number][]>>();
export function roadRuns(route: Route): Map<string, [number, number][]> {
  let runs = runsCache.get(route);
  if (runs) return runs;
  runs = new Map();
  const steps = route.steps ?? [];
  for (let k = 0; k < steps.length; k++) {
    const s0 = steps[k].s;
    const s1 = k + 1 < steps.length ? steps[k + 1].s : route.line.length;
    if (!(s1 > s0)) continue;
    for (const key of roadsOfSteps([steps[k]])) {
      const list = runs.get(key) ?? [];
      const last = list[list.length - 1];
      if (last && s0 - last[1] < 1) last[1] = s1;
      else list.push([s0, s1]);
      runs.set(key, list);
    }
  }
  runsCache.set(route, runs);
  return runs;
}

/**
 * Where to show news about `roads` on the route, for a car `carS` metres along it: where the route
 * next joins one of them, or, already on it, halfway along what is left of it. Null when the
 * route has none of them ahead.
 */
export function newsPlace(route: Route, roads: string[], carS: number): number | null {
  const runs = roadRuns(route);
  let best: number | null = null;
  for (const key of roads)
    for (const [s0, s1] of runs.get(key) ?? []) {
      if (s1 <= carS) continue;
      const at = s0 >= carS ? s0 : (carS + s1) / 2;
      if (best == null || at < best) best = at;
      break;
    }
  return best;
}

/**
 * What stands above the bar: the road conditions on the route (live as far as the live check
 * reaches, then those the router counted when it planned the route, as for the colours) and the
 * news naming its roads, placed by newsPlace. Sorted along the route.
 */
export function barEvents(route: Route, live: RouteIncident[], liveToS: number, news: NewsItem[], carS: number): BarEvent[] {
  const out: BarEvent[] = [];
  for (const i of live) if (i.kind !== 'jam') out.push({ s: i.s, kind: i.kind });
  for (const t of route.traffic ?? []) {
    if (t.kind === 'jam') continue;
    const s0 = Math.max(t.s0, liveToS);
    if (t.s1 <= s0) continue;
    if (live.some((i) => i.s < t.s1 + 100 && t.s0 < i.endS + 100)) continue;
    out.push({ s: s0, kind: t.kind });
  }
  for (const n of news) {
    const at = newsPlace(route, n.roads, carS);
    if (at != null) out.push({ s: at, kind: 'news' });
  }
  return out.sort((a, b) => a.s - b.s);
}

/**
 * The icons above a bar `widthPx` wide. Road conditions closer than `minGapPx` to the one before
 * share its icon. News, which has no exact place (only its road), moves a little to the nearest
 * free spot rather than hide under another icon; with none near, it shares the nearest icon.
 */
export function groupEvents(events: BarEvent[], length: number, widthPx: number, minGapPx = 16): BarEventMark[] {
  if (!(length > 0)) return [];
  const gap = (minGapPx / Math.max(60, widthPx)) * length;
  const out: BarEventMark[] = [];
  const join = (m: BarEventMark, e: BarEvent) => {
    m.lastS = Math.max(m.lastS, e.s);
    m.n++;
    if (!m.kinds.includes(e.kind)) m.kinds.push(e.kind);
    if (EVENT_RANK[e.kind] > EVENT_RANK[m.kind]) m.kind = e.kind;
  };
  const inRange = (e: BarEvent) => e.s >= 0 && e.s <= length;
  for (const e of events.filter((x) => x.kind !== 'news' && inRange(x)).sort((a, b) => a.s - b.s)) {
    const cur = out[out.length - 1];
    if (cur && e.s - cur.s < gap) join(cur, e);
    else out.push({ kind: e.kind, s: e.s, lastS: e.s, n: 1, kinds: [e.kind] });
  }
  for (const e of events.filter((x) => x.kind === 'news' && inRange(x)).sort((a, b) => a.s - b.s)) {
    // Its own place, else just clear of an icon next to it, the nearest within three icon widths.
    const free = (at: number) => at >= 0 && at <= length - gap * 0.6 && out.every((m) => Math.abs(m.s - at) >= gap - 1e-6);
    const at = [e.s, ...out.flatMap((m) => [m.s - gap, m.s + gap])]
      .filter((x) => Math.abs(x - e.s) <= 3 * gap && free(x))
      .sort((x, y) => Math.abs(x - e.s) - Math.abs(y - e.s))[0];
    if (at != null) {
      out.push({ kind: 'news', s: at, lastS: at, n: 1, kinds: ['news'] });
      continue;
    }
    let near = out[0];
    for (const m of out) if (Math.abs(m.s - e.s) < Math.abs(near.s - e.s)) near = m;
    join(near, { s: near.s, kind: 'news' });
  }
  return out.sort((a, b) => a.s - b.s);
}

/** The news badge: a white disc with a dark newspaper, apart from the coloured road-condition badges. */
const NEWS =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><circle class="rb-news-disc" cx="12" cy="12" r="11"/>' +
  '<path class="rb-news-ink" d="M6.5 7h8.6v10.4H7.6a1.1 1.1 0 0 1-1.1-1.1zM15.1 9.6h2.4v6.7a1.1 1.1 0 0 1-1.1 1.1h-1.3M8.8 9.6h4M8.8 12.2h4M8.8 14.8h2.6"/></svg>';

const FLAG =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><circle class="rb-disc" cx="8" cy="8" r="7"/>' +
  '<path class="rb-pole" d="M5.9 4.2 V12.2"/><path class="rb-flag" d="M6.3 4.3 H11.4 L10.1 6.35 L11.4 8.4 H6.3 Z"/></svg>';

/** The car: the map's arrow, pointing along the bar. */
const CAR =
  '<svg viewBox="0 0 40 40" aria-hidden="true"><circle class="rb-car-ring" cx="20" cy="20" r="18"/><circle class="rb-car-core" cx="20" cy="20" r="15"/>' +
  '<path class="rb-car-arrow" d="M20 8 L28.5 28 L20 23.5 L11.5 28 Z" transform="rotate(90 20 20)"/></svg>';

export class RouteBar {
  readonly el: HTMLElement;
  /** The map's badge for a kind of incident, as an image address (set by the app, which draws them). */
  badge: (kind: IncidentKind) => string = () => '';
  private rail = h('div', { class: 'rb-rail' });
  private passed = h('div', { class: 'rb-passed' });
  private marksEl = h('div', { class: 'rb-marks' });
  private eventsEl = h('div', { class: 'rb-events' });
  private car = h('span', { class: 'rb-car', html: CAR });
  private route: Route | null = null;
  private junctions: JunctionCandidate[] | null = null;
  private stretches: BarStretch[] = [];
  private events: BarEvent[] = [];
  private clear = '#888';
  private marks: { m: BarMark; el: HTMLElement }[] = [];
  private eventMarks: { m: BarEventMark; el: HTMLElement }[] = [];
  private width = 0;
  private frac = -1;
  private carS = 0;
  private paintedKey = '';
  private eventsKey = '';

  constructor() {
    this.rail.append(this.passed);
    this.el = h('div', { class: 'b-route', 'aria-hidden': 'true', hidden: true }, this.rail, this.marksEl, this.eventsEl, this.car);
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => {
        const w = this.el.clientWidth;
        if (w && Math.abs(w - this.width) > 6) this.render();
      }).observe(this.el);
    }
  }

  /** The route being driven and its junctions; true when they changed. */
  setRoute(route: Route | null, junctions: JunctionCandidate[]): boolean {
    if (route === this.route && junctions === this.junctions) return false;
    if (route !== this.route) {
      this.stretches = [];
      this.events = [];
    }
    this.route = route;
    this.junctions = junctions;
    this.frac = -1;
    this.el.hidden = !route;
    this.render();
    return true;
  }

  /** The traffic to colour the bar with (see barTraffic). */
  setTraffic(stretches: BarStretch[]) {
    this.stretches = stretches;
    this.paintRail();
  }

  /** The road conditions and news to show above it (see barEvents). */
  setEvents(events: BarEvent[]) {
    this.events = events;
    this.renderEvents();
  }

  /** The clear-road colour (the theme's bright route colour) and the junction orange. */
  setColors(clear: string, junction: string) {
    this.clear = clear;
    this.el.style.setProperty('--rb-route', clear);
    this.el.style.setProperty('--rb-junction', junction);
    this.paintRail();
  }

  /** The car is `s` metres along the route. */
  setProgress(s: number) {
    const L = this.route?.line.length ?? 0;
    if (!(L > 0)) return;
    this.carS = s;
    const frac = Math.max(0, Math.min(1, s / L));
    if (Math.abs(frac - this.frac) < 0.0004) return;
    this.frac = frac;
    const pc = `${(frac * 100).toFixed(2)}%`;
    this.passed.style.width = pc;
    this.car.style.left = pc;
    for (const { m, el } of this.marks) el.classList.toggle('is-passed', m.lastS < s - 5);
    for (const { m, el } of this.eventMarks) el.classList.toggle('is-passed', m.lastS < s - 5);
  }

  /** What the bar shows, for checks: the gradient, the markers, the icons above it and where the car is. */
  get state() {
    return {
      background: this.rail.style.background,
      marks: this.marks.map(({ m, el }) => ({ kind: m.kind, s: m.s, n: m.n, glyph: m.glyph ?? null, side: m.side ?? null, passed: el.classList.contains('is-passed'), left: el.style.left })),
      events: this.eventMarks.map(({ m, el }) => ({ kind: m.kind, s: m.s, n: m.n, kinds: m.kinds, passed: el.classList.contains('is-passed'), left: el.style.left })),
      car: this.car.style.left,
      passed: this.passed.style.width,
    };
  }

  private render() {
    const route = this.route;
    this.width = this.el.clientWidth;
    this.marksEl.innerHTML = '';
    this.marks = [];
    this.paintedKey = '';
    this.eventsKey = '';
    if (!route) {
      this.renderEvents();
      return;
    }
    const L = route.line.length;
    for (const m of barMarks(route, this.junctions ?? [], this.width || 360)) {
      const el =
        m.kind === 'junction'
          ? h('span', { class: `rb-mark rb-j is-${m.side ?? 'straight'}` })
          : m.kind === 'stop'
            ? h('span', { class: 'rb-mark rb-stop' })
            : h('span', { class: 'rb-mark rb-end', html: FLAG });
      if (m.n > 1) el.dataset.n = String(m.n);
      el.style.left = `${((m.s / L) * 100).toFixed(2)}%`;
      this.marksEl.append(el);
      this.marks.push({ m, el });
    }
    this.paintRail();
    this.renderEvents();
    const f = this.frac;
    this.frac = -1;
    if (f >= 0) this.setProgress(f * L);
  }

  private renderEvents() {
    const L = this.route?.line.length ?? 0;
    const groups = this.route ? groupEvents(this.events, L, this.width || 360) : [];
    const key = groups.map((g) => `${g.kind}:${Math.round(g.s)}:${g.n}`).join('|');
    if (key === this.eventsKey) return;
    this.eventsKey = key;
    this.eventsEl.innerHTML = '';
    this.eventMarks = [];
    for (const m of groups) {
      const src = m.kind === 'news' ? '' : this.badge(m.kind);
      const el =
        m.kind === 'news'
          ? h('span', { class: 'rb-ev rb-ev-news', html: NEWS })
          : h('span', { class: `rb-ev rb-ev-${m.kind}` }, src ? h('img', { src, alt: '', draggable: 'false' }) : h('i', { class: 'rb-ev-dot' }));
      if (m.n > 1) el.dataset.n = String(m.n);
      el.style.left = `${((m.s / L) * 100).toFixed(2)}%`;
      el.classList.toggle('is-passed', m.lastS < this.carS - 5);
      this.eventsEl.append(el);
      this.eventMarks.push({ m, el });
    }
  }

  private paintRail() {
    const L = this.route?.line.length ?? 0;
    const minFrac = 4 / Math.max(60, this.width || 360);
    const bg = barGradient(this.stretches, L, 'var(--rb-route)', minFrac);
    const key = `${bg}|${this.clear}`;
    if (key === this.paintedKey) return;
    this.paintedKey = key;
    this.rail.style.background = bg;
  }
}
