/**
 * The route bar along the bottom of the guidance banner: the whole route from start (left) to
 * destination (right), with the car's arrow where it is now. Clear road is the theme's route
 * colour (its bright shade, which stands out on every banner); slow, jammed and closed stretches
 * take the traffic colours the map uses; the junctions the junction view shows sit on it as small
 * icons (a split or a join, the road taken drawn solid), the stops as dots, the destination as a
 * flag. What is behind the car is greyed.
 *
 * Traffic: live incidents on the route as far as the live check reaches, and beyond it the
 * traffic the router counted when it planned the route.
 */
import type { JunctionCandidate } from '../junction/detect';
import type { Route } from '../routing/types';
import { incidentColor, incidentRank } from '../traffic/colors';
import type { RouteIncident } from '../traffic/types';
import { h } from './dom';

/** A stretch of the route to colour, metres along it, with how bad it is (the worse one shows where two overlap). */
export interface BarStretch {
  s0: number;
  s1: number;
  color: string;
  rank: number;
}

/** A marker on the bar. Junctions close together (in pixels) share one marker. */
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
 * before share its marker), the intermediate stops and the destination, for a bar `widthPx` wide.
 * A junction too close to a stop or the destination gives way to it.
 */
export function barMarks(route: Route, junctions: JunctionCandidate[], widthPx: number, minGapPx = 15): BarMark[] {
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

/** A junction's icon: an orange disc with a split or a join, the road taken solid, the other faint. Travel is to the right, so left is up. */
export function junctionGlyph(glyph: 'split' | 'join', side: JunctionCandidate['side']): string {
  const up = 'M7.6 8 L12.2 4.4';
  const down = 'M7.6 8 L12.2 11.6';
  const ahead = 'M7.6 8 H12.6';
  let solid: string;
  let faint: string;
  if (glyph === 'split') {
    solid = `M3.4 8 H7.6 ${side === 'left' ? up : side === 'right' ? down : ahead}`;
    faint = side === 'left' ? down : side === 'right' ? up : `${up} ${down}`;
  } else {
    // Joining a road: ours comes in from the side (from the right, below, when it merges to the left).
    const from = side === 'right' ? 'M3.4 4.4 L7.6 8' : 'M3.4 11.6 L7.6 8';
    solid = `${from} H12.6`;
    faint = 'M3.4 8 H7.6';
  }
  return (
    '<svg viewBox="0 0 16 16" aria-hidden="true"><circle class="rb-disc" cx="8" cy="8" r="7"/>' +
    `<path class="rb-faint" d="${faint}"/><path class="rb-solid" d="${solid}"/></svg>`
  );
}

const FLAG =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><circle class="rb-disc" cx="8" cy="8" r="7"/>' +
  '<path class="rb-pole" d="M5.9 4.2 V12.2"/><path class="rb-flag" d="M6.3 4.3 H11.4 L10.1 6.35 L11.4 8.4 H6.3 Z"/></svg>';

/** The car: the map's arrow, pointing along the bar. */
const CAR =
  '<svg viewBox="0 0 40 40" aria-hidden="true"><circle class="rb-car-ring" cx="20" cy="20" r="18"/><circle class="rb-car-core" cx="20" cy="20" r="15"/>' +
  '<path class="rb-car-arrow" d="M20 8 L28.5 28 L20 23.5 L11.5 28 Z" transform="rotate(90 20 20)"/></svg>';

export class RouteBar {
  readonly el: HTMLElement;
  private rail = h('div', { class: 'rb-rail' });
  private passed = h('div', { class: 'rb-passed' });
  private marksEl = h('div', { class: 'rb-marks' });
  private car = h('span', { class: 'rb-car', html: CAR });
  private route: Route | null = null;
  private junctions: JunctionCandidate[] | null = null;
  private stretches: BarStretch[] = [];
  private clear = '#888';
  private marks: { m: BarMark; el: HTMLElement }[] = [];
  private width = 0;
  private frac = -1;
  private paintedKey = '';

  constructor() {
    this.rail.append(this.passed);
    this.el = h('div', { class: 'b-route', 'aria-hidden': 'true', hidden: true }, this.rail, this.marksEl, this.car);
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
    this.route = route;
    this.junctions = junctions;
    this.stretches = [];
    this.frac = -1;
    this.el.hidden = !route;
    this.render();
    return true;
  }

  /** The traffic to show (see barTraffic). */
  setTraffic(stretches: BarStretch[]) {
    this.stretches = stretches;
    this.paintRail();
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
    const frac = Math.max(0, Math.min(1, s / L));
    if (Math.abs(frac - this.frac) < 0.0004) return;
    this.frac = frac;
    const pc = `${(frac * 100).toFixed(2)}%`;
    this.passed.style.width = pc;
    this.car.style.left = pc;
    for (const { m, el } of this.marks) el.classList.toggle('is-passed', m.lastS < s - 5);
  }

  /** What the bar shows, for checks: the gradient, the markers and where the car is. */
  get state() {
    return {
      background: this.rail.style.background,
      marks: this.marks.map(({ m, el }) => ({ kind: m.kind, s: m.s, n: m.n, glyph: m.glyph ?? null, side: m.side ?? null, passed: el.classList.contains('is-passed'), left: el.style.left })),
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
    if (!route) return;
    const L = route.line.length;
    for (const m of barMarks(route, this.junctions ?? [], this.width || 360)) {
      const el =
        m.kind === 'junction'
          ? h('span', { class: `rb-mark rb-j is-${m.glyph} is-${m.side}`, html: junctionGlyph(m.glyph ?? 'split', m.side ?? 'straight') })
          : m.kind === 'stop'
            ? h('span', { class: 'rb-mark rb-stop' })
            : h('span', { class: 'rb-mark rb-end', html: FLAG });
      if (m.n > 1) el.dataset.n = String(m.n);
      el.style.left = `${((m.s / L) * 100).toFixed(2)}%`;
      this.marksEl.append(el);
      this.marks.push({ m, el });
    }
    this.paintRail();
    const f = this.frac;
    this.frac = -1;
    if (f >= 0) this.setProgress(f * L);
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
