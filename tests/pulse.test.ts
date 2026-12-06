import { describe, expect, it } from 'vitest';
import { PULSE_PERIOD, PULSE_SPEED } from '../src/junction/pulse';
import { againLead, sayAgain } from '../src/talk/speech';

describe('impulses along the route in the junction view', () => {
  it('on the 3D arrow and ribbon: a streak every 36 m, moving faster than the car', () => {
    expect(PULSE_PERIOD).toBe(36);
    expect(PULSE_SPEED).toBeGreaterThan(40);
  });
});

describe('jokes, facts and riddles said twice', () => {
  it('the second time starts "Once more"', () => {
    expect(againLead('en')).toBe('Once more:');
    expect(sayAgain('Why did the scarecrow win an award?', 'en')).toBe('Once more: Why did the scarecrow win an award?');
    expect(sayAgain('Kerana ia hebat.', 'ms')).toBe('Sekali lagi: Kerana ia hebat.');
    expect(sayAgain('タオルです。', 'ja')).toBe('もう一度、タオルです。');
  });
});
