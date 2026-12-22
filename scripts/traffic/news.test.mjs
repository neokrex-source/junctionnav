// node --experimental-strip-types --test scripts/traffic/news.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classify, collect, parseFeed, trafficItem } from './news.mjs';

const now = Date.parse('2026-11-06T08:00:00Z');
const ago = (h) => new Date(now - h * 3600_000).toUTCString();

test('reads RSS with CDATA and entities, and Google News titles', () => {
  const xml = `<rss><channel><title>x</title>
    <item><title><![CDATA[Crash on DUKE causes 5km crawl]]></title><link>https://a.example/1</link><pubDate>${ago(1)}</pubDate><description>&lt;p&gt;Lorry &amp; car&lt;/p&gt;</description></item>
    <item><title>Kesesakan di Lebuhraya Persekutuan - Berita Harian</title><link>https://news.google.com/rss/articles/abc</link><pubDate>${ago(2)}</pubDate><source url="https://www.bharian.com.my">Berita Harian</source></item>
  </channel></rss>`;
  const items = parseFeed(xml, 'Feed');
  assert.equal(items.length, 2);
  assert.equal(items[0].summary, 'Lorry & car');
  assert.equal(items[0].source, 'Feed');
  assert.equal(items[1].title, 'Kesesakan di Lebuhraya Persekutuan');
  assert.equal(items[1].source, 'Berita Harian');
});

test('keeps traffic on roads, drops the rest', () => {
  const it = (title, h = 1, summary = '') => ({ title, link: 'https://a.example/x', published: ago(h), summary, source: 'S' });
  assert.deepEqual(trafficItem(it('Crash on DUKE causes 5km crawl'), now)?.roads, ['DUKE']);
  assert.equal(trafficItem(it('Kemalangan babitkan tiga kenderaan di KM 290 Lebuhraya Utara-Selatan'), now)?.kind, 'accident');
  assert.equal(trafficItem(it('Jalan Ampang ditutup esok untuk perarakan'), now)?.kind, 'closure');
  assert.equal(trafficItem(it('Flash floods hit Jalan Klang Lama'), now)?.kind, 'flood');
  assert.equal(trafficItem(it('Human trafficking syndicate busted on the highway'), now), null);
  assert.equal(trafficItem(it('JPJ issues 3,000 traffic summonses'), now), null);
  assert.equal(trafficItem(it('Crash on DUKE causes 5km crawl', 13), now), null);
  assert.equal(trafficItem(it('Market closed for the holiday'), now), null);
  assert.equal(classify('Massive jam at Plaza Tol Sungai Besi'), 'jam');
  // General road safety stories, court cases and roads in general are not news of the roads now.
  assert.equal(trafficItem(it('Road upgrades help curb repeat accidents at 80% of blackspots'), now), null);
  assert.equal(trafficItem(it('Kemalangan jalan raya temukan sahabat lama'), now), null);
  assert.equal(trafficItem(it('Lorry driver charged over fatal crash on Jalan Kuching'), now), null);
  assert.equal(trafficItem(it('Crash causes long queue', 1, 'The crash happened on the road near the shops.'), now), null);
  assert.equal(trafficItem(it('Crash causes long queue', 1, 'The crash happened on Jalan Genting Klang near Setapak.'), now)?.kind, 'accident');
  assert.deepEqual(trafficItem(it('Major Causeway jam after power outage at Woodlands Checkpoint'), now)?.roads, ['CAUSEWAY']);
});

test('removes duplicates and sorts newest first', () => {
  const a = { title: 'Crash on DUKE causes 5km crawl', link: 'https://a.example/1', published: ago(3), source: 'A' };
  const b = { title: 'Crash on DUKE causes 5km crawl!', link: 'https://b.example/1', published: ago(2), source: 'B' };
  const c = { title: 'Jam on NKVE after lorry breaks down', link: 'https://c.example/1', published: ago(1), source: 'C' };
  const out = collect([[a, c], [b]], now);
  assert.deepEqual(out.map((i) => i.source), ['C', 'A']);
});

/* ------------------------------------------------------------------ LLM Info Trafik (X) */
import { llmItem, llmPosts, postText } from './llm.mjs';

const post = (id, h, text) => ({ id: String(id), created_at: new Date(now - h * 3600_000).toISOString(), text });
const KARAK = '6.24pm KL- KARAK@E8: Trafik perlahan dari,\n• Bukit Tinggi ke Gombak arah Barat\n• Petronas Bentong ke Lentang arah Barat\n•Kg. Sg. Dua ke BHPetrol Bentong arah Barat https://t.co/qR9ozaR4RN';

test('an LLM post becomes one headline: lines run together, links gone, its roads and kind', () => {
  assert.equal(postText(KARAK), '6.24pm KL- KARAK@E8: Trafik perlahan dari, Bukit Tinggi ke Gombak arah Barat · Petronas Bentong ke Lentang arah Barat · Kg. Sg. Dua ke BHPetrol Bentong arah Barat');
  const it = llmItem(post('1870000000000000001', 1, KARAK), 'llminfotrafik', classify, now);
  assert.equal(it.link, 'https://x.com/llminfotrafik/status/1870000000000000001');
  assert.equal(it.source, 'LLM Info Trafik');
  assert.equal(it.official, true);
  assert.equal(it.kind, 'jam');
  assert.deepEqual(it.roads, ['KARAK', 'LPT']);
  assert.equal(llmItem(post(2, 1, '9.10am PLUS@E1: Kemalangan di KM 290.5 arah Selatan, lorong kiri ditutup.'), 'llminfotrafik', classify, now).kind, 'accident');
  assert.deepEqual(llmItem(post(3, 1, '8.00am LUS@E2 dan LPT1: Trafik lancar di kedua-dua arah.'), 'llminfotrafik', classify, now).roads, ['PLUS', 'LPT']);
  assert.equal(llmItem(post(3, 1, '8.00am LUS@E2: Trafik lancar di kedua-dua arah.'), 'u', classify, now).kind, 'other');
  // Greetings and campaigns are not news of the roads; nor posts over 12 hours old.
  assert.equal(llmItem(post(4, 1, 'Selamat Hari Natal kepada semua pengguna lebuh raya'), 'u', classify, now), null);
  assert.equal(llmItem(post(5, 13, KARAK), 'u', classify, now), null);
  const long = llmItem({ ...post(6, 1, 'short…'), note_tweet: { text: `KLK@E8: Trafik perlahan ${'x '.repeat(200)}` } }, 'u', classify, now);
  assert.ok(long.title.length <= 280 && long.title.endsWith('…') && long.roads.includes('KARAK'));
});

function xFake(pages) {
  const calls = [];
  const fetchFn = async (url, init) => {
    calls.push({ url: String(url), auth: init.headers.Authorization });
    const u = new URL(url);
    if (u.pathname.startsWith('/2/users/by/username/')) return new Response(JSON.stringify({ data: { id: '777', username: 'llminfotrafik' } }));
    const next = pages.shift();
    if (next instanceof Response) return next;
    return new Response(JSON.stringify(next ?? { meta: { result_count: 0 } }));
  };
  return { calls, fetchFn };
}

test('reads LLM on X once an hour, only what is newer, and keeps what was read', async () => {
  const x = xFake([{ data: [post('1002', 0.5, KARAK), post('1001', 2, '7.00am PLUS@E1: Kenderaan rosak di KM 120 arah Utara.')], meta: { newest_id: '1002', result_count: 2 } }]);
  const first = await llmPosts({ token: 'T', classify, now, fetchFn: x.fetchFn });
  assert.equal(x.calls[0].url, 'https://api.x.com/2/users/by/username/llminfotrafik');
  assert.equal(x.calls[0].auth, 'Bearer T');
  const q = new URL(x.calls[1].url).searchParams;
  assert.equal(new URL(x.calls[1].url).pathname, '/2/users/777/tweets');
  assert.equal(q.get('start_time'), '2026-11-05T20:00:00Z');
  assert.equal(q.get('exclude'), 'replies,retweets');
  assert.equal(q.get('since_id'), null);
  assert.deepEqual(first.items.map((i) => i.id), ['1002', '1001']);
  assert.deepEqual({ ...first.state }, { username: 'llminfotrafik', userId: '777', sinceId: '1002', at: new Date(now).toISOString() });
  assert.equal(first.source.ok, true);

  // 20 minutes later: not asked again; the posts stay.
  const y = xFake([]);
  const soon = await llmPosts({ token: 'T', prev: first.state, prevItems: first.items, classify, now: now + 20 * 60_000, fetchFn: y.fetchFn });
  assert.equal(y.calls.length, 0);
  assert.deepEqual(soon.items.map((i) => i.id), ['1002', '1001']);

  // An hour later: only newer posts (since_id), no account lookup again.
  const z = xFake([{ data: [post('1003', 0, '9.30am KESAS@E5: Trafik perlahan dari Kota Kemuning ke Seafield arah Timur.')], meta: { newest_id: '1003', result_count: 1 } }]);
  const later = await llmPosts({ token: 'T', prev: first.state, prevItems: [...first.items, { title: 'news', source: 'Bernama', published: new Date(now).toISOString() }], classify, now: now + 60 * 60_000, fetchFn: z.fetchFn });
  assert.equal(z.calls.length, 1);
  assert.equal(new URL(z.calls[0].url).searchParams.get('since_id'), '1002');
  assert.deepEqual(later.items.map((i) => i.id), ['1003', '1002', '1001']);
  assert.equal(later.state.sinceId, '1003');
});

test('without a token nothing is asked; when X refuses, the posts read stay and it is asked again next run', async () => {
  const none = xFake([]);
  const r = await llmPosts({ token: '', classify, now, fetchFn: none.fetchFn });
  assert.equal(none.calls.length, 0);
  assert.equal(r.source.ok, false);
  assert.match(r.source.error, /X_BEARER_TOKEN/);

  const kept = llmItem(post('1001', 2, KARAK), 'llminfotrafik', classify, now);
  const prev = { username: 'llminfotrafik', userId: '777', sinceId: '1001', at: new Date(now - 2 * 3600_000).toISOString() };
  const bad = xFake([new Response(JSON.stringify({ title: 'Payment Required', detail: 'Your enrolled account does not have any credits' }), { status: 402 })]);
  const r2 = await llmPosts({ token: 'T', prev, prevItems: [kept], classify, now, fetchFn: bad.fetchFn });
  assert.equal(r2.source.ok, false);
  assert.match(r2.source.error, /no X API credits left/);
  assert.deepEqual(r2.items.map((i) => i.id), ['1001']);
  assert.equal(r2.state.at, prev.at);
  // Another account: its posts and reading start afresh.
  const other = xFake([{ meta: { result_count: 0 } }]);
  const r3 = await llmPosts({ token: 'T', username: '@llmtrafik', prev, prevItems: [kept], classify, now, fetchFn: other.fetchFn });
  assert.equal(other.calls[0].url, 'https://api.x.com/2/users/by/username/llmtrafik');
  assert.deepEqual(r3.items, []);
});
