/**
 * Online services with an offline fallback. In "auto" mode the online service is used and the
 * offline pack takes over when there is no connection; in "always" mode the pack is used first.
 * In "local" mode (on this phone, with TomTom and Google) the pack answers everything the public
 * servers did (junction detail, tunnels, tolls, speed limits, terrain, the buildings and land
 * use around junctions, read from its map tiles), and routing, search and
 * places still ask TomTom first, falling back to the pack: the public routing, Overpass and
 * Photon servers stand in as ones that never answer, so the pack takes over (see main.ts).
 */
import type { LngLat } from '../geo/geo';
import type { JunctionDataProvider, OsmData, OsmWay } from '../junction/osmdata';
import type { SurroundData, SurroundingsProvider } from '../junction/surroundings';
import type { TerrainPatch, TerrainProvider } from '../junction/terrain';
import { densifyPath, type TollPoint, type TollProvider } from '../nav/tolls';
import type { SpeedData, SpeedProvider } from '../nav/speed';
import type { TunnelProvider } from '../nav/tunnels';
import { labelRoutes, normalizeOsrm, sameRoute } from '../routing/osrm';
import type { RouteRequest, RouteResult, Router } from '../routing/types';
import type { Category, PoiProvider, RawPoi } from '../search/categories';
import type { Place, PlaceSearchEngine } from '../search/places';
import type { OfflineClient } from './client';
import type { OfflinePlace } from './places';

export type OfflineUse = 'auto' | 'always' | 'local';

export interface OfflineSwitch {
  /** The pack is installed and loaded. */
  available(): boolean;
  mode(): OfflineUse;
  client: OfflineClient;
}

export function isNetworkError(e: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  const m = String((e as Error)?.message ?? e);
  // Also busy or broken servers (rate limits, 5xx): the offline maps can answer instead.
  if (e instanceof LocalOnly) return true;
  return e instanceof TypeError || /Failed to fetch|NetworkError|Load failed|network|Overpass unavailable|Surroundings unavailable|Place search unavailable|timed? ?out|\((429|5\d\d)\)/i.test(m);
}

function useOfflineFirst(sw: OfflineSwitch): boolean {
  return sw.available() && (sw.mode() === 'always' || sw.mode() === 'local' || (typeof navigator !== 'undefined' && navigator.onLine === false));
}

/**
 * The pack first, except where TomTom answers first in "local" mode (routing, search, places):
 * there the online path is TomTom with the pack behind it, and no public server.
 */
function packFirst(sw: OfflineSwitch): boolean {
  return useOfflineFirst(sw) && !(sw.mode() === 'local' && (typeof navigator === 'undefined' || navigator.onLine !== false));
}

/** Thrown in place of asking a public server in "local" mode, so the pack takes over. */
export class LocalOnly extends Error {
  constructor(what: string) {
    super(`${what} is not asked on this phone-only setting.`);
    this.name = 'LocalOnly';
  }
}

/** OSRM-shaped routing on the offline graph. */
export class OfflineRouter implements Router {
  readonly name = 'Offline';
  constructor(private client: OfflineClient) {}

  async route(req: RouteRequest): Promise<RouteResult> {
    const coords = [req.origin, ...(req.via ?? []), req.destination];
    const bearings = [req.bearing ?? null, ...(req.via ?? []).map((_, i) => req.viaBearings?.[i] ?? null), req.destinationBearing ?? null];
    // Each download is a country or region with its own road graph: a route offline stays in one.
    if (!this.client.covers(coords))
      throw new Error(
        this.client.covers([req.origin]) || this.client.covers([req.destination])
          ? 'This trip goes beyond the offline maps on this device: an offline route stays within one downloaded country or region.'
          : 'There are no offline maps on this device for this trip. Download the country (or region) in Settings → Offline.',
      );
    const res = await this.client.route({ coords, bearings, avoid: { tolls: req.avoid?.tolls, motorways: req.avoid?.motorways } });
    if (res.code !== 'Ok') throw new Error(res.message ?? 'No route found in the offline data.');
    const routes = normalizeOsrm(res, 'Offline');
    const warnings: string[] = [];
    if (req.offerTollFree && !req.avoid?.tolls && routes[0]?.hasToll) {
      try {
        const alt = await this.client.route({ coords, bearings, avoid: { tolls: true, motorways: req.avoid?.motorways } });
        if (alt.code === 'Ok') {
          const r = normalizeOsrm(alt, 'Offline')[0];
          if (r && !sameRoute(r, routes[0])) routes.push(r);
        }
      } catch {
        /* the main route is enough */
      }
    }
    labelRoutes(routes);
    return { routes, warnings };
  }
}

/**
 * The offline maps first, wherever they cover the trip; the online router (OSRM) where they do
 * not, or when they find no route. What plans the routes when TomTom cannot answer (no key, the
 * key refused or used up, TomTom not reachable): the phone needs no routing server then.
 */
export class OfflineFirstRouter implements Router {
  constructor(
    private sw: OfflineSwitch,
    private online: () => Router,
    /** Off in Settings: the online router as before. */
    private enabled: () => boolean = () => true,
  ) {}

  private covers(req: RouteRequest): boolean {
    return this.enabled() && this.sw.available() && this.sw.client.covers([req.origin, ...(req.via ?? []), req.destination]);
  }

  get name() {
    return this.enabled() && this.sw.available() ? 'Offline' : this.online().name;
  }

  async route(req: RouteRequest, signal?: AbortSignal): Promise<RouteResult> {
    if (!this.covers(req)) return this.online().route(req, signal);
    try {
      return await new OfflineRouter(this.sw.client).route(req);
    } catch (e) {
      if (signal?.aborted) throw e;
      const r = await this.online().route(req, signal);
      r.warnings.unshift(`The offline maps found no route here (${(e as Error).message}); this one comes from the online router.`);
      return r;
    }
  }
}

export class HybridRouter implements Router {
  constructor(
    private online: () => Router,
    private sw: OfflineSwitch,
  ) {}
  get name() {
    return packFirst(this.sw) ? 'Offline' : this.online().name;
  }
  async route(req: RouteRequest, signal?: AbortSignal): Promise<RouteResult> {
    const off = new OfflineRouter(this.sw.client);
    if (packFirst(this.sw)) {
      try {
        return await off.route(req);
      } catch (e) {
        if (this.sw.mode() === 'always' && navigator.onLine) {
          const r = await this.online().route(req, signal);
          r.warnings.unshift(`Offline routing failed (${(e as Error).message}); used the online router.`);
          return r;
        }
        throw e;
      }
    }
    try {
      return await this.online().route(req, signal);
    } catch (e) {
      if (!this.sw.available() || !isNetworkError(e) || signal?.aborted) throw e;
      const r = await off.route(req);
      r.warnings.unshift('No internet connection: this route was planned with the offline maps.');
      return r;
    }
  }
}

function toPlace(p: OfflinePlace, lang: string): Place {
  const label = lang === 'en' && p.alt ? p.alt : p.name;
  return { name: label, sub: describeKind(p.kind), lngLat: p.lngLat };
}

/** Plain words for the OSM tag, for the second line of a search result. */
export function describeKind(kind: string): string {
  const [k, v = ''] = kind.split('=');
  const words: Record<string, string> = {
    fuel: 'Petrol station',
    charging_station: 'EV charging',
    parking: 'Parking',
    restaurant: 'Restaurant',
    fast_food: 'Fast food',
    cafe: 'Café',
    food_court: 'Food court',
    hospital: 'Hospital',
    clinic: 'Clinic',
    school: 'School',
    university: 'University',
    college: 'College',
    place_of_worship: 'Place of worship',
    mosque: 'Mosque',
    services: 'Rest area',
    rest_area: 'Rest area',
    motorway_junction: 'Interchange',
    toll_booth: 'Toll plaza',
    toll_gantry: 'Toll gantry',
    station: 'Station',
    aerodrome: 'Airport',
    mall: 'Shopping mall',
    supermarket: 'Supermarket',
    convenience: 'Convenience store',
    hotel: 'Hotel',
    attraction: 'Attraction',
    park: 'Park',
    city: 'City',
    town: 'Town',
    village: 'Village',
    suburb: 'Area',
    neighbourhood: 'Neighbourhood',
  };
  if (k === 'highway' && !words[v]) return 'Street';
  return (words[v] ?? v.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())) + ' · offline';
}

export class HybridSearch implements PlaceSearchEngine {
  constructor(
    private online: () => PlaceSearchEngine,
    private sw: OfflineSwitch,
  ) {}
  private async offline(q: string, near: LngLat | null, lang: string): Promise<Place[]> {
    return (await this.sw.client.search(q, near, 10)).map((p) => toPlace(p, lang));
  }
  async search(q: string, near: LngLat | null, lang: string, signal?: AbortSignal): Promise<Place[]> {
    if (packFirst(this.sw)) return this.offline(q, near, lang);
    try {
      return await this.online().search(q, near, lang, signal);
    } catch (e) {
      if (!this.sw.available() || !isNetworkError(e) || signal?.aborted) throw e;
      return this.offline(q, near, lang);
    }
  }
  async reverse(p: LngLat, signal?: AbortSignal): Promise<Place | null> {
    const off = async () => {
      const n = await this.sw.client.nearest(p);
      return n ? toPlace(n, 'en') : null;
    };
    if (packFirst(this.sw)) return off();
    try {
      return await this.online().reverse(p, signal);
    } catch (e) {
      if (!this.sw.available() || !isNetworkError(e)) throw e;
      return off();
    }
  }
}

export class HybridJunctionData implements JunctionDataProvider {
  constructor(
    private online: JunctionDataProvider,
    private sw: OfflineSwitch,
  ) {}
  get name() {
    return useOfflineFirst(this.sw) ? 'Offline' : this.online.name;
  }
  async fetch(points: LngLat[], signal?: AbortSignal): Promise<OsmData> {
    if (useOfflineFirst(this.sw)) return this.sw.client.junction(points);
    try {
      return await this.online.fetch(points, signal);
    } catch (e) {
      if (!this.sw.available() || signal?.aborted) throw e;
      return this.sw.client.junction(points);
    }
  }
}

export class HybridTunnels implements TunnelProvider {
  constructor(
    private online: () => TunnelProvider,
    private sw: OfflineSwitch,
  ) {}
  get name() {
    return 'Hybrid';
  }
  async fetch(path: LngLat[], signal?: AbortSignal): Promise<OsmWay[]> {
    if (useOfflineFirst(this.sw)) return this.sw.client.tunnels(path);
    try {
      return await this.online().fetch(path, signal);
    } catch (e) {
      if (!this.sw.available() || signal?.aborted) throw e;
      return this.sw.client.tunnels(path);
    }
  }
}

/**
 * Toll booths along the route: Overpass, with the pack's named toll plazas when there is no
 * connection (or first, when the settings say "always offline").
 */
export class HybridTolls implements TollProvider {
  constructor(
    private online: () => TollProvider,
    private sw: OfflineSwitch,
  ) {}
  get name() {
    return 'Hybrid';
  }
  private async offline(path: LngLat[]): Promise<TollPoint[]> {
    // The pack measures to points, so the path gets one every 60 m.
    const list = await this.sw.client.pois(['barrier=toll_booth'], densifyPath(path, 60), 45);
    return list.map((p) => ({ id: `offline/${p.lngLat[0].toFixed(6)},${p.lngLat[1].toFixed(6)}`, at: p.lngLat, name: p.name }));
  }
  async fetch(path: LngLat[], signal?: AbortSignal): Promise<TollPoint[]> {
    if (useOfflineFirst(this.sw)) return this.offline(path);
    try {
      return await this.online().fetch(path, signal);
    } catch (e) {
      if (!this.sw.available() || signal?.aborted) throw e;
      return this.offline(path);
    }
  }
}

/**
 * Speed limits and cameras along the route: Overpass, with the pack's roads and speed cameras
 * when there is no connection (or first, when the settings say "always offline").
 */
export class HybridSpeed implements SpeedProvider {
  constructor(
    private online: () => SpeedProvider,
    private sw: OfflineSwitch,
  ) {}
  private offline(path: LngLat[]): Promise<SpeedData> {
    // The pack measures to points, so the path gets one every 20 m.
    return this.sw.client.speed(densifyPath(path, 20));
  }
  async fetch(path: LngLat[], signal?: AbortSignal): Promise<SpeedData> {
    if (useOfflineFirst(this.sw)) return this.offline(path);
    try {
      return await this.online().fetch(path, signal);
    } catch (e) {
      if (!this.sw.available() || signal?.aborted) throw e;
      return this.offline(path);
    }
  }
}

/**
 * Buildings, land use, water and labels around a junction's 3D view: Overpass, with the packs'
 * map tiles when there is no connection, or first on "always offline" and "phone only". On
 * "phone only" a junction beyond the downloads has none (Overpass is never asked).
 */
export class HybridSurround implements SurroundingsProvider {
  constructor(
    private online: () => SurroundingsProvider,
    private pack: SurroundingsProvider & { covers(p: LngLat): boolean },
    private mode: () => OfflineUse,
  ) {}
  async fetch(p: LngLat, signal?: AbortSignal): Promise<SurroundData> {
    const covered = this.pack.covers(p);
    const mode = this.mode();
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (covered && (mode !== 'auto' || offline)) return this.pack.fetch(p, signal);
    if (mode === 'local') return { ways: [], rels: [], pois: [] };
    try {
      return await this.online().fetch(p, signal);
    } catch (e) {
      if (!covered || signal?.aborted) throw e;
      return this.pack.fetch(p, signal);
    }
  }
}

/**
 * Ground heights for the 3D junction views: the online terrain tiles, with the pack's heights
 * taking over when there is no connection (or first, when the settings say "always offline").
 * `available` is whether the installed pack has heights at all.
 */
export class HybridTerrain implements TerrainProvider {
  constructor(
    private online: TerrainProvider,
    private offline: TerrainProvider,
    private sw: { available(): boolean; mode(): OfflineUse },
  ) {}
  get name() {
    return this.offlineFirst() ? this.offline.name : this.online.name;
  }
  private offlineFirst(): boolean {
    return this.sw.available() && (this.sw.mode() === 'always' || this.sw.mode() === 'local' || (typeof navigator !== 'undefined' && navigator.onLine === false));
  }
  async fetch(center: LngLat, radius: number, signal?: AbortSignal): Promise<TerrainPatch | null> {
    // On this phone only: the pack's heights or none (flat ground), never the terrain servers.
    if (this.sw.mode() === 'local') return this.sw.available() ? this.offline.fetch(center, radius).catch(() => null) : null;
    if (this.offlineFirst()) {
      const t = await this.offline.fetch(center, radius).catch(() => null);
      // Outside the pack, or an older pack without heights: online if there is a connection.
      if (t || (typeof navigator !== 'undefined' && navigator.onLine === false)) return t;
    }
    try {
      return await this.online.fetch(center, radius, signal);
    } catch (e) {
      if (!this.sw.available() || signal?.aborted) throw e;
      return this.offline.fetch(center, radius);
    }
  }
}

/** '["amenity"~"^(restaurant|cafe)$"]' -> ['amenity=restaurant', 'amenity=cafe'] */
export function kindsOf(filter: string): string[] {
  const out: string[] = [];
  for (const m of filter.matchAll(/\["([^"]+)"(=|~)"([^"]+)"\]/g)) {
    const [, k, op, v] = m;
    const vals = op === '=' ? [v] : v.replace(/^\^\(?|\)?\$$/g, '').split('|');
    for (const x of vals) out.push(`${k}=${x}`);
  }
  return out;
}

export class HybridPois implements PoiProvider {
  constructor(
    private online: PoiProvider,
    private sw: OfflineSwitch,
  ) {}
  private async offline(cat: Category, points: LngLat[], radius: number): Promise<RawPoi[]> {
    const list = await this.sw.client.pois(kindsOf(cat.filter), points, radius);
    return list.map((p, i) => {
      const [k, v] = p.kind.split('=');
      return { id: `offline/${i}/${p.lngLat.join(',')}`, lngLat: p.lngLat, tags: { name: p.name, ...(p.alt ? { 'name:en': p.alt } : {}), [k]: v } };
    });
  }
  async query(cat: Category, points: LngLat[], radius: number, signal?: AbortSignal): Promise<RawPoi[]> {
    if (packFirst(this.sw)) return this.offline(cat, points, radius);
    try {
      return await this.online.query(cat, points, radius, signal);
    } catch (e) {
      if (!this.sw.available() || signal?.aborted) throw e;
      return this.offline(cat, points, radius);
    }
  }
}
