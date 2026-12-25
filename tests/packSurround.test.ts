import { describe, expect, it, vi } from 'vitest';
import vtpbf from 'vt-pbf';
import { LocalFrame, type LngLat } from '../src/geo/geo';
import { surroundScene, type SurroundData, type SurroundingsProvider } from '../src/junction/surroundings';
import { PackSurroundProvider, surroundFromTile, tilesOver } from '../src/offline/packSurroundings';
import { HybridSurround, type OfflineUse } from '../src/offline/providers';
import { PMTiles, type Source } from 'pmtiles';
import { buildDemo } from '../src/demo/network';
import { demoTiles } from './demoTiles';

const Z = 15;
const EXT = 4096;
/** Near the middle of its zoom-15 tile (Kampung Baru, Kuala Lumpur). */
const AT: LngLat = [101.7059, 3.146];

function tileOf(p: LngLat, z = Z): [number, number] {
  const n = 2 ** z;
  const r = (p[1] * Math.PI) / 180;
  return [Math.floor(((p[0] + 180) / 360) * n), Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n)];
}
/** Tile units of a point east and north of AT (metres), in tile (x, y). */
function px(tx: number, ty: number, e: number, nth: number, o: LngLat = AT) {
  const n = 2 ** Z;
  const lon = o[0] + e / (111_320 * Math.cos((o[1] * Math.PI) / 180));
  const lat = o[1] + nth / 110_574;
  const r = (lat * Math.PI) / 180;
  return { x: Math.round((((lon + 180) / 360) * n - tx) * EXT), y: Math.round((((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n - ty) * EXT) };
}
/** A square outline (outer ring, as vector tiles wind it) of side s metres centred at (e, n). */
function square(tx: number, ty: number, e: number, nth: number, s: number, o: LngLat = AT) {
  const h = s / 2;
  // North-west, north-east, south-east, south-west: clockwise on screen (y grows south).
  return [px(tx, ty, e - h, nth + h, o), px(tx, ty, e + h, nth + h, o), px(tx, ty, e + h, nth - h, o), px(tx, ty, e - h, nth - h, o), px(tx, ty, e - h, nth + h, o)];
}
type F = { type: number; properties: Record<string, unknown>; geom: { x: number; y: number }[][] };
function tile(layers: Record<string, F[]>): Uint8Array {
  const L: Record<string, unknown> = {};
  for (const [name, feats] of Object.entries(layers))
    L[name] = { name, version: 2, extent: EXT, length: feats.length, feature: (i: number) => ({ type: feats[i].type, properties: feats[i].properties, loadGeometry: () => feats[i].geom }) };
  return new Uint8Array(vtpbf.fromVectorTileJs({ layers: L }));
}

describe('surroundings from the offline maps\u2019 tiles', () => {
  const [tx, ty] = tileOf(AT);
  const poly = (properties: Record<string, unknown>, e: number, n: number, s: number): F => ({ type: 3, properties, geom: [square(tx, ty, e, n, s)] });
  const line = (properties: Record<string, unknown>, pts: [number, number][]): F => ({ type: 2, properties, geom: [pts.map(([e, n]) => px(tx, ty, e, n))] });
  const pt = (properties: Record<string, unknown>, e: number, n: number): F => ({ type: 1, properties, geom: [[px(tx, ty, e, n)]] });
  const buf = tile({
    buildings: [
      poly({ kind: 'building', height: 48 }, 60, 40, 30),
      poly({ kind: 'building' }, -50, 30, 10),
      poly({ kind: 'building' }, -50, -60, 25),
      poly({ kind: 'building_part', height: 80 }, 60, 40, 12),
      pt({ kind: 'address', addr_housenumber: '12' }, 10, 10),
      poly({ kind: 'building', height: 20 }, 0, 560, 20),
    ],
    landuse: [poly({ kind: 'park' }, -150, 150, 120), poly({ kind: 'farmland' }, 200, -200, 150), poly({ kind: 'military' }, 0, -300, 100)],
    water: [
      poly({ kind: 'water', kind_detail: 'reservoir' }, 250, 250, 80),
      line({ kind: 'water', kind_detail: 'river' }, [[-300, -100], [300, -120]]),
      line({ kind: 'water', kind_detail: 'stream', tunnel: 'culvert' }, [[-200, 50], [200, 60]]),
    ],
    roads: [
      line({ kind: 'rail', kind_detail: 'rail' }, [[-400, 300], [400, 320]]),
      line({ kind: 'rail', kind_detail: 'subway', is_tunnel: true }, [[-400, 0], [400, 0]]),
      line({ kind: 'highway', kind_detail: 'motorway' }, [[-400, -20], [400, -20]]),
    ],
    pois: [
      pt({ kind: 'fuel', name: 'Petronas Jalan Ampang' }, 100, -50),
      pt({ kind: 'hotel', name: 'Hotel Seri', 'name:ja': 'ホテル・セリ' }, -90, 120),
      pt({ kind: 'hotel' }, -80, 110),
      pt({ kind: 'fuel', name: 'Too far' }, 550, 0),
      pt({ kind: 'cafe', name: 'Kopitiam' }, 20, 20),
    ],
    places: [pt({ kind: 'locality', kind_detail: 'town', name: 'Kampung Baru' }, 300, 200)],
  });

  it('reads buildings, land use, water, rivers, railways and labels in the shape Overpass answers in', () => {
    const d: SurroundData = { ways: [], rels: [], pois: [] };
    surroundFromTile(buf, Z, tx, ty, AT, d);
    const bld = d.ways.filter((w) => w.tags.building);
    // Building parts, address points and buildings far from the junction are left out.
    expect(bld.length).toBe(3);
    expect(bld[0].tags.height).toBe('48');
    // A small footprint with no height is a house; a bigger one keeps the usual block.
    expect(bld.map((b) => b.tags.building)).toEqual(['yes', 'house', 'yes']);
    expect(d.ways.filter((w) => w.tags.leisure === 'park' || w.tags.landuse === 'farmland').length).toBe(2);
    expect(d.ways.some((w) => w.tags.landuse === 'military')).toBe(false);
    expect(d.ways.filter((w) => w.tags.natural === 'water').length).toBe(1);
    // A stream in a culvert is underground: not drawn.
    expect(d.ways.filter((w) => w.tags.waterway).map((w) => w.tags.waterway)).toEqual(['river']);
    expect(d.ways.filter((w) => w.tags.railway).map((w) => [w.tags.railway, w.tags.tunnel ?? ''])).toEqual([
      ['rail', ''],
      ['subway', 'yes'],
    ]);
    // Roads are not surroundings (the 3D view draws them from the junction data).
    expect(d.ways.some((w) => w.tags.highway)).toBe(false);
    expect(d.pois.map((p) => p.tags.name).sort()).toEqual(['Hotel Seri', 'Kampung Baru', 'Petronas Jalan Ampang']);
    expect(d.pois.find((p) => p.tags.name === 'Hotel Seri')?.tags['name:ja']).toBe('ホテル・セリ');
    expect(d.pois.find((p) => p.tags.name === 'Kampung Baru')?.tags.place).toBe('town');
    // Outlines are closed, like Overpass's.
    for (const w of d.ways.filter((w) => w.tags.building)) expect(w.geometry[0]).toEqual(w.geometry[w.geometry.length - 1]);
  });

  it('gives the 3D view buildings with their heights, areas, lines and labels', () => {
    const d: SurroundData = { ways: [], rels: [], pois: [] };
    surroundFromTile(buf, Z, tx, ty, AT, d);
    const sc = surroundScene(d, new LocalFrame(AT), [], 'ja');
    expect(sc.buildings.length).toBe(3);
    const tall = sc.buildings.find((b) => b.height === 48);
    expect(tall?.kind).toBe('tower');
    // Where it is: about 60 m east and 40 m north, 30 m across.
    const xs = tall!.ring.map((p) => p[0]);
    const ys = tall!.ring.map((p) => p[1]);
    expect((Math.min(...xs) + Math.max(...xs)) / 2).toBeCloseTo(60, -0.5);
    expect((Math.min(...ys) + Math.max(...ys)) / 2).toBeCloseTo(40, -0.5);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(30, -0.5);
    expect(sc.buildings.filter((b) => b.kind === 'house').length).toBe(1);
    expect(sc.areas.map((a) => a.kind).sort()).toEqual(['farm', 'park', 'water']);
    expect(sc.lines.map((l) => l.kind).sort()).toEqual(['rail', 'river']);
    expect(sc.labels.map((l) => l.text)).toEqual(expect.arrayContaining(['ホテル・セリ', 'Kampung Baru', 'Petronas Jalan Ampang']));
  });

  it('cuts a building that spans two tiles at the tile edge, so it is drawn once', () => {
    // A building across the east edge of the tile, read from both tiles, at a junction by that edge.
    const edge: LngLat = [((tx + 1) / 2 ** Z) * 360 - 180, AT[1]];
    const across = (x: number) =>
      // Vector tiles carry a margin beyond the edge: the same outline, past it, in each tile.
      tile({ buildings: [{ type: 3, properties: { kind: 'building', height: 12 }, geom: [square(x, ty, 0, 0, 40, edge)] }] });
    const d: SurroundData = { ways: [], rels: [], pois: [] };
    surroundFromTile(across(tx), Z, tx, ty, edge, d);
    surroundFromTile(across(tx + 1), Z, tx + 1, ty, edge, d);
    const sc = surroundScene(d, new LocalFrame(edge), []);
    expect(sc.buildings.length).toBe(2);
    const widths = sc.buildings.map((b) => Math.max(...b.ring.map((p) => p[0])) - Math.min(...b.ring.map((p) => p[0])));
    // The two halves together are the building's 40 m, not two whole copies.
    expect(widths[0] + widths[1]).toBeCloseTo(40, -0.5);
  });

  it('reads the tiles around the junction at the packs\u2019 depth (at most zoom 15), none beyond them', async () => {
    const asked: string[] = [];
    const get = vi.fn(async (z: number, x: number, y: number) => {
      asked.push(`${z}/${x}/${y}`);
      return z === Z && x === tx && y === ty ? buf.slice().buffer : new ArrayBuffer(0);
    });
    const at15 = await new PackSurroundProvider(get, () => 15).fetch(AT);
    expect(asked.length).toBeGreaterThanOrEqual(2);
    expect(asked.length).toBeLessThanOrEqual(9);
    expect(asked).toContain(`${Z}/${tx}/${ty}`);
    expect(at15.ways.filter((w) => w.tags.building).length).toBe(3);
    // Nearest buildings first.
    const first = at15.ways[0];
    expect(first.tags.building).toBeDefined();
    asked.length = 0;
    await new PackSurroundProvider(get, () => 16).fetch(AT);
    expect(asked.every((a) => a.startsWith('15/'))).toBe(true);
    asked.length = 0;
    await new PackSurroundProvider(get, () => 14).fetch(AT);
    expect(asked.every((a) => a.startsWith('14/'))).toBe(true);
    expect(asked.length).toBeLessThanOrEqual(4);
    asked.length = 0;
    const none = await new PackSurroundProvider(get, () => null).fetch(AT);
    expect(asked.length).toBe(0);
    expect(none.ways.length + none.pois.length).toBe(0);
  });

  it('covers 700 m around the junction with the tiles it reads', () => {
    const tiles = tilesOver([AT[0] - 0.0064, AT[1] - 0.0064, AT[0] + 0.0064, AT[1] + 0.0064], Z);
    expect(tiles).toContainEqual([tx, ty]);
    const xs = tiles.map((t) => t[0]);
    const ys = tiles.map((t) => t[1]);
    expect(new Set(xs).size * new Set(ys).size).toBe(tiles.length);
  });
});

describe('which source the 3D view\u2019s surroundings come from', () => {
  const data = (from: string): SurroundData => ({ ways: [{ id: 1, tags: { building: 'yes', from }, geometry: [] }], rels: [], pois: [] });
  const make = (mode: OfflineUse, covered: boolean, online: 'ok' | 'fail' = 'ok') => {
    const calls = { online: 0, pack: 0 };
    const on: SurroundingsProvider = {
      fetch: async () => {
        calls.online++;
        if (online === 'fail') throw new Error('Surroundings unavailable (504)');
        return data('overpass');
      },
    };
    const pack = { covers: () => covered, fetch: async () => (calls.pack++, data('pack')) };
    return { h: new HybridSurround(() => on, pack, () => mode), calls };
  };
  const from = (d: SurroundData) => d.ways[0]?.tags.from ?? 'none';

  it('auto: Overpass while it answers, the offline maps when it does not', async () => {
    expect(from(await make('auto', true).h.fetch(AT))).toBe('overpass');
    expect(from(await make('auto', true, 'fail').h.fetch(AT))).toBe('pack');
    await expect(make('auto', false, 'fail').h.fetch(AT)).rejects.toThrow(/unavailable/);
  });

  it('always offline: the offline maps first, Overpass beyond them', async () => {
    const a = make('always', true);
    expect(from(await a.h.fetch(AT))).toBe('pack');
    expect(a.calls.online).toBe(0);
    expect(from(await make('always', false).h.fetch(AT))).toBe('overpass');
  });

  it('phone only: the offline maps, and beyond them nothing (Overpass is never asked)', async () => {
    const a = make('local', true);
    expect(from(await a.h.fetch(AT))).toBe('pack');
    const b = make('local', false);
    expect(from(await b.h.fetch(AT))).toBe('none');
    expect(a.calls.online + b.calls.online).toBe(0);
  });
});

describe('the demo pack\u2019s map tiles, through the PMTiles reader', () => {
  it('give the demo junctions buildings, a park, a petrol station and a town', async () => {
    const d = buildDemo();
    const bytes = demoTiles(d.bounds, d.start, d.osm.ways.map((w) => w.geometry.map((g) => [g.lon, g.lat] as LngLat)));
    const src: Source = { getKey: () => 'demo', getBytes: async (o, l) => ({ data: bytes.slice(o, o + l).buffer }) };
    const pm = new PMTiles(src);
    const h = await pm.getHeader();
    expect(h.maxZoom).toBe(15);
    const get = async (z: number, x: number, y: number) => (await pm.getZxy(z, x, y))?.data ?? new ArrayBuffer(0);
    const inBox = (p: LngLat) => p[0] >= h.minLon && p[0] <= h.maxLon && p[1] >= h.minLat && p[1] <= h.maxLat;
    const got = await new PackSurroundProvider(get, (p) => (inBox(p) ? h.maxZoom : null)).fetch(d.start);
    const sc = surroundScene(got, new LocalFrame(d.start), []);
    expect(sc.buildings.length).toBeGreaterThan(80);
    expect(new Set(sc.buildings.map((b) => b.height)).size).toBeGreaterThan(10);
    expect(sc.areas.some((a) => a.kind === 'park')).toBe(true);
    expect(sc.labels.map((l) => l.text)).toEqual(expect.arrayContaining(['Petronas Demo', 'Pekan Demo']));
    // Beyond the tiles: nothing is read.
    expect((await new PackSurroundProvider(get, (p) => (inBox(p) ? 15 : null)).fetch([110, 1])).ways.length).toBe(0);
  });
});
