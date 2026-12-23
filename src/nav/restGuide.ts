/**
 * The R&R guide. The next rest area on the route (an R&R, services, a rest stop), once it is within
 * 2 km: its name, how far, which side, what it has (petrol, EV charging, food), the lane its way in
 * leaves from, and a way to stop there. Only rest areas the driver can turn into count: on the side
 * traffic keeps to (the left in Malaysia), or standing over the road like an overhead R&R that
 * serves both ways. One across the other carriageway serves the traffic going the other way, and
 * is left out.
 *
 * The voice says only that it is coming and how far: once within 2 km ("In 2 kilometres, there is
 * an R&R.") and once more about 1 km before it ("In 1 kilometre, there is an R&R."), each in a gap
 * between the turn-by-turn prompts. Its name, side and what it has are on the card.
 *
 * Stopping there adds the R&R as the next stop, so the route turns off into it and the usual
 * guidance (the exit's heads-ups, its lanes and its junction view) brings the driver in.
 */
import { angleDiff, bearing, haversine, type LngLat } from '../geo/geo';
import type { Route } from '../routing/types';

/** The guide comes up this far before the rest area (metres along the route). */
export const REST_GUIDE_AHEAD = 2000;
/**
 * The second call comes from this far before the rest area (its middle: the way in leaves the road
 * a few hundred metres before that), and not closer than REST_NEAR_LAST, where it would come too
 * late to move over for it. It needs the first call to have come at least REST_NEAR_GAP before
 * that: a first call held back that late by the guidance said it just now.
 */
export const REST_NEAR = 1000;
export const REST_NEAR_LAST = 500;
export const REST_NEAR_GAP = 500;
/** A later first call than this, and it is said even when the guidance is about to speak. */
export const REST_GUIDE_LATE = 1400;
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
  /** The lane its way in leaves from: the side traffic keeps to (an overhead R&R's too). */
  lane: 'left' | 'right';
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
    out.push({ id: p.id, name, lngLat: p.lngLat, s: pr.s, side, off: Math.round(pr.dist), facilities: facilitiesOf(p.tags), lane: keepLeft ? 'left' : 'right' });
  }
  return out.sort((a, b) => a.s - b.s);
}

/** What the guide shows at a moment: the rest area, how far ahead, and what is still to say. */
export interface RestCall {
  area: RestArea;
  dist: number;
  /** Not said yet on this drive. */
  say: boolean;
  /** Said, and now near enough for the second call (not said yet). */
  near: boolean;
}

/**
 * The next maneuver's guidance speaks within `secs` seconds: a heads-up at one of its usual
 * distances (2 km, 1 km, 500 m, 400 m, 180 m) or its "now" prompt. The R&R guide waits for a gap
 * rather than push those back.
 */
export function guidanceSoon(distToNext: number, speed: number, secs = 12): boolean {
  const v = Math.max(speed, 8);
  const within = v * secs;
  if (distToNext <= within + Math.max(30, v * 5)) return true;
  return [2000, 1000, 500, 400, 180].some((t) => distToNext > t && distToNext - t <= within);
}

/** The guide on one drive: which rest areas are coming, which were said, which the driver closed or chose. */
export class RestGuide {
  areas: RestArea[] = [];
  /** Said, and how far before the rest area it was said. */
  private said = new Map<string, number>();
  private nearSaid = new Set<string>();
  private closed = new Set<string>();
  /** The rest area the driver chose to stop at (its guidance is the route's now). */
  going: string | null = null;

  /** A new drive: nothing said or closed yet. */
  reset() {
    this.areas = [];
    this.said.clear();
    this.nearSaid.clear();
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
    const dist = next.s - s;
    const saidAt = this.said.get(next.id);
    const near = saidAt != null && saidAt >= REST_NEAR + REST_NEAR_GAP && !this.nearSaid.has(next.id) && dist <= REST_NEAR && dist > REST_NEAR_LAST;
    return { area: next, dist, say: saidAt == null, near };
  }

  /** Said (at a quiet moment) `dist` metres before it: not again on this drive. */
  markSaid(id: string, dist = REST_GUIDE_AHEAD) {
    this.said.set(id, dist);
  }

  /** The second call (about 1 km before it) was said. */
  markNear(id: string) {
    this.nearSaid.add(id);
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
