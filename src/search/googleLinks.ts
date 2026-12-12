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
 * centre of the map that was on screen. A link with only a name and address has no coordinates,
 * and neither has the page Google sends for it (seen on Google's real pages: an empty map of the
 * asker's country, whatever form the link takes). Google Maps' own scripts look the place up and
 * move the page to the place's full link, which has them: the Android app opens the link in a
 * hidden browser page to read that (`coordinatesFromLink`).
 */
import type { LngLat } from '../geo/geo';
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

/** A page's text with its escapes undone (\/, \u0026, \u003d, &amp;), so links in it read as links. */
const unescapePage = (body: string) =>
  body
    .replace(/\\\//g, '/')
    .replace(/\\u0026/gi, '&')
    .replace(/\\u003d/gi, '=')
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
 * Maps or WhatsApp share it), a Google Maps link tapped anywhere (once Android opens those in the
 * app), a geo: link (another app's "show on a map"), or a google.navigation: link (another app's
 * "navigate there").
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
  // A Google Maps link tapped in another app, once Android opens them here (Settings, Open by default).
  if (/^https?:\/\//i.test(s)) return isShortMapsLink(s) || isMapsLink(s) ? s : null;
  const nav = /^google\.navigation:(?:\/\/)?\??(.*)$/i.exec(s);
  if (nav) {
    const q = new URLSearchParams(nav[1]);
    return (q.get('q') ?? q.get('ll') ?? '').trim() || null;
  }
  return null;
}

/** What the Android app can do that a web page cannot: follow a short link, and open one as a browser would. */
export interface LinkFetch {
  /** Follows a short link (maps.app.goo.gl) to the long one. */
  resolve?: ((url: string) => Promise<string>) | null;
  /**
   * Opens a Google Maps link in a hidden browser page and answers with the address Google Maps
   * moves to once its scripts have found the place (with the place's !3d<lat>!4d<lng>), within
   * `timeout` ms; rejects when it shows no one place by then.
   */
  find?: ((url: string, timeout: number) => Promise<string>) | null;
}

/**
 * How long Google Maps gets to find a place by its id (a share link), and by a name alone, which
 * may give a list rather than one place (ms). On the emulator's software drawing it took 18.5 s.
 */
export const FIND_BY_ID = 30_000;
export const FIND_BY_NAME = 12_000;

export interface LinkPoint {
  /** The long Google Maps link the text came to (a short link followed). */
  url: string;
  /** What the link says, with the position Google Maps found for it. */
  link: MapsLink | null;
  /** Where to go: the place itself when `exact`, else the middle of the map it was shown on. */
  lngLat?: LngLat;
  exact: boolean;
}

/**
 * The coordinates a Google Maps link points at, to navigate there (null when the text has none):
 *
 *  1. the link itself: the place's pin (!3d…!4d…), coordinates in q= or query=, a dropped pin, the
 *     last stop of directions;
 *  2. a short link (maps.app.goo.gl, as Google Maps and WhatsApp share it) is followed first
 *     (`resolve`, the Android app; without it this throws, name ShortLinkWeb);
 *  3. a link with only a name and address (a named place's share link: q=Name,+Address&ftid=…) is
 *     opened as a browser would (`find`, the Android app): Google Maps' scripts find the place and
 *     move to its full link, with its pin: exact;
 *  4. otherwise the middle of the map the link shows, not exact (search the name there), or just
 *     the name and address to search for.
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
  if (link && !link.point && (link.place || link.query || link.name) && net.find) {
    const moved = await net.find(url, link.place ? FIND_BY_ID : FIND_BY_NAME).catch(() => null);
    const there = moved ? parseMapsLink(moved) : null;
    if (there?.point) {
      // The link's own name and address over the found one's name alone.
      link = { ...link, point: there.point };
      if (!link.name && !link.query && there.name) link.name = there.name;
      if (!link.place && there.place) link.place = there.place;
    }
  }
  return { url, link, lngLat: link?.point ?? link?.view, exact: !!link?.point };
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
