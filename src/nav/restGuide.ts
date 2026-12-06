/**
 * The R&R guide. The next rest area on the route (an R&R, services, a rest stop), once it is within
 * 2 km: its name, how far, which side, what it has (petrol, EV charging, food), and a way to stop
 * there. Only rest areas the driver can turn into count: on the side traffic keeps to (the left in
 * Malaysia), or standing over the road like an overhead R&R that serves both ways. One across the
 * other carriageway serves the traffic going the other way, and is left out.
 *
 * Stopping there adds the R&R as the next stop, so the route turns off into it and the usual
 * guidance (the exit's heads-ups, its lanes and its junction view) brings the driver in.
 */
import { angleDiff, bearing, haversine, type LngLat } from '../geo/geo';
import type { Route } from '../routing/types';

/** The guide comes up this far before the rest area (metres along the route). */
export const REST_GUIDE_AHEAD = 2000;
/** Further off the route than this, a place is not beside it. */
const REACH = 450;
/** Closer to the route line than this, it stands over the road (or right on it) and serves both ways. */
const OVER_ROAD = 45;

export type Facility = 'fuel' | 'ev' | 'food' | 'toilets' | 'prayer';
export const FACILITIES: Facility[] = ['fuel', 'ev', 'food', 'toilets', 'prayer'];

export interface RestArea {
  id: string;
  name: string;
  lngLat: LngLat;
  /** Metres along the route where it is beside it. */
  s: number;
  /** The side of the route it lies on, and how far off it is (metres). */
  side: 'left' | 'right';
  off: number;
  facilities: Facility[];
}

export interface RestPoi {
  id: string;
  lngLat: LngLat;
  tags: Record<string, string>;
}

/** What a rest area says it has, from its own tags. */
export function facilitiesOf(tags: Record<string, string>): Facility[] {
  const yes = (k: string) => !!tags[k] && tags[k] !== 'no';
  const out = new Set<Facility>();
  if (yes('fuel') || tags.amenity === 'fuel') out.add('fuel');
  if (yes('charging_station') || yes('socket:type2') || tags.amenity === 'charging_station') out.add('ev');
  if (yes('restaurant') || yes('food') || yes('fast_food') || yes('cafe') || /^(restaurant|fast_food|cafe|food_court)$/.test(tags.amenity ?? '')) out.add('food');
  if (yes('toilets')) out.add('toilets');
  if (yes('prayer_room') || yes('surau') || yes('musalla')) out.add('prayer');
  return FACILITIES.filter((f) => out.has(f));
}

/**
 * The rest areas beside a route from `fromS` on, nearest first: those the driver can turn into
 * (see the top of this file), one for each place (a services area mapped twice, as its outline and
 * as a point, is one), without the ones the trip already stops at.
 */
export function restAreasAlong(route: Route, pois: RestPoi[], fromS: number, skip: LngLat[] = []): RestArea[] {
  const line = route.line;
  const keepLeft = (route.steps[0]?.drivingSide ?? 'right') === 'left';
  const out: RestArea[] = [];
  for (const p of pois) {
    const pr = line.project(p.lngLat, Math.max(0, fromS - 50));
    if (pr.dist > REACH || pr.s < fromS || pr.s > line.length - 30) continue;
    const ahead = line.bearingAt(pr.s, 30);
    const side: 'left' | 'right' = pr.dist < 1 ? (keepLeft ? 'left' : 'right') : angleDiff(ahead, bearing(pr.point, p.lngLat)) < 0 ? 'left' : 'right';
    if (pr.dist > OVER_ROAD && side !== (keepLeft ? 'left' : 'right')) continue;
    if (skip.some((q) => haversine(q, p.lngLat) < 400)) continue;
    const name = p.tags.name || p.tags['name:en'] || p.tags.operator || p.tags.brand || '';
    const twin = out.find((a) => Math.abs(a.s - pr.s) < 400 && (a.name === name || !name || !a.name));
    if (twin) {
      if (!twin.name && name) twin.name = name;
      twin.facilities = FACILITIES.filter((f) => twin.facilities.includes(f) || facilitiesOf(p.tags).includes(f));
      continue;
    }
    out.push({ id: p.id, name, lngLat: p.lngLat, s: pr.s, side, off: Math.round(pr.dist), facilities: facilitiesOf(p.tags) });
  }
  return out.sort((a, b) => a.s - b.s);
}

/** What the guide shows at a moment: the rest area, how far ahead, and whether to say it now. */
export interface RestCall {
  area: RestArea;
  dist: number;
  /** Not said yet on this drive. */
  say: boolean;
}

/** The guide on one drive: which rest areas are coming, which were said, which the driver closed or chose. */
export class RestGuide {
  areas: RestArea[] = [];
  private said = new Set<string>();
  private closed = new Set<string>();
  /** The rest area the driver chose to stop at (its guidance is the route's now). */
  going: string | null = null;

  /** A new drive: nothing said or closed yet. */
  reset() {
    this.areas = [];
    this.said.clear();
    this.closed.clear();
    this.going = null;
  }

  /** The rest areas along the (new) route, kept with what was said and closed. */
  setAreas(areas: RestArea[]) {
    this.areas = areas;
  }

  /** The next rest area within reach `s` metres along the route, unless closed or already chosen. */
  at(s: number): RestCall | null {
    const next = this.areas.find((a) => a.s - s > 30);
    if (!next || next.s - s > REST_GUIDE_AHEAD || this.closed.has(next.id) || this.going === next.id) return null;
    return { area: next, dist: next.s - s, say: !this.said.has(next.id) };
  }

  /** Said (at a quiet moment): not again on this drive. */
  markSaid(id: string) {
    this.said.add(id);
  }

  /** The rest areas within `ahead` metres from `s` (to look up what they have before they are said). */
  within(s: number, ahead: number): RestArea[] {
    return this.areas.filter((a) => a.s > s && a.s - s <= ahead);
  }

  /** Closed by hand: not shown again on this drive. */
  close(id: string) {
    this.closed.add(id);
  }

  /** Chosen as a stop. */
  choose(id: string) {
    this.going = id;
  }

  /** Adds what was found around a rest area (a petrol station, a charger, food) to what it has. */
  addFacilities(id: string, found: Facility[]) {
    const a = this.areas.find((x) => x.id === id);
    if (a) a.facilities = FACILITIES.filter((f) => a.facilities.includes(f) || found.includes(f));
  }
}
