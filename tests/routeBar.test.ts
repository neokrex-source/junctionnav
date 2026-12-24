import { describe, expect, it } from 'vitest';
import type { JunctionCandidate } from '../src/junction/detect';
import type { Route, RouteTraffic } from '../src/routing/types';
import { CLOSED_COLOR, MAGNITUDE_COLOR } from '../src/traffic/colors';
import type { NewsItem, RouteIncident } from '../src/traffic/types';
import { barEvents, barGradient, barMarks, barTraffic, groupEvents, newsPlace, roadRuns, type BarStretch } from '../src/ui/routeBar';

/** What the bar needs of a route: its length, its legs (stops) and the traffic counted when planned. */
function route(length: number, stops: number[] = [], traffic: RouteTraffic[] = [], steps: { s: number; name: string; ref?: string }[] = []): Route {
  const legs = [...stops, length].map((endS) => ({ distance: 0, duration: 0, endS }));
  return { line: { length }, legs, traffic, steps } as unknown as Route;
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

  it('draws each junction as its own thin bar unless two are within a few pixels', () => {
    // 400 px for 100 km: the 5 px they need is 1.25 km.
    const js = barMarks(route(100_000), [junction(10_000), junction(12_000), junction(12_800), junction(30_000)], 400).filter((x) => x.kind === 'junction');
    expect(js.map((x) => [x.s, x.n])).toEqual([
      [10_000, 1],
      [12_000, 2],
      [30_000, 1],
    ]);
  });

  it('lets junctions closer than the gap share one, and greys it only after the last of them', () => {
    // 400 px for 100 km: 15 px is 3.75 km.
    const m = barMarks(route(100_000), [junction(10_000), junction(12_000), junction(14_500), junction(30_000)], 400, 15);
    const js = m.filter((x) => x.kind === 'junction');
    expect(js.map((x) => [x.s, x.lastS, x.n])).toEqual([
      [10_000, 12_000, 2],
      [14_500, 14_500, 1],
      [30_000, 30_000, 1],
    ]);
  });

  it('a junction right by the destination or a stop gives way to it', () => {
    const m = barMarks(route(10_000, [5_000]), [junction(5_050), junction(9_970), junction(2_000)], 360);
    expect(m.map((x) => x.kind)).toEqual(['junction', 'stop', 'end']);
  });
});

describe('road conditions and news above the bar', () => {
  // Jalan Tun Razak, onto DUKE (E33) at 2 km, off along Jalan Ampang at 8 km, back on DUKE at 9 km to the end at 12 km.
  const steps = [
    { s: 0, name: 'Jalan Tun Razak' },
    { s: 2_000, name: 'Lebuhraya Duta-Ulu Kelang', ref: 'E33' },
    { s: 5_000, name: '', ref: 'E33' },
    { s: 8_000, name: 'Jalan Ampang' },
    { s: 9_000, name: 'DUKE', ref: 'E33' },
  ];
  const r = route(12_000, [], [], steps);
  const news = (roads: string[], title = 'Kesesakan'): NewsItem => ({ title, link: `https://x.test/${title}`, source: 'LLM', published: new Date().toISOString(), roads, kind: 'jam' });

  it('knows where each road runs along the route, steps on the same road joined', () => {
    const runs = roadRuns(r);
    expect(runs.get('DUKE')).toEqual([
      [2_000, 8_000],
      [9_000, 12_000],
    ]);
    expect(runs.get('JALAN-AMPANG')).toEqual([[8_000, 9_000]]);
    expect(runs.get('JALAN-TUN-RAZAK')).toEqual([[0, 2_000]]);
  });

  it('puts news where the route joins its road, or halfway along what is left of it once on it', () => {
    expect(newsPlace(r, ['DUKE'], 500)).toBe(2_000);
    expect(newsPlace(r, ['DUKE'], 3_000)).toBe(5_500);
    expect(newsPlace(r, ['DUKE'], 8_500)).toBe(9_000);
    // Of the roads it names, the first the car comes to.
    expect(newsPlace(r, ['JALAN-AMPANG', 'DUKE'], 3_000)).toBe(5_500);
    expect(newsPlace(r, ['JALAN-AMPANG'], 3_000)).toBe(8_000);
    // Nothing of it ahead, or not on the route.
    expect(newsPlace(r, ['JALAN-TUN-RAZAK'], 2_500)).toBeNull();
    expect(newsPlace(r, ['PLUS'], 0)).toBeNull();
  });

  it('shows every road condition but jams (the colour shows those), planned ones past the live check, and the news', () => {
    const rr = route(12_000, [], [planned(1_000, 1_500, 'minor', 'roadworks'), planned(10_000, 10_500, 'major', 'closure'), planned(11_000, 11_500, 'moderate', 'jam')], steps);
    const ev = barEvents(rr, [live('a', 3_000, 3_200, 'major', 'accident'), live('j', 4_000, 4_800, 'moderate', 'jam'), live('f', 6_000, 6_400, 'minor', 'flooding')], 7_000, [news(['DUKE'])], 2_500);
    expect(ev.map((e) => [e.s, e.kind])).toEqual([
      [3_000, 'accident'],
      // On DUKE already: halfway along the rest of it.
      [5_250, 'news'],
      [6_000, 'flooding'],
      [10_000, 'closure'],
    ]);
  });

  it('lets road conditions too close to tell apart share one: the one that matters most, at the first place', () => {
    // 360 px for 12 km: 16 px is about 533 m.
    const g = groupEvents(
      [
        { s: 2_200, kind: 'accident' },
        { s: 2_000, kind: 'roadworks' },
        { s: 2_400, kind: 'closure' },
        { s: 6_000, kind: 'roadworks' },
      ],
      12_000,
      360,
    );
    expect(g.map((x) => [x.kind, x.s, x.lastS, x.n, x.kinds])).toEqual([
      ['closure', 2_000, 2_400, 3, ['roadworks', 'accident', 'closure']],
      ['roadworks', 6_000, 6_000, 1, ['roadworks']],
    ]);
  });

  it('moves news (which has no exact place) to the nearest free spot rather than hide it, else it shares', () => {
    const gap = (16 / 360) * 12_000;
    // News right on an accident: just clear of it, on the side nearer.
    const a = groupEvents([{ s: 4_000, kind: 'accident' }, { s: 4_100, kind: 'news' }], 12_000, 360);
    expect(a.map((x) => [x.kind, Math.round(x.s)])).toEqual([
      ['accident', 4_000],
      ['news', Math.round(4_000 + gap)],
    ]);
    // Ahead is taken too: behind it, then.
    const b = groupEvents([{ s: 4_000, kind: 'accident' }, { s: 4_600, kind: 'roadworks' }, { s: 4_100, kind: 'news' }], 12_000, 360);
    expect(b.map((x) => [x.kind, Math.round(x.s)])).toEqual([
      ['news', Math.round(4_000 - gap)],
      ['accident', 4_000],
      ['roadworks', 4_600],
    ]);
    // Wall to wall: it shares the nearest icon.
    const wall = Array.from({ length: 22 }, (_, k) => ({ s: k * 540, kind: 'roadworks' as const }));
    const c = groupEvents([...wall, { s: 5_300, kind: 'news' }], 12_000, 360);
    expect(c.filter((x) => x.kinds.includes('news')).map((x) => [x.kind, x.s, x.n])).toEqual([['roadworks', 5_400, 2]]);
  });
});
