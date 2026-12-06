import { describe, expect, it } from 'vitest';
import { buildDemo } from '../src/demo/network';
import { DemoRouter } from '../src/demo/providers';
import { detectJunctions } from '../src/junction/detect';
import { destination, type LngLat } from '../src/geo/geo';
import { facilitiesOf, REST_GUIDE_AHEAD, RestGuide, restAreasAlong, type RestPoi } from '../src/nav/restGuide';
import { normalizeOsrm } from '../src/routing/osrm';
import type { Route } from '../src/routing/types';

const demo = buildDemo();
const route = normalizeOsrm(structuredClone(demo.osrm), 'Demo')[0];
const restPois: RestPoi[] = demo.pois.filter((p) => p.cat === 'rest').map((p) => ({ id: p.id, lngLat: p.lngLat, tags: p.tags }));

/** A point `off` metres to one side of the route, `s` metres along it. */
function beside(r: Route, s: number, side: 'left' | 'right', off: number): LngLat {
  const b = r.line.bearingAt(s, 30);
  return destination(r.line.pointAt(s), (b + (side === 'left' ? -90 : 90) + 360) % 360, off);
}

describe('the R&R guide', () => {
  it('finds the demo drive’s R&R on the left of E35, where traffic keeps left, with what it has', () => {
    const areas = restAreasAlong(route, restPois, 0);
    expect(areas).toHaveLength(1);
    const a = areas[0];
    expect(a.name).toBe('R&R Demo Timur');
    expect(a.side).toBe('left');
    expect(a.off).toBeGreaterThan(45);
    expect(a.off).toBeLessThan(120);
    // Between the JCT and exit 114.
    const js = detectJunctions(route);
    expect(a.s).toBeGreaterThan(js.find((j) => j.kind === 'fork' && route.steps[j.stepIndex].ref === 'E35')!.s);
    expect(a.s).toBeLessThan(route.steps.find((st) => st.exits === '114')!.s);
    expect(a.facilities).toEqual(['toilets']);
  });

  it('leaves out one across the other carriageway, keeps one over the road, and one mapped twice is one', () => {
    const s = 2500;
    const pois: RestPoi[] = [
      { id: 'far-side', lngLat: beside(route, s, 'right', 90), tags: { highway: 'services', name: 'R&R Seberang' } },
      { id: 'overhead', lngLat: beside(route, s + 900, 'right', 15), tags: { highway: 'services', name: 'Jejantas Demo', fuel: 'yes' } },
      { id: 'area', lngLat: beside(route, s + 1700, 'left', 80), tags: { highway: 'services', name: 'R&R Kembar', restaurant: 'yes' } },
      { id: 'point', lngLat: beside(route, s + 1800, 'left', 60), tags: { highway: 'services', name: 'R&R Kembar', amenity: 'fuel' } },
    ];
    const areas = restAreasAlong(route, pois, 0);
    expect(areas.map((a) => a.name)).toEqual(['Jejantas Demo', 'R&R Kembar']);
    expect(areas[0].facilities).toEqual(['fuel']);
    expect(areas[1].facilities).toEqual(['fuel', 'food']);
    // Where traffic keeps right, it is the other way round.
    const right: Route = { ...route, steps: route.steps.map((st) => ({ ...st, drivingSide: 'right' as const })) };
    expect(restAreasAlong(right, pois, 0).map((a) => a.name)).toEqual(['R&R Seberang', 'Jejantas Demo']);
  });

  it('skips the R&R the trip already stops at, and those behind the car', () => {
    const at = restAreasAlong(route, restPois, 0)[0];
    expect(restAreasAlong(route, restPois, 0, [at.lngLat])).toHaveLength(0);
    expect(restAreasAlong(route, restPois, at.s + 100)).toHaveLength(0);
  });

  it('comes up 2 km before, is said once, and stays away once closed or chosen', () => {
    const g = new RestGuide();
    g.setAreas(restAreasAlong(route, restPois, 0));
    const at = g.areas[0].s;
    expect(g.at(at - REST_GUIDE_AHEAD - 50)).toBeNull();
    const first = g.at(at - REST_GUIDE_AHEAD + 10)!;
    expect(first.say).toBe(true);
    expect(Math.round(first.dist)).toBe(REST_GUIDE_AHEAD - 10);
    // Until it has been said (at a quiet moment), it is still to say.
    expect(g.at(at - 1500)!.say).toBe(true);
    g.markSaid(first.area.id);
    expect(g.at(at - 900)!.say).toBe(false);
    expect(g.within(at - 4000, 5000).map((a) => a.id)).toEqual([first.area.id]);
    expect(g.within(at - 6000, 5000)).toHaveLength(0);
    // Passed: gone.
    expect(g.at(at)).toBeNull();
    g.close(g.areas[0].id);
    expect(g.at(at - 500)).toBeNull();
    const h = new RestGuide();
    h.setAreas(restAreasAlong(route, restPois, 0));
    h.choose(h.areas[0].id);
    expect(h.at(at - 500)).toBeNull();
    h.reset();
    expect(h.areas).toHaveLength(0);
  });

  it('reads what a rest area has from its tags', () => {
    expect(facilitiesOf({ highway: 'services', fuel: 'yes', toilets: 'yes', cafe: 'yes', charging_station: 'yes' })).toEqual(['fuel', 'ev', 'food', 'toilets']);
    expect(facilitiesOf({ highway: 'rest_area', toilets: 'no' })).toEqual([]);
    expect(facilitiesOf({ highway: 'services', surau: 'yes' })).toEqual(['prayer']);
  });

  it('on the demo, a stop at the R&R turns off E35 into it, stops in its car park and comes back on', async () => {
    const at = demo.pois.find((p) => p.cat === 'rest')!.lngLat;
    const res = await new DemoRouter().route({ origin: demo.start, via: [at], destination: demo.end });
    const r = res.routes[0];
    const off = r.steps.find((st) => st.type === 'off ramp' && /R&R Demo Timur/.test(st.destinations ?? ''));
    expect(off, 'the exit into the R&R').toBeTruthy();
    expect(off!.modifier).toBe('slight left');
    const stop = r.steps.find((st) => st.type === 'arrive' && st.waypoint);
    expect(stop, 'the stop in the R&R').toBeTruthy();
    expect(stop!.s).toBeGreaterThan(off!.s);
    expect(r.steps.some((st) => st.type === 'merge' && st.ref === 'E35' && st.s > stop!.s)).toBe(true);
    expect(r.steps[r.steps.length - 1].type).toBe('arrive');
    // The exit into it has its junction view.
    expect(detectJunctions(r).some((j) => j.stepIndex === r.steps.indexOf(off!))).toBe(true);
    // Without the stop, the drive stays on E35.
    const plain = (await new DemoRouter().route({ origin: demo.start, destination: demo.end })).routes[0];
    expect(plain.steps.some((st) => /R&R/.test(st.destinations ?? ''))).toBe(false);
  });
});
