import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import vtpbf from 'vt-pbf';
import type { LngLat } from '../src/geo/geo';
import type { JunctionDataProvider, OsmData } from '../src/junction/osmdata';
import type { TerrainPatch, TerrainProvider } from '../src/junction/terrain';
import { decodeTile, protomapsClass, ROAD_ZOOM, tileOf } from '../src/map/roadTiles';
import type { OfflineClient } from '../src/offline/client';
import { HybridJunctionData, HybridPois, HybridRouter, HybridSearch, HybridTerrain, isNetworkError, LocalOnly, type OfflineSwitch, type OfflineUse } from '../src/offline/providers';
import type { RouteResult, Router } from '../src/routing/types';
import type { Category, PoiProvider, RawPoi } from '../src/search/categories';
import type { Place, PlaceSearchEngine } from '../src/search/places';
import { DEFAULTS, loadSettings, overpassList } from '../src/state/settings';

/** A pack client that answers everything from "the phone", and counts what it was asked. */
function packClient() {
  const asked: string[] = [];
  const client = {
    loaded: true,
    covers: () => true,
    route: async () => {
      asked.push('route');
      return { code: 'Ok', routes: [{ distance: 1000, duration: 60, geometry: { type: 'LineString', coordinates: [[101.6, 3.1], [101.61, 3.1]] }, legs: [{ steps: [], summary: '', distance: 1000, duration: 60 }] }], waypoints: [] };
    },
    junction: async () => {
      asked.push('junction');
      return { ways: [], nodes: [] } as unknown as OsmData;
    },
    search: async () => {
      asked.push('search');
      return [{ name: 'Pack place', kind: 'amenity=cafe', lngLat: [101.6, 3.1] as LngLat }];
    },
    nearest: async () => null,
    pois: async () => {
      asked.push('pois');
      return [{ name: 'Pack cafe', kind: 'amenity=cafe', lngLat: [101.6, 3.1] as LngLat }];
    },
  } as unknown as OfflineClient;
  return { client, asked };
}

const sw = (client: OfflineClient, mode: OfflineUse, available = true): OfflineSwitch => ({ available: () => available, mode: () => mode, client });

/** Something online (TomTom or a public server) that counts its calls, answering or failing as told. */
function online<T>(answer: () => Promise<T>) {
  const o = { calls: 0, get: () => (o.calls++, answer()) };
  return o;
}

describe('the "on this phone, with TomTom and Google" setting', () => {
  // The tests run in Node: a small stand-in for the browser's storage.
  beforeEach(() => {
    const m = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, String(v)),
      removeItem: (k: string) => void m.delete(k),
      clear: () => m.clear(),
    };
  });
  afterEach(() => delete (globalThis as { localStorage?: unknown }).localStorage);

  it('is kept in the settings; an unknown value goes back to the default', () => {
    localStorage.setItem('junctionnav.settings.v1', JSON.stringify({ offlineUse: 'local' }));
    expect(loadSettings().offlineUse).toBe('local');
    localStorage.setItem('junctionnav.settings.v1', JSON.stringify({ offlineUse: 'cloud' }));
    expect(loadSettings().offlineUse).toBe(DEFAULTS.offlineUse);
  });

  it('asks no Overpass server at all, while the others still have theirs', () => {
    expect(overpassList({ ...DEFAULTS, offlineUse: 'local' })).toEqual([]);
    expect(overpassList({ ...DEFAULTS, offlineUse: 'always' }).length).toBeGreaterThan(0);
    expect(overpassList({ ...DEFAULTS, offlineUse: 'auto' }).length).toBeGreaterThan(0);
  });
});

describe('providers on this phone only', () => {
  it('routes: TomTom first, and where it cannot answer the phone (the public router only stands in)', async () => {
    const { client, asked } = packClient();
    const tomtom = online<RouteResult>(async () => ({ routes: [{ provider: 'TomTom' } as RouteResult['routes'][number]], warnings: [] }));
    const r = await new HybridRouter(() => ({ name: 'TomTom', route: tomtom.get }) as Router, sw(client, 'local')).route({ origin: [101.6, 3.1], destination: [101.61, 3.1] });
    expect(r.routes[0].provider).toBe('TomTom');
    expect(asked).toEqual([]);
    // TomTom out of reach and the public router standing in: the pack plans it.
    const off = online<RouteResult>(() => Promise.reject(new LocalOnly('The routing server')));
    const r2 = await new HybridRouter(() => ({ name: 'TomTom', route: off.get }) as Router, sw(client, 'local')).route({ origin: [101.6, 3.1], destination: [101.61, 3.1] });
    expect(r2.routes[0].provider).toBe('Offline');
    expect(asked).toEqual(['route']);
  });

  it('junction detail from the pack only: Overpass is never asked', async () => {
    const { client, asked } = packClient();
    const overpass = online<OsmData>(async () => ({}) as OsmData);
    await new HybridJunctionData({ name: 'Overpass', fetch: overpass.get } as JunctionDataProvider, sw(client, 'local')).fetch([[101.6, 3.1]]);
    expect(overpass.calls).toBe(0);
    expect(asked).toEqual(['junction']);
  });

  it('search: TomTom first, the phone where it cannot (Photon only stands in)', async () => {
    const { client, asked } = packClient();
    const tt = online<Place[]>(async () => [{ name: 'TomTom place', lngLat: [101.6, 3.1] } as Place]);
    const engine = (s: { get: () => Promise<Place[]> }) => ({ search: s.get, reverse: async () => null }) as unknown as PlaceSearchEngine;
    expect((await new HybridSearch(() => engine(tt), sw(client, 'local')).search('kopi', null, 'en'))[0].name).toBe('TomTom place');
    const none = online<Place[]>(() => Promise.reject(new LocalOnly('The Photon search server')));
    expect((await new HybridSearch(() => engine(none), sw(client, 'local')).search('kopi', null, 'en'))[0].name).toBe('Pack place');
    expect(asked).toEqual(['search']);
  });

  it('places by category: TomTom first, the phone when the Overpass stand-in finds no server', async () => {
    const { client, asked } = packClient();
    const cat = { id: 'cafe', filter: '["amenity"="cafe"]' } as unknown as Category;
    const failing = { query: () => Promise.reject(new Error('Place search unavailable')) } as unknown as PoiProvider;
    const r: RawPoi[] = await new HybridPois(failing, sw(client, 'local')).query(cat, [[101.6, 3.1]], 500);
    expect(r[0].tags.name).toBe('Pack cafe');
    expect(asked).toEqual(['pois']);
  });

  it('ground heights from the pack or none: the terrain server is never asked', async () => {
    const tiles = online<TerrainPatch | null>(async () => ({}) as TerrainPatch);
    const pack = online<TerrainPatch | null>(async () => null);
    const t = new HybridTerrain({ name: 'Terrarium', fetch: tiles.get } as unknown as TerrainProvider, { name: 'Pack', fetch: pack.get } as unknown as TerrainProvider, { available: () => true, mode: () => 'local' });
    expect(await t.fetch([101.6, 3.1], 500)).toBeNull();
    const none = new HybridTerrain({ name: 'Terrarium', fetch: tiles.get } as unknown as TerrainProvider, { name: 'Pack', fetch: pack.get } as unknown as TerrainProvider, { available: () => false, mode: () => 'local' });
    expect(await none.fetch([101.6, 3.1], 500)).toBeNull();
    expect(tiles.calls).toBe(0);
    expect(pack.calls).toBe(1);
  });

  it('a stand-in for a public server reads as "not reachable", so the pack takes over', () => {
    expect(isNetworkError(new LocalOnly('The routing server'))).toBe(true);
    expect(isNetworkError(new Error('Place search unavailable'))).toBe(true);
    expect(isNetworkError(new Error('No route found in the offline data.'))).toBe(false);
  });
});

describe('routes on the offline maps\u2019 own roads', () => {
  it('knows the pack\u2019s road types (Protomaps) as the aligner\u2019s classes', () => {
    expect(protomapsClass('highway', 'motorway')).toBe('motorway');
    expect(protomapsClass('highway', 'motorway_link')).toBe('motorway');
    expect(protomapsClass('major_road', 'trunk')).toBe('trunk');
    expect(protomapsClass('minor_road', 'residential')).toBe('minor');
    expect(protomapsClass('minor_road', 'service')).toBe('service');
    expect(protomapsClass('path', 'footway')).toBeNull();
    expect(protomapsClass('major_road', '')).toBe('primary');
    expect(protomapsClass('other', '')).toBeNull();
  });

  it('reads the pack\u2019s road tiles: class, one-way, ramps and tunnels', () => {
    const at: LngLat = [101.69, 3.14];
    const [x, y] = tileOf(at, ROAD_ZOOM);
    const ext = 4096;
    const f = (props: Record<string, unknown>, y0: number) => ({ type: 2, properties: props, loadGeometry: () => [[{ x: 100, y: y0 }, { x: 4000, y: y0 }]] });
    const feats = [
      f({ kind: 'highway', kind_detail: 'motorway', oneway: 'yes' }, 500),
      f({ kind: 'highway', kind_detail: 'motorway', is_link: true, oneway: 'yes' }, 1500),
      f({ kind: 'major_road', kind_detail: 'primary', is_tunnel: true }, 2500),
      f({ kind: 'path', kind_detail: 'footway' }, 3500),
    ];
    const layers = { roads: { name: 'roads', version: 2, extent: ext, length: feats.length, feature: (i: number) => feats[i] } };
    const buf = new Uint8Array(vtpbf.fromVectorTileJs({ layers }));
    const d = decodeTile(buf, x, y, ROAD_ZOOM, 'protomaps');
    // The footway is not a road for cars.
    expect(d.first.length).toBe(3);
    expect(d.oneway).toEqual([1, 1, 0]);
    // 1 = ramp, 2 = tunnel.
    expect(d.flags).toEqual([0, 1, 2]);
    // The same tile read as OpenMapTiles finds nothing (no transportation layer).
    expect(decodeTile(buf, x, y, ROAD_ZOOM).first.length).toBe(0);
  });
});
