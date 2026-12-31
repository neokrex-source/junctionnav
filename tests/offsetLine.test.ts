import { describe, expect, it } from 'vitest';
import { offsetLine } from '../src/junction/scene';
import type { XY } from '../src/geo/geo';

/** A line in 3.5 m steps: `first` metres heading b0 (degrees, 0 = north), then `then` metres heading b1. */
function bent(b0: number, b1: number, first = 63, then = 63): XY[] {
  const pts: XY[] = [[0, 0]];
  const step = (b: number) => {
    const [x, y] = pts[pts.length - 1];
    const r = (b * Math.PI) / 180;
    pts.push([x + 3.5 * Math.sin(r), y + 3.5 * Math.cos(r)]);
  };
  for (let d = 0; d < first; d += 3.5) step(b0);
  for (let d = 0; d < then; d += 3.5) step(b1);
  return pts;
}

/** Rises smoothly from 0 to `max` over the first 40 m, as a road pushed clear of another from the split. */
const ramp = (pts: XY[], max: number) => pts.map((_, i) => max * Math.min(1, (i * 3.5) / 40) ** 2);

/** Where a moved line steps backwards (against its own direction) or folds back on itself. */
function problems(orig: XY[], moved: XY[]): string[] {
  const out: string[] = [];
  for (let i = 1; i < moved.length; i++) {
    const o = [orig[i][0] - orig[i - 1][0], orig[i][1] - orig[i - 1][1]];
    const m = [moved[i][0] - moved[i - 1][0], moved[i][1] - moved[i - 1][1]];
    if (o[0] * m[0] + o[1] * m[1] <= 0) out.push(`steps back at point ${i}`);
    if (i < 2) continue;
    const p = [moved[i - 1][0] - moved[i - 2][0], moved[i - 1][1] - moved[i - 2][1]];
    if (p[0] * m[0] + p[1] * m[1] < -0.5 * Math.hypot(p[0], p[1]) * Math.hypot(m[0], m[1])) out.push(`folds back at point ${i}`);
  }
  return out;
}

describe('a road moved sideways (clear of the road it parts from)', () => {
  // As on the slip road at the Ampang to Cheras exit: 40° of bend in one step, pushed 10 m to its inside.
  it('does not step back or fold where it bends sharply toward the side it is pushed', () => {
    const pts = bent(225, 185);
    for (const side of [-1, 1]) {
      const moved = offsetLine(pts, ramp(pts, 10), side);
      expect(problems(pts, moved), `side ${side}`).toEqual([]);
    }
  });

  it('still moves it the whole way away from the bend', () => {
    const pts = bent(225, 185);
    const bend = 18;
    for (const side of [-1, 1]) {
      const moved = offsetLine(pts, ramp(pts, 10), side);
      for (const i of [14, 26, 34]) {
        if (Math.abs(i - bend) * 3.5 < 25) continue;
        const d = Math.hypot(moved[i][0] - pts[i][0], moved[i][1] - pts[i][1]);
        expect(d, `side ${side}, point ${i}`).toBeGreaterThan(9.5);
        expect(d, `side ${side}, point ${i}`).toBeLessThan(10.5);
      }
    }
  });

  it('moves a straight road exactly as asked', () => {
    const pts = bent(180, 180);
    const by = ramp(pts, 6);
    const moved = offsetLine(pts, by, 1);
    for (let i = 0; i < pts.length; i++) expect(Math.hypot(moved[i][0] - pts[i][0], moved[i][1] - pts[i][1])).toBeCloseTo(by[i], 6);
  });
});
