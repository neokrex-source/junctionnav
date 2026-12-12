/**
 * In the Android app: where a short Google Maps link (maps.app.goo.gl) leads, and the Google Maps
 * page a link opens. The app's own HTTP client (Capacitor's) can read a redirect without following
 * it, and another site's page; a web page can do neither.
 */
import { resolveShortLink } from '../search/googleLinks';

/** Asked as a desktop browser, Google sends the usual Maps page (its preview map, its title). */
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export async function resolveMapsLink(url: string): Promise<string> {
  const { CapacitorHttp } = await import('@capacitor/core');
  return resolveShortLink(url, async (u) => {
    const r = await CapacitorHttp.request({ url: u, method: 'GET', disableRedirects: true, connectTimeout: 10_000, readTimeout: 10_000, responseType: 'text' });
    return { status: r.status, headers: (r.headers ?? {}) as Record<string, string>, url: r.url, body: typeof r.data === 'string' ? r.data : '' };
  });
}

/**
 * The Google Maps page a link opens (redirects followed): a named place's share link has no
 * coordinates of its own, and its page does (see placeInPage in src/search/googleLinks.ts).
 */
export async function mapsPage(url: string): Promise<{ url: string; body: string }> {
  const { CapacitorHttp } = await import('@capacitor/core');
  const r = await CapacitorHttp.request({
    url,
    method: 'GET',
    headers: { 'User-Agent': BROWSER_UA, 'Accept-Language': 'en' },
    connectTimeout: 10_000,
    readTimeout: 15_000,
    responseType: 'text',
  });
  if (r.status >= 400) throw new Error(`The Google Maps page could not be opened (${r.status}).`);
  return { url: r.url || url, body: typeof r.data === 'string' ? r.data : '' };
}
