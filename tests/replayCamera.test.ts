import { describe, expect, it } from 'vitest';
import { clampZoom, easeHeading, MAX_FOLLOW_ZOOM, MIN_FOLLOW_ZOOM } from '../src/ui/replayCamera';

describe('replay camera', () => {
  it('turns toward the car\u2019s heading smoothly, the short way round', () => {
    // None yet: straight to the car's.
    expect(easeHeading(null, 90, 16)).toBe(90);
    // A frame later, a little of the way; after a long gap, all of it.
    const a = easeHeading(0, 90, 16);
    expect(a).toBeGreaterThan(0);
    expect(a).toBeLessThan(10);
    expect(easeHeading(0, 90, 10_000)).toBeCloseTo(90, 3);
    // From 350 to 10 goes through north, not back round through 180.
    const b = easeHeading(350, 10, 200);
    expect(b > 350 || b < 10).toBe(true);
    expect(easeHeading(350, 10, 10_000)).toBeCloseTo(10, 3);
    // Half-way in about its time constant (1 - 1/e of the way).
    expect(easeHeading(0, 100, 450)).toBeCloseTo(100 * (1 - Math.exp(-1)), 3);
  });

  it('keeps the follow zoom within a street-level range', () => {
    expect(clampZoom(25)).toBe(MAX_FOLLOW_ZOOM);
    expect(clampZoom(3)).toBe(MIN_FOLLOW_ZOOM);
    expect(clampZoom(15.5)).toBe(15.5);
  });
});
