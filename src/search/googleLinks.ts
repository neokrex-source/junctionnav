/**
 * Google Maps links pasted into search or shared into the app: a shared place, a dropped pin, a
 * search, directions.
 *
 *   https://www.google.com/maps/place/Suria+KLCC/@3.1579,101.7119,17z/data=…!3d3.1578!4d101.7123…
 *   https://www.google.com/maps/@3.139,101.6869,15z
 *   https://maps.google.com/?q=3.139,101.6869      https://www.google.com.my/maps?q=Suria+KLCC
 *   https://www.google.com/maps/search/?api=1&query=3.139,101.6869
 *   https://www.google.com/maps/dir/?api=1&destination=Suria+KLCC
 *   https://www.google.com/maps/dir/KL+Sentral/Suria+KLCC/@…/data=…!1d101.71!2d3.15
 *   https://maps.app.goo.gl/AbCd1234?g_st=iw   (a share link: a redirect to one of the above, or to
 *   https://maps.google.com/?q=Suria+KLCC,+Kuala+Lumpur&ftid=0x31cc…:0x…, a named place's name and
 *   address with no coordinates at all)
 *
 * The place's own position (`!3d<lat>!4d<lng>` in the data part) is exact; `@lat,lng` is only the
 * centre of the map that was on screen. A link with only a name and address gets its coordinates
 * from the Google Maps page it opens (`coordinatesFromLink`, in the Android app): a place's own page
 * carries the place's position in its data.
 */
import { haversine, type LngLat } from '../geo/geo';
import { parseCoordinates } from './coords';

export interface MapsLink {
  /** The place's own position. */
  point?: LngLat;
  /** The centre of the map view in the link, when it has no exact point. */
  view?: LngLat;
  /** The place's name (/place/<name>/). */
  name?: string;
  /** What the link searches for (q=, query=, /search/<text>, the destination of /dir/). */
  query?: string;
  /** Google's own id for the place (ftid=0x…:0x…, cid=, !1s0x…:0x… in the data part): one place, not a search. */
  place?: string;
}

const MAPS_HOST = /^(?:www\.|maps\.)?google\.(?:com|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})$/i;

/** Short share links, which only say where they lead by redirecting. */
export function isShortMapsLink(url: string): boolean {
  return /^https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|g\.co\/kgs|share\.google\/|maps\.google\.[a-z.]+\/\?cid=)/i.test(url.trim());
}

/** The first link in a pasted text ("Suria KLCC https://maps.app.goo.gl/…", as Google Maps shares it). */
export function findLink(text: string): string | null {
  const m = text.match(/https?:\/\/[^\s<>"']+/i);
  if (m) return m[0].replace(/[.,)]+$/, '');
  const bare = text.match(/(?:^|\s)((?:www\.)?(?:google\.[a-z.]+\/maps|maps\.google\.[a-z.]+|maps\.app\.goo\.gl|goo\.gl\/maps|share\.google)\S*)/i);
  return bare ? `https://${bare[1]}` : null;
}

const decode = (s: string) => {
  try {
    return decodeURIComponent(s.replace(/\+/g, ' '));
  } catch {
    return s.replace(/\+/g, ' ');
  }
};

/** A Google Maps address, whether or not it says where. */
export function isMapsLink(url: string): boolean {
  try {
    const u = new URL(url.trim());
    return MAPS_HOST.test(u.hostname) && (u.pathname.startsWith('/maps') || u.hostname.toLowerCase().startsWith('maps.'));
  } catch {
    return false;
  }
}

/** A character from an HTML entity's number (nothing for one past Unicode). */
const char = (n: number) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '');

/** A page's text with its escapes undone (\/, \u0026, \u003d, &amp;), so links in it read as links. */
const unescapePage = (body: string) =>
  body
    .replace(/\\\//g, '/')
    .replace(/\\u0026/gi, '&')
    .replace(/\\u003d/gi, '=')
    .replace(/&amp;/g, '&');

/** An attribute's text as it reads (its quotes and other characters written as entities). */
const htmlText = (s: string) =>
  s
    .replace(/&#(\d{1,7});/g, (_, n: string) => char(Number(n)))
    .replace(/&#x([0-9a-f]{1,6});/gi, (_, n: string) => char(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

/** A Google Maps link written in a page (the page a short link sometimes answers with). */
export function linkInPage(body: string): string | null {
  const text = unescapePage(body);
  for (const m of text.matchAll(/https?:\/\/(?:www\.|maps\.)?google\.[a-z.]+\/[^"'<>\s\\]*/gi)) if (parseMapsLink(m[0])) return m[0];
  return null;
}

/** What a Google Maps link points at, or null when it is not one. */
export function parseMapsLink(url: string): MapsLink | null {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  if (!MAPS_HOST.test(host) || (!u.pathname.startsWith('/maps') && !host.startsWith('maps.'))) return null;
  const out: MapsLink = {};
  const path = decode(u.pathname);
  // The place's own position: the last !3d…!4d… pair in the data part.
  const exact = [...path.matchAll(/!3d(-?\d{1,2}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/g)].pop();
  if (exact) out.point = [Number(exact[2]), Number(exact[1])];
  // Directions: each stop as !1d<lng>!2d<lat>, the destination last.
  const stops = [...path.matchAll(/!1d(-?\d{1,3}(?:\.\d+)?)!2d(-?\d{1,2}(?:\.\d+)?)/g)].pop();
  // The map view: /@lat,lng,zoom.
  const view = path.match(/@(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)(?:,|\/|$)/);
  if (view) out.view = [Number(view[2]), Number(view[1])];

  const segs = u.pathname.split('/').filter(Boolean).map(decode);
  const after = (kind: string) => {
    const i = segs.indexOf(kind);
    const v = i >= 0 ? segs[i + 1] : undefined;
    return v && !v.startsWith('@') && !v.startsWith('data=') ? v.trim() : undefined;
  };
  const textOrPoint = (v: string | undefined, as: 'name' | 'query') => {
    if (!v) return;
    const c = parseCoordinates(v);
    if (c) out.point ??= c;
    else out[as] ??= v;
  };
  textOrPoint(after('place'), 'name');
  textOrPoint(after('search'), 'query');
  const dir = segs.indexOf('dir');
  if (dir >= 0) {
    const legs = segs.slice(dir + 1).filter((v) => v.trim() && !v.startsWith('@') && !v.startsWith('data='));
    if (stops) out.point ??= [Number(stops[1]), Number(stops[2])];
    textOrPoint(legs[legs.length - 1], 'query');
  }
  for (const k of ['q', 'query', 'destination', 'daddr', 'll', 'sll', 'center']) {
    const v = u.searchParams.get(k);
    if (!v) continue;
    const c = parseCoordinates(v.replace(/^loc:/i, ''));
    if (c) out.point ??= c;
    else if (k !== 'll' && k !== 'sll' && k !== 'center') out.query ??= v.trim();
  }
  // Google's id for the place: a named place's share link has it next to the name and address.
  const id = u.searchParams.get('ftid') ?? u.searchParams.get('cid') ?? path.match(/!1s(0x[0-9a-f]+:0x[0-9a-f]+)/i)?.[1];
  if (id && /^(?:0x[0-9a-f]+:0x[0-9a-f]+|\d{5,20})$/i.test(id.trim())) out.place = id.trim();
  return out.point || out.view || out.name || out.query || out.place ? out : null;
}

/** The Android app's own address for text shared into it (Android's Share): …://share?text=… */
export const SHARE_LINK = 'io.github.neokrexsource.junctionnav://share';

/**
 * What to look for when the Android app is opened with a link, or null when it is not a place
 * (the sign-in link): text shared into it (a Google Maps link, coordinates, an address, as Google
 * Maps or WhatsApp share it), a geo: link (another app's "show on a map"), or a google.navigation:
 * link (another app's "navigate there").
 */
export function sharedText(url: string): string | null {
  const s = url.trim();
  if (s.toLowerCase().startsWith(`${SHARE_LINK}?`)) return new URLSearchParams(s.slice(SHARE_LINK.length + 1)).get('text')?.trim() || null;
  if (/^geo:/i.test(s)) {
    if (parseCoordinates(s)) return s;
    // geo:0,0?q=Suria+KLCC: a place by name or address.
    const q = /[?&]q=([^&]*)/i.exec(s)?.[1];
    return (q ? decode(q).replace(/\s*\([^)]*\)\s*$/, '').trim() : '') || null;
  }
  const nav = /^google\.navigation:(?:\/\/)?\??(.*)$/i.exec(s);
  if (nav) {
    const q = new URLSearchParams(nav[1]);
    return (q.get('q') ?? q.get('ll') ?? '').trim() || null;
  }
  return null;
}

/** A sensible point on the earth (not the 0,0 a page uses for "nowhere"). */
function onEarth(lat: number, lng: number): LngLat | undefined {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return undefined;
  if (Math.abs(lat) < 1e-6 && Math.abs(lng) < 1e-6) return undefined;
  return [lng, lat];
}

/** What a Google Maps page says about the place it opens on. */
export interface PagePlace {
  /** A pin on the page's preview map (markers=<lat>,<lng>): the place itself. */
  pin?: LngLat;
  /** The first place's position in the page's data ([null,null,<lat>,<lng>]): on a place's own page, the place. */
  data?: LngLat;
  /**
   * The middle of the map the page opens on, and how high above it the map is seen from (m). A
   * place's page shows the place from a few km, a little off to one side (the panel covers part
   * of the map); a search's page names no place and shows the asker's region from ~100 km.
   */
  view?: LngLat;
  altitude?: number;
  /** The page's title, when it names the place: its name, and its address after the " · ". */
  name?: string;
  address?: string;
}

/** Seen from no higher than this (m), the page's map is on a place (a search's is on a whole region). */
export const PLACE_VIEW = 30_000;

/**
 * What a Google Maps page says about where its place is. As Google sends a place's page (seen on
 * real pages: Chinatown Kuala Lumpur's data says [null,null,3.1428443,101.6968667], its exact pin,
 * while its map opens 480 m away at window.APP_INITIALIZATION_STATE=[[[7967.6,101.6928756,3.1445387]
 * with a preview image centred there and no marker, and its title is just "Google Maps"). Null
 * when it says nothing.
 */
export function placeInPage(body: string): PagePlace | null {
  const text = unescapePage(body);
  const out: PagePlace = {};
  const num = '(-?\\d{1,3}(?:\\.\\d+)?)';
  const pair = new RegExp(`${num}\\s*(?:%2C|,)\\s*${num}`, 'gi');
  // A marker on the preview image, when it is the only one (a search's preview can have several).
  const img = text.match(/\/maps\/api\/staticmap\?[^"'\s<>]*/i)?.[0];
  const mk = img?.match(/[?&]markers=([^&]*)/i)?.[1];
  if (mk) {
    const pts = [...decode(mk).matchAll(pair)].map((m) => onEarth(Number(m[1]), Number(m[2]))).filter((x): x is LngLat => !!x);
    if (pts.length === 1) out.pin = pts[0];
  }
  const d = text.match(/\[null,null,(-?\d{1,2}\.\d{3,}),(-?\d{1,3}\.\d{3,})\]/);
  const at = d ? onEarth(Number(d[1]), Number(d[2])) : undefined;
  if (at) out.data = at;
  const st = text.match(/APP_INITIALIZATION_STATE\s*=\s*\[\[\[\s*(-?[\d.]+(?:e[+-]?\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,2}(?:\.\d+)?)\s*\]/i);
  const view = st ? onEarth(Number(st[3]), Number(st[2])) : undefined;
  if (view) {
    out.view = view;
    if (Number.isFinite(Number(st![1]))) out.altitude = Number(st![1]);
  }
  const title =
    text.match(/<meta[^>]*?\s(?:itemprop="name"|property="og:title")[^>]*?\scontent="([^"]+)"/i)?.[1] ??
    text.match(/<meta[^>]*?\scontent="([^"]+)"[^>]*?\s(?:itemprop="name"|property="og:title")/i)?.[1];
  if (title && !/^\s*google maps\s*$/i.test(title)) {
    const [name, ...rest] = htmlText(title).split(/\s+·\s+/);
    if (name.trim()) out.name = name.trim();
    if (rest.length) out.address = rest.join(' · ').trim();
  }
  return out.pin || out.data || out.view || out.name ? out : null;
}

/**
 * A place's own Google Maps page, from Google's id for it (ftid=0x…:0x…) and its name. Google sends
 * that page with the place in it; the page a share link leads to (?q=Name,+Address&ftid=…) comes
 * as an empty map of the asker's country, its place loaded afterwards by the page's scripts (seen
 * on Google's real pages). Null without an id of that form.
 */
export function placePageUrl(link: MapsLink): string | null {
  if (!link.place || !/^0x[0-9a-f]+:0x[0-9a-f]+$/i.test(link.place)) return null;
  const name = (link.name ?? link.query ?? '').trim();
  const path = name ? `${encodeURIComponent(name).replace(/%20/g, '+')}/` : '';
  return `https://www.google.com/maps/place/${path}data=!4m2!3m1!1s${link.place.toLowerCase()}`;
}

/** What the Android app can do that a web page cannot: follow a short link, and open a Google Maps page. */
export interface LinkFetch {
  /** Follows a short link (maps.app.goo.gl) to the long one. */
  resolve?: ((url: string) => Promise<string>) | null;
  /** Opens a Google Maps page: where it ended up, and the page. */
  page?: ((url: string) => Promise<{ url: string; body: string }>) | null;
}

export interface LinkPoint {
  /** The long Google Maps link the text came to (a short link followed). */
  url: string;
  /** What the link says, with what its page added (its name, address and position). */
  link: MapsLink | null;
  /** Where to go: the place itself when `exact`, else the middle of the map it was shown on. */
  lngLat?: LngLat;
  exact: boolean;
  /** The place's address, from its page. */
  address?: string;
}

/**
 * The coordinates a Google Maps link points at, to navigate there (null when the text has none):
 *
 *  1. the link itself: the place's pin (!3d…!4d…), coordinates in q= or query=, a dropped pin, the
 *     last stop of directions;
 *  2. a short link (maps.app.goo.gl, as Google Maps and WhatsApp share it) is followed first
 *     (`resolve`, the Android app; without it this throws, name ShortLinkWeb);
 *  3. a link with only a name and address (a named place's share link: q=Name,+Address&ftid=…)
 *     opens the place's own Google Maps page (`page`, placePageUrl), then the link's: on a place's
 *     own page, the place's position in its data: exact;
 *  4. otherwise the middle of the map the link shows, or its page's when that is on a place, not
 *     exact (search the name there); or nothing but the name and address to search for.
 */
export async function coordinatesFromLink(text: string, net: LinkFetch = {}): Promise<LinkPoint | null> {
  const found = findLink(text);
  if (!found) return null;
  let url = found;
  if (isShortMapsLink(url)) {
    if (!net.resolve) {
      const e = new Error('A short Google Maps link can only be followed in the Android app.');
      e.name = 'ShortLinkWeb';
      throw e;
    }
    url = await net.resolve(url);
  }
  let link = parseMapsLink(url);
  let address: string | undefined;
  if (link && !link.point && net.page) {
    // The place's own page first (it comes with the place in it), then the link's own.
    const own = placePageUrl(link);
    for (const at of own && own !== url ? [own, url] : [url]) {
      const page = await net.page(at).catch(() => null);
      if (!page) continue;
      const there = parseMapsLink(page.url);
      const p = placeInPage(page.body);
      // A place's own page (Google's id for it in the link, a /place/ link): the first place in its
      // data is the place. A search's page has none, and its map is wherever the asker is.
      const onePlace = !!(link.place || there?.place || /\/maps\/place\//i.test(at) || /\/maps\/place\//i.test(page.url));
      const placeView = p?.view && (p.altitude ?? Infinity) <= PLACE_VIEW ? p.view : undefined;
      const data = p?.data && (onePlace || (placeView && haversine(p.data, placeView) < 3000)) ? p.data : undefined;
      const next: MapsLink = {
        ...link,
        point: there?.point ?? p?.pin ?? data,
        view: link.view ?? there?.view ?? (onePlace ? placeView : undefined),
        // A link with only Google's id for the place: the page's title names it, when it does.
        name: link.name ?? there?.name ?? (link.query ? undefined : p?.name),
        place: link.place ?? there?.place,
      };
      for (const k of ['point', 'view', 'name', 'place'] as const) if (next[k] == null) delete next[k];
      link = next;
      address ??= p?.address;
      if (link.point) break;
    }
  }
  return { url, link, lngLat: link?.point ?? link?.view, exact: !!link?.point, ...(address ? { address } : {}) };
}

/**
 * Where a short link leads, by asking for it without following the redirects (only the Android
 * app can: a web page is not allowed to read another site's redirect). Up to six hops; a consent
 * page in between gives its destination.
 */
export async function resolveShortLink(
  url: string,
  get: (u: string) => Promise<{ status: number; headers: Record<string, string>; url?: string; body?: string }>,
): Promise<string> {
  let cur = url;
  for (let i = 0; i < 6; i++) {
    const r = await get(cur);
    const loc = Object.entries(r.headers ?? {}).find(([k]) => k.toLowerCase() === 'location')?.[1];
    if (r.status >= 300 && r.status < 400 && loc) {
      cur = new URL(loc, cur).href;
      const cont = new URL(cur).searchParams.get('continue');
      if (/consent\./.test(new URL(cur).hostname) && cont) cur = cont;
      if (parseMapsLink(cur)) return cur;
      continue;
    }
    if (r.status >= 400) {
      const e = new Error(r.status === 404 || r.status === 410 ? 'The link was not found. It may have expired.' : `The link could not be opened (${r.status}).`);
      if (r.status === 404 || r.status === 410) e.name = 'LinkGone';
      throw e;
    }
    if (r.url && parseMapsLink(r.url)) return r.url;
    // Some answers are a page that sends the browser on with a script; the link is in it.
    const inPage = r.body ? linkInPage(r.body) : null;
    return inPage ?? r.url ?? cur;
  }
  return cur;
}
