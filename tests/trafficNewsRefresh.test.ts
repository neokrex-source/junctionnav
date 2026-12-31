import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchNews, NEWS_TIMEOUT } from '../src/traffic/news';
import { TrafficService } from '../src/traffic/service';

/**
 * The traffic news refresh, as the Android check saw it fail now and then: the feed answers, yet
 * the app has no news (items 0, no "updated"). A refresh asked for while another is still on its
 * way returned at once with nothing, and a download that never answered kept every later refresh
 * out for the rest of the session.
 */
const feed = { updated: '2026-12-26T02:04:49Z', items: [{ title: 'Jam on DUKE', link: 'https://n.example/1', source: 'N', published: new Date().toISOString(), roads: ['DUKE'], kind: 'jam' }] };
const ok = () => new Response(JSON.stringify(feed), { status: 200, headers: { 'content-type': 'application/json' } });
const service = () => new TrafficService({ key: () => '', newsUrl: () => 'https://raw.example/news.json', newsOn: () => true, incidentsOn: () => false, online: () => true });

/** A fetch that answers only when told to (or never), and honours an abort. */
function held() {
  const pending: { resolve: (r: Response) => void }[] = [];
  const fn = vi.fn((_url: string, init?: RequestInit) => {
    return new Promise<Response>((resolve, reject) => {
      pending.push({ resolve });
      init?.signal?.addEventListener('abort', () => reject(init.signal!.reason ?? new DOMException('Aborted', 'AbortError')));
    });
  });
  return { fn, answer: () => pending.shift()!.resolve(ok()) };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('traffic news refresh', () => {
  it('a refresh asked for while one is on its way waits for it, and has the news', async () => {
    const f = held();
    vi.stubGlobal('fetch', f.fn);
    const svc = service();
    const first = svc.refreshNews(true); // as the app does when it starts
    const second = svc.refreshNews(true); // as the check (or the Settings switch) does a moment later
    let done = false;
    void second.then(() => (done = true));
    await Promise.resolve();
    expect(done).toBe(false);
    f.answer();
    await second;
    expect(svc.newsUpdated).toBe(feed.updated);
    expect(svc.news).toHaveLength(1);
    await first;
    // One download for both.
    expect(f.fn).toHaveBeenCalledTimes(1);
  });

  it('a download that never answers gives up, so the next refresh gets the news', async () => {
    vi.useFakeTimers();
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init?: RequestInit) => {
        calls++;
        if (calls > 1) return Promise.resolve(ok());
        return new Promise<Response>((_res, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason ?? new DOMException('Aborted', 'AbortError'))));
      }),
    );
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const svc = service();
    const stuck = svc.refreshNews(true);
    await vi.advanceTimersByTimeAsync(NEWS_TIMEOUT + 100);
    await stuck;
    expect(svc.newsUpdated).toBe('');
    expect(warn).toHaveBeenCalled();
    await svc.refreshNews(true);
    expect(svc.newsUpdated).toBe(feed.updated);
    warn.mockRestore();
  });

  it('fetchNews gives up after NEWS_TIMEOUT', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_res, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason ?? new DOMException('Aborted', 'AbortError'))))),
    );
    const p = fetchNews('https://raw.example/news.json');
    const caught = p.catch((e: Error) => e);
    await vi.advanceTimersByTimeAsync(NEWS_TIMEOUT + 100);
    const e = await caught;
    expect(e).toBeInstanceOf(Error);
    expect(NEWS_TIMEOUT).toBeGreaterThanOrEqual(10_000);
    expect(NEWS_TIMEOUT).toBeLessThanOrEqual(30_000);
  });
});
