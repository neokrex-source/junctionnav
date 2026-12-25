/**
 * Writes the demo network's offline pack files (graph.bin, places.bin, tiles.pmtiles) for the browser check of
 * offline maps by country (scripts/dev/offline-countries-check.cjs). Runs only with DEMO_PACK_OUT.
 */
import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildDemo } from '../src/demo/network';
import { demoPack } from './offlineFixture';
import { demoTiles } from './demoTiles';

const out = process.env.DEMO_PACK_OUT;

describe.skipIf(!out)('demo pack files', () => {
  it('writes them', () => {
    const p = demoPack();
    mkdirSync(out!, { recursive: true });
    writeFileSync(join(out!, 'graph.bin'), Buffer.from(p.graph));
    writeFileSync(join(out!, 'places.bin'), Buffer.from(p.places));
    const d = buildDemo();
    writeFileSync(join(out!, 'demo.json'), JSON.stringify({ bounds: d.bounds, start: d.start }));
    // Map tiles with buildings, for the 3D junction views drawn from the pack.
    writeFileSync(join(out!, 'tiles.pmtiles'), demoTiles(d.bounds, d.start, d.osm.ways.map((w) => w.geometry.map((g) => [g.lon, g.lat] as [number, number]))));
    expect(p.graph.byteLength).toBeGreaterThan(100);
  });
});
