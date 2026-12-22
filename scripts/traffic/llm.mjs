// LLM Info Trafik: the Malaysian Highway Authority's (Lembaga Lebuhraya Malaysia) own traffic
// updates for the tolled highways. LLM posts them on its WhatsApp channel and on X; WhatsApp gives
// no way to read a channel from outside the app, so these come from its X account through X's API
// (pay per post read, about USD 0.005 a post), once an hour, by the traffic news collector:
//
//   X_BEARER_TOKEN   the X app's bearer token (a GitHub secret); without it nothing is asked
//   LLM_X_USERNAME   the account (default llminfotrafik)
//
// Only posts newer than the last one read are asked for (since_id), so each post is paid for
// once. The posts of the last 12 hours stay among news.json's items (marked `official`), and
// where the reading got to is kept beside them (`llm`), which the next run starts from.
import { roadsInText } from '../../src/traffic/roads.ts';

export const X_API = 'https://api.x.com/2';
export const LLM_SOURCE = 'LLM Info Trafik';
/** How often X is asked (the collector runs every 20 minutes; the posts in between are kept). */
export const LLM_EVERY_MS = 55 * 60_000;
const KEEP_H = 12;
const MAX_POSTS = 30;
/** Posts asked for at most per hour (a busy holiday hour can have many). */
const PER_CALL = 40;

/** A post's text for a headline: no links, bullets and lines run together, at most 280 characters. */
export function postText(text) {
  const t = String(text ?? '')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .split(/\r?\n/)
    .map((l) => l.replace(/^[\s•●▪◾◼️➡️▶️\-–*]+/u, '').trim())
    .filter(Boolean)
    .join(' · ')
    // "Trafik perlahan dari, · Bukit Tinggi…": a line ending in a comma or colon runs on.
    .replace(/([,:;])\s*·\s*/g, '$1 ')
    .replace(/\s+/g, ' ')
    .trim();
  return t.length > 280 ? `${t.slice(0, 279).trim()}…` : t;
}

const TRAFFIC = /trafik|traffic|perlahan|sesak|kesesakan|lancar|kemalangan|accident|crash|rosak|breakdown|ditutup|penutupan|closed|closure|lencongan|banjir|flood|tanah runtuh|landslide|kerja|penyelenggaraan|roadworks|lorong|lane|smart lane|tidal flow|insiden|incident|kebakaran|fire|pokok tumbang|halangan|obstruction|KM\s?\d+/i;
const NOT_NOW = /^(selamat (hari|menyambut|tahun)|salam|happy |season'?s greetings|#?(throwback|tbt)\b)/i;
const CLEAR = /\b(lancar|smooth(?:ly)?|kembali (?:lancar|normal)|normal semula|dibuka semula|reopened|cleared)\b/i;
const BAD = /\b(perlahan|sesak|kesesakan|slow|congest|jam|kemalangan|accident|rosak|breakdown|ditutup|closed|banjir|flood)\b/i;

/**
 * A post as a news item, or null when it is not about the roads now (a greeting, a campaign).
 * `classify` is the collector's own (accident, closure, flood, roadworks, jam); a post that only
 * says traffic is smooth is "other", not a jam.
 */
export function llmItem(post, username, classify, now = Date.now()) {
  const raw = post?.note_tweet?.text || post?.text || '';
  const text = postText(raw);
  const t = Date.parse(post?.created_at);
  if (!text || !/^\d+$/.test(String(post?.id ?? '')) || !Number.isFinite(t)) return null;
  if (now - t > KEEP_H * 3600_000 || t - now > 3600_000) return null;
  if (NOT_NOW.test(text) || !TRAFFIC.test(raw)) return null;
  const kind = CLEAR.test(raw) && !BAD.test(raw) ? 'other' : classify(raw);
  return {
    title: text,
    link: `https://x.com/${username}/status/${post.id}`,
    source: LLM_SOURCE,
    published: new Date(t).toISOString(),
    roads: roadsInText(raw),
    kind,
    official: true,
    id: String(post.id),
  };
}

async function xGet(url, token, fetchFn) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20_000);
  try {
    const res = await fetchFn(url, { signal: ctrl.signal, headers: { Authorization: `Bearer ${token}`, 'User-Agent': 'JunctionNav traffic news' } });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      const why = body?.detail || body?.title || body?.errors?.[0]?.message || '';
      const what = res.status === 401 ? 'the token was not accepted' : res.status === 402 ? 'no X API credits left' : res.status === 429 ? 'too many requests' : `HTTP ${res.status}`;
      throw new Error(`X: ${what}${why ? ` (${why})` : ''}`);
    }
    return body ?? {};
  } finally {
    clearTimeout(timer);
  }
}

/**
 * LLM's posts for news.json: the ones kept from before, plus what X has that is newer, at most
 * once every LLM_EVERY_MS. Returns the items, the state to keep, and how the reading went.
 *
 *   prev       news.json's `llm` from the last run ({ username, userId, sinceId, at })
 *   prevItems  news.json's items from the last run (LLM's are the `official` ones)
 */
export async function llmPosts({ token, username = 'llminfotrafik', prev = {}, prevItems = [], classify, now = Date.now(), fetchFn = fetch }) {
  const user = String(username || 'llminfotrafik').replace(/^@/, '');
  const sameUser = prev?.username === user;
  const kept = (sameUser && Array.isArray(prevItems) ? prevItems : []).filter((it) => it?.official && it.source === LLM_SOURCE && /^\d+$/.test(String(it.id ?? '')) && now - Date.parse(it.published) <= KEEP_H * 3600_000);
  const state = { username: user, userId: sameUser ? prev.userId : undefined, sinceId: sameUser ? prev.sinceId : undefined, at: sameUser ? prev.at : undefined };
  const source = { name: `${LLM_SOURCE} (X @${user})`, url: `https://x.com/${user}`, ok: true, items: 0, traffic: 0 };
  if (!token) return { items: kept, state, source: { ...source, ok: false, error: 'no X_BEARER_TOKEN secret' } };
  if (state.at && now - Date.parse(state.at) < LLM_EVERY_MS) return { items: kept, state, source: { ...source, skipped: 'read less than an hour ago', traffic: kept.length } };
  try {
    if (!state.userId) {
      const u = await xGet(`${X_API}/users/by/username/${encodeURIComponent(user)}`, token, fetchFn);
      if (!u?.data?.id) throw new Error(`X: no account @${user}`);
      state.userId = u.data.id;
    }
    const q = new URLSearchParams({ max_results: String(PER_CALL), exclude: 'replies,retweets', 'tweet.fields': 'created_at,note_tweet' });
    // The first time, only the last 12 hours; after that only what is newer than the last post read.
    if (state.sinceId) q.set('since_id', state.sinceId);
    else q.set('start_time', new Date(now - KEEP_H * 3600_000).toISOString().replace(/\.\d{3}Z$/, 'Z'));
    const r = await xGet(`${X_API}/users/${state.userId}/tweets?${q}`, token, fetchFn);
    const posts = Array.isArray(r?.data) ? r.data : [];
    const fresh = posts.map((p) => llmItem(p, user, classify, now)).filter(Boolean);
    const ids = new Set(fresh.map((it) => it.id));
    const items = [...fresh, ...kept.filter((it) => !ids.has(it.id))]
      .sort((a, b) => Date.parse(b.published) - Date.parse(a.published))
      .slice(0, MAX_POSTS);
    const newest = r?.meta?.newest_id ?? posts.map((p) => p.id).sort((a, b) => (BigInt(a) < BigInt(b) ? 1 : -1))[0];
    return {
      items,
      state: { ...state, sinceId: newest ?? state.sinceId, at: new Date(now).toISOString() },
      source: { ...source, items: posts.length, traffic: fresh.length },
    };
  } catch (err) {
    // X not answering: the posts already read stay, and it is asked again next run.
    return { items: kept, state, source: { ...source, ok: false, error: String(err?.message ?? err) } };
  }
}
