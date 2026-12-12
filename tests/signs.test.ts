import { describe, expect, it } from 'vitest';
import { signHasText } from '../src/junction/signs';

describe('signs over the junction view', () => {
  const sign = (refs: string[], places: string[], exitRef?: string) => ({ refs, places, exitRef });

  it('puts up a sign with a route number, a destination or an exit number', () => {
    expect(signHasText(sign(['E1'], []))).toBe(true);
    expect(signHasText(sign([], ['Ipoh', 'Rawang']))).toBe(true);
    expect(signHasText(sign([], [], '25'))).toBe(true);
    expect(signHasText(sign(['FT2'], ['Kuala Lumpur'], '7'))).toBe(true);
  });

  it('leaves out a blank board: nothing for that way in the map data', () => {
    expect(signHasText(sign([], []))).toBe(false);
    expect(signHasText(sign([' '], ['', '  '], ' '))).toBe(false);
  });
});
