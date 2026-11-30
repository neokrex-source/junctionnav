import { afterEach, describe, expect, it, vi } from 'vitest';
import { currentPosition, locationRefused, waitForFix } from '../src/nav/sources';

type Ok = (p: { coords: { longitude: number; latitude: number } }) => void;
type No = (e: { code: number; message: string }) => void;

/** A browser geolocation that answers when the test says so. */
function fakeGeo() {
  const watches = new Map<number, { ok: Ok; no: No }>();
  let next = 1;
  let lookup: { ok: Ok; no: No } | null = null;
  const geo = {
    watchPosition: vi.fn((ok: Ok, no: No) => {
      const id = next++;
      watches.set(id, { ok, no });
      return id;
    }),
    clearWatch: vi.fn((id: number) => void watches.delete(id)),
    getCurrentPosition: vi.fn((ok: Ok, no: No) => void (lookup = { ok, no })),
  };
  vi.stubGlobal('navigator', { geolocation: geo });
  const err = (code: number) => ({ code, message: code === 1 ? 'User denied Geolocation' : 'Timeout expired' });
  return {
    geo,
    watches,
    fix: (lng: number, lat: number) => [...watches.values()].forEach((w) => w.ok({ coords: { longitude: lng, latitude: lat } })),
    fail: (code: number) => [...watches.values()].forEach((w) => w.no(err(code))),
    lookupFails: (code: number) => lookup?.no(err(code)),
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the first GPS fix after start', () => {
  it('says why a quick lookup failed, so a refusal is told apart from a slow GPS', async () => {
    const g = fakeGeo();
    const slow = currentPosition();
    g.lookupFails(3);
    const e1 = await slow.catch((e) => e);
    expect(locationRefused(e1)).toBe(false);
    const refused = currentPosition();
    g.lookupFails(1);
    const e2 = await refused.catch((e) => e);
    expect(locationRefused(e2)).toBe(true);
    expect(locationRefused(new Error('No geolocation'))).toBe(false);
    expect(locationRefused(null)).toBe(false);
  });

  it('waits out a cold GPS: timeouts on the way are ignored, the first fix answers and the watch ends', async () => {
    vi.useFakeTimers();
    const g = fakeGeo();
    const p = waitForFix(120_000);
    expect(g.watches.size).toBe(1);
    vi.advanceTimersByTime(40_000);
    g.fail(3); // the GPS saying it has nothing yet
    g.fail(2);
    vi.advanceTimersByTime(30_000);
    g.fix(101.6869, 3.139);
    await expect(p).resolves.toEqual([101.6869, 3.139]);
    expect(g.watches.size).toBe(0);
    expect(g.geo.clearWatch).toHaveBeenCalledTimes(1);
  });

  it('stops listening when location is refused', async () => {
    vi.useFakeTimers();
    const g = fakeGeo();
    const p = waitForFix(120_000);
    g.fail(1);
    const e = await p.catch((x) => x);
    expect(locationRefused(e)).toBe(true);
    expect(g.watches.size).toBe(0);
  });

  it('gives up after its patience, and a fix after that changes nothing', async () => {
    vi.useFakeTimers();
    const g = fakeGeo();
    const p = waitForFix(120_000);
    vi.advanceTimersByTime(119_000);
    expect(g.watches.size).toBe(1);
    vi.advanceTimersByTime(1_000);
    const e = await p.catch((x) => x);
    expect(String(e)).toMatch(/No GPS fix yet/);
    expect(locationRefused(e)).toBe(false);
    expect(g.watches.size).toBe(0);
  });

  it('ends the watch also when the fix comes before the watch has its id', async () => {
    const g = fakeGeo();
    g.geo.watchPosition.mockImplementationOnce((ok: Ok) => {
      ok({ coords: { longitude: 103.8, latitude: 1.35 } });
      return 7;
    });
    await expect(waitForFix(5_000)).resolves.toEqual([103.8, 1.35]);
    expect(g.geo.clearWatch).toHaveBeenCalledWith(7);
  });
});
