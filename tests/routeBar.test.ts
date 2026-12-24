import { describe, expect, it } from 'vitest';
import type { JunctionCandidate } from '../src/junction/detect';
import type { Route, RouteTraffic } from '../src/routing/types';
import { CLOSED_COLOR, MAGNITUDE_COLOR } from '../src/traffic/colors';
import type { RouteIncident } from '../src/traffic/types';
import { barGradient, barMarks, barTraffic, junctionGlyph, type BarStretch } from '../src/ui/routeBar';

/** What the bar needs of a route: its length, its legs (stops) and the traffic counted when planned. */
function route(length: number, stops: number[] = [], traffic: RouteTraffic[] = []): Route {
  const legs = [...stops, length].map((endS) => ({ distance: 0, duration: 0, endS }));
  return { line: { length }, legs, traffic } as unknown as Route;
}

const planned = (s0: number, s1: number, magnitude: RouteTraffic['magnitude'] = 'minor', kind: RouteTraffic['kind'] = 'jam'): RouteTraffic => ({ s0, s1, kind, magnitude, delay: 60 });

const live = (id: string, s: number, endS: number, magnitude: RouteIncident['magnitude'] = 'moderate', kind: RouteIncident['kind'] = 'jam'): RouteIncident => ({
  id,
  kind,
  magnitude,
  delay: 120,
  length: endS - s,
  description: '',
  roads: [],
  geometry: [],
  s,
  endS,
});

const junction = (s: number, kind: JunctionCandidate['kind'] = 'exit', side: JunctionCandidate['side'] = 'left'): JunctionCandidate => ({
  id: `j${s}`,
  stepIndex: 1,
  kind,
  location: [0, 0],
  s,
  showFromS: s - 500,
  hideAtS: s + 30,
  highway: true,
  side,
});

describe('route bar traffic', () => {
  it('takes the live incidents, and past where the live check reached the planned traffic', () => {
    const r = route(100_000, [], [planned(5_000, 6_000), planned(40_000, 42_000, 'major'), planned(70_000, 71_000, 'unknown', 'closure')]);
    const t = barTraffic(r, [live('a', 8_000, 9_000)], 30_000);
    expect(t.map((x) => [x.s0, x.s1, x.color])).toEqual([
      // Live, ahead of the car.
      [8_000, 9_000, MAGNITUDE_COLOR.moderate],
      // The planned jam at 5 km lies inside the live check, which found nothing there: gone.
      [40_000, 42_000, MAGNITUDE_COLOR.major],
      [70_000, 71_000, CLOSED_COLOR],
    ]);
  });

  it('cuts a planned stretch where the live check ends, and drops one a live incident covers', () => {
    const r = route(100_000, [], [planned(28_000, 33_000), planned(50_000, 52_000)]);
    const t = barTraffic(r, [live('a', 49_500, 50_500, 'major')], 30_000);
    expect(t.map((x) => [x.s0, x.s1])).toEqual([
      [30_000, 33_000],
      [49_500, 50_500],
    ]);
  });

  it('before any live check (or with no live incidents yet) shows all the planned traffic', () => {
    const r = route(50_000, [], [planned(1_000, 2_000), planned(10_000, 12_000, 'moderate')]);
    expect(barTraffic(r, [], -Infinity)).toHaveLength(2);
    expect(barTraffic(route(50_000), [], -Infinity)).toEqual([]);
  });
});

describe('route bar colours', () => {
  const clear = 'var(--rb-route)';
  const st = (s0: number, s1: number, color: string, rank: number): BarStretch => ({ s0, s1, color, rank });

  it('is the route colour alone with no traffic', () => {
    expect(barGradient([], 10_000, clear)).toBe(clear);
  });

  it('colours each stretch in place, with clear road between', () => {
    expect(barGradient([st(1_000, 2_000, '#eab308', 1), st(5_000, 6_000, '#ef4444', 2)], 10_000, clear)).toBe(
      `linear-gradient(90deg, ${clear} 0% 10%, #eab308 10% 20%, ${clear} 20% 50%, #ef4444 50% 60%, ${clear} 60% 100%)`,
    );
  });

  it('shows the worse of two overlapping stretches, and widens a short one so it is seen', () => {
    // Slow 1-5 km with a standstill 2-3 km inside it.
    expect(barGradient([st(1_000, 5_000, '#eab308', 1), st(2_000, 3_000, '#991b1b', 3)], 10_000, clear)).toBe(
      `linear-gradient(90deg, ${clear} 0% 10%, #eab308 10% 20%, #991b1b 20% 30%, #eab308 30% 50%, ${clear} 50% 100%)`,
    );
    // 50 m on a 300 km route is far less than a pixel: it gets the minimum width, around its middle.
    const g = barGradient([st(150_000, 150_050, '#ef4444', 2)], 300_000, clear, 0.01);
    expect(g).toContain('#ef4444 49.508% 50.508%');
  });
});

describe('route bar markers', () => {
  it('puts the junctions, the stops and the destination in order along the route', () => {
    const r = route(100_000, [60_000]);
    const m = barMarks(r, [junction(80_000, 'merge', 'right'), junction(20_000)], 400);
    expect(m.map((x) => [x.kind, x.s, x.glyph ?? null, x.side ?? null])).toEqual([
      ['junction', 20_000, 'split', 'left'],
      ['stop', 60_000, null, null],
      ['junction', 80_000, 'join', 'right'],
      ['end', 100_000, null, null],
    ]);
  });

  it('lets junctions closer than a marker share one, and greys it only after the last of them', () => {
    // 400 px for 100 km: 15 px is 3.75 km.
    const m = barMarks(route(100_000), [junction(10_000), junction(12_000), junction(14_500), junction(30_000)], 400);
    const js = m.filter((x) => x.kind === 'junction');
    expect(js.map((x) => [x.s, x.lastS, x.n])).toEqual([
      [10_000, 12_000, 2],
      [14_500, 14_500, 1],
      [30_000, 30_000, 1],
    ]);
  });

  it('a junction right by the destination or a stop gives way to it', () => {
    const m = barMarks(route(10_000, [5_000]), [junction(5_050), junction(9_900), junction(2_000)], 360);
    expect(m.map((x) => x.kind)).toEqual(['junction', 'stop', 'end']);
  });

  it('draws the road taken solid: up for left, down for right, ahead for the middle', () => {
    expect(junctionGlyph('split', 'left')).toContain('class="rb-solid" d="M3.4 8 H7.6 M7.6 8 L12.2 4.4"');
    expect(junctionGlyph('split', 'right')).toContain('class="rb-solid" d="M3.4 8 H7.6 M7.6 8 L12.2 11.6"');
    expect(junctionGlyph('split', 'straight')).toContain('class="rb-solid" d="M3.4 8 H7.6 M7.6 8 H12.6"');
    // Merging to the left: our road comes in from the right (below, travelling right).
    expect(junctionGlyph('join', 'left')).toContain('class="rb-solid" d="M3.4 11.6 L7.6 8 H12.6"');
  });
});
