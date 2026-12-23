import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DriveCamController, type DriveCamHost } from '../src/drivecam/controller';
import { nearestPoint, parseTrack, sampleAt, Timeline, trackLength } from '../src/drivecam/track';
import { formatBytes, formatClock, formatSpan, needBytes, REST_PAUSE_MS, type DriveCamApi, type DriveCamSpace, type DriveCamState } from '../src/drivecam/types';

const T0 = Date.UTC(2026, 11, 24, 6, 0, 0);

describe('space for three hours', () => {
  it('is the bitrate for three hours, with the container and the track on top, as the phone reckons it', () => {
    expect(needBytes('480p')).toBe(2025000000 + Math.floor(2025000000 / 33) + 4 * 1024 * 1024);
    expect(formatBytes(needBytes('480p'))).toBe('2.1 GB');
    expect(formatBytes(needBytes('720p'))).toBe('4.2 GB');
    expect(formatBytes(needBytes('1080p'))).toBe('8.3 GB');
    expect(formatSpan(3 * 3600_000)).toBe('3 h 00 min');
    expect(formatSpan(65 * 60_000)).toBe('1 h 05 min');
    expect(formatClock(3725_000)).toBe('1:02:05');
    expect(formatClock(65_000)).toBe('1:05');
  });
});

describe('the track beside the video', () => {
  const lines = [
    JSON.stringify({ t: T0, lat: 3.1, lng: 101.6, spd: 10, hdg: 90 }),
    'not json',
    JSON.stringify({ t: T0 + 2000, lat: 3.1, lng: 101.6002, spd: 12 }),
    JSON.stringify({ t: T0 + 1000, lat: 3.1, lng: 101.6001, spd: 11 }),
    JSON.stringify({ t: T0 + 3000, lat: 95, lng: 101 }),
  ].join('\n');
  const track = parseTrack(lines);

  it('reads the GPS lines in order, skipping bad ones', () => {
    expect(track.map((p) => p.t - T0)).toEqual([0, 1000, 2000]);
    expect(track[0]).toMatchObject({ lngLat: [101.6, 3.1], speed: 10, heading: 90 });
    expect(trackLength(track)).toBeCloseTo(22.2, 0);
  });

  it('places the car between two fixes in proportion, heading the way it moved', () => {
    const s = sampleAt(track, T0 + 1500)!;
    expect(s.lngLat[0]).toBeCloseTo(101.60015, 6);
    expect(s.speed).toBeCloseTo(11.5, 5);
    expect(s.heading).toBeCloseTo(90, 0);
    expect(s.stale).toBe(false);
    expect(sampleAt(track, T0 - 60_000)!.stale).toBe(true);
    expect(sampleAt([], T0)).toBeNull();
  });

  it('a fix without a speed (from the network) gets one from the distance over the time', () => {
    // 0.0001° of longitude at 3° N is about 11.1 m, a second apart.
    const net = parseTrack([0, 1, 2].map((i) => JSON.stringify({ t: T0 + i * 1000, lat: 3, lng: 101.6 + i * 0.0001 })).join('\n'));
    expect(sampleAt(net, T0 + 500)!.speed).toBeCloseTo(11.1, 0);
    // Fixes far apart (a tunnel): no guess.
    const gap = parseTrack([JSON.stringify({ t: T0, lat: 3, lng: 101.6 }), JSON.stringify({ t: T0 + 60_000, lat: 3, lng: 101.61 })].join('\n'));
    expect(sampleAt(gap, T0 + 30_000)!.speed).toBeNull();
  });

  it('a moment of the video is a moment on the phone’s clock, segment after segment, and back', () => {
    const tl = new Timeline([
      { url: '/a', start: T0, durationMs: 300_000, bytes: 1 },
      { url: '/b', start: T0 + 300_400, durationMs: 120_000, bytes: 1 },
    ]);
    expect(tl.total).toBe(420_000);
    expect(tl.locate(310_000)).toEqual({ index: 1, seconds: 10 });
    expect(tl.clockAt(310_000)).toBe(T0 + 310_400);
    expect(tl.position(1, 10)).toBe(310_000);
    expect(tl.positionOf(T0 + 310_400)).toBe(310_000);
    // In the gap between segments: the nearest moment recorded.
    expect(tl.positionOf(T0 + 300_200)).toBe(300_000);
    expect(nearestPoint(track, [101.60011, 3.1])!.point.t).toBe(T0 + 1000);
  });
});

function fakeApi(over: { fits?: boolean; camera?: boolean } = {}) {
  let listener: ((s: DriveCamState) => void) | null = null;
  const state: DriveCamState = { recording: false };
  const space = (q: string): DriveCamSpace => ({ quality: q as '720p', free: over.fits === false ? 1e9 : 64e9, need: 4.2e9, reserve: 4.2e9, slack: 0.2e9, stored: 0, storedMs: 0, fits: over.fits !== false });
  const api: DriveCamApi & { calls: string[] } = {
    calls: [],
    space: async ({ quality }) => space(quality),
    start: vi.fn(async ({ quality }) => {
      api.calls.push(`start ${quality}`);
      if (over.camera === false) throw Object.assign(new Error('The drive camera needs the camera permission.'), { code: 'NO_CAMERA' });
      if (over.fits === false) throw Object.assign(new Error('Not enough space for 3 hours of recording.'), { code: 'NO_SPACE', data: space(quality) });
      state.recording = true;
      listener?.({ ...state, startedAt: Date.now() });
      return { ...space(quality), reserved: true };
    }),
    stop: vi.fn(async () => {
      api.calls.push('stop');
      state.recording = false;
      listener?.({ recording: false });
    }),
    status: async () => ({ ...state }),
    list: async () => ({ drives: [], storedMs: 0, stored: 0 }),
    remove: async () => {},
    saveToPhone: async () => ({ saved: 0 }),
    onState: (cb) => (listener = cb),
  };
  return api;
}

function host(mode: 'off' | 'ask' | 'auto', answer: boolean | null = true) {
  const h = {
    notes: [] as string[],
    asked: [] as string[],
    mode: () => mode,
    quality: () => '720p' as const,
    ask: vi.fn(async (q: { title: string }) => {
      h.asked.push(q.title);
      return answer;
    }),
    note: (t: string) => h.notes.push(t),
    paint: () => {},
  };
  return h as typeof h & DriveCamHost;
}

describe('when the drive camera records', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('off: never', async () => {
    const api = fakeApi();
    const c = new DriveCamController(api, host('off'));
    await c.driveStarted(false);
    expect(api.calls).toEqual([]);
  });

  it('automatically: from the start of a drive, paused for a break of 2 minutes, on again when driving on, off at the end', async () => {
    const api = fakeApi();
    const hs = host('auto');
    const c = new DriveCamController(api, hs);
    await c.driveStarted(false);
    expect(api.calls).toEqual(['start 720p']);
    expect(c.recording).toBe(true);
    expect(hs.asked).toEqual([]);
    // A short stop (a petrol station for a minute) does not pause it.
    c.restStarted();
    await vi.advanceTimersByTimeAsync(60_000);
    c.restEnded();
    expect(api.calls).toEqual(['start 720p']);
    // A real break does, and driving on starts it again.
    c.restStarted();
    await vi.advanceTimersByTimeAsync(REST_PAUSE_MS + 10);
    expect(api.calls).toEqual(['start 720p', 'stop']);
    c.restEnded();
    await vi.advanceTimersByTimeAsync(10);
    expect(api.calls).toEqual(['start 720p', 'stop', 'start 720p']);
    c.driveEnded();
    expect(api.calls.at(-1)).toBe('stop');
  });

  it('ask: a question as the drive starts, and during a break for driving on; no means no', async () => {
    const api = fakeApi();
    const hs = host('ask', true);
    const c = new DriveCamController(api, hs);
    await c.driveStarted(false);
    expect(hs.asked).toEqual(['Record this drive?']);
    expect(api.calls).toEqual(['start 720p']);
    c.restStarted();
    await vi.advanceTimersByTimeAsync(REST_PAUSE_MS + 10);
    expect(hs.asked).toEqual(['Record this drive?', 'Record when you drive on?']);
    c.restEnded();
    await vi.advanceTimersByTimeAsync(10);
    expect(api.calls).toEqual(['start 720p', 'stop', 'start 720p']);

    const api2 = fakeApi();
    const c2 = new DriveCamController(api2, host('ask', false));
    await c2.driveStarted(false);
    expect(api2.calls).toEqual([]);
    // Unanswered in time: no recording either.
    const api3 = fakeApi();
    const c3 = new DriveCamController(api3, host('ask', null));
    await c3.driveStarted(false);
    expect(api3.calls).toEqual([]);
  });

  it('stopped by hand: not started again by itself on that drive', async () => {
    const api = fakeApi();
    const c = new DriveCamController(api, host('auto'));
    await c.driveStarted(false);
    await c.toggle();
    expect(c.recording).toBe(false);
    c.restStarted();
    await vi.advanceTimersByTimeAsync(REST_PAUSE_MS + 10);
    c.restEnded();
    expect(api.calls).toEqual(['start 720p', 'stop']);
    // The button starts it again.
    await c.toggle();
    expect(api.calls.at(-1)).toBe('start 720p');
  });

  it('not enough space for three hours: it does not start, and the note says how much is needed and free', async () => {
    const api = fakeApi({ fits: false });
    const hs = host('auto');
    const c = new DriveCamController(api, hs);
    await c.driveStarted(false);
    expect(c.recording).toBe(false);
    expect(hs.notes.at(-1)).toMatch(/^Not enough space to record: 3 hours at HD \(720p\) need 4\.4 GB free, and 1\.0 GB is\./);
    const nc = fakeApi({ camera: false });
    const h2 = host('auto');
    await new DriveCamController(nc, h2).driveStarted(false);
    expect(h2.notes.at(-1)).toMatch(/camera permission/);
  });

  it('a simulated drive does not record (no road to film), except with the browser checks’ stand-in', async () => {
    const api = fakeApi();
    await new DriveCamController(api, host('auto')).driveStarted(true);
    expect(api.calls).toEqual([]);
    const fake = Object.assign(fakeApi(), { fake: true });
    await new DriveCamController(fake, host('auto')).driveStarted(true);
    expect(fake.calls).toEqual(['start 720p']);
  });
});
