/**
 * In the Android app: where a short Google Maps link (maps.app.goo.gl) leads, and where a named
 * place's link is. The app's own HTTP client (Capacitor's) can read a redirect without following
 * it, and a hidden browser page can run Google Maps' scripts, which find a named place's
 * coordinates; a web page can do neither.
 */
import { registerPlugin } from '@capacitor/core';
import { resolveShortLink } from '../search/googleLinks';

export async function resolveMapsLink(url: string): Promise<string> {
  const { CapacitorHttp } = await import('@capacitor/core');
  return resolveShortLink(url, async (u) => {
    const r = await CapacitorHttp.request({ url: u, method: 'GET', disableRedirects: true, connectTimeout: 10_000, readTimeout: 10_000, responseType: 'text' });
    return { status: r.status, headers: (r.headers ?? {}) as Record<string, string>, url: r.url, body: typeof r.data === 'string' ? r.data : '' };
  });
}

/** The app's MapsPlacePlugin (android/app/src/main/java/.../MapsPlacePlugin.java). */
interface MapsPlace {
  find(o: { url: string; timeout: number }): Promise<{ url: string }>;
}
const MapsPlace = registerPlugin<MapsPlace>('MapsPlace');

/**
 * Opens a Google Maps link in a hidden browser page and answers with the address Google Maps moves
 * to once its scripts have found the place (/maps/place/<name>/@…/data=…!3d<lat>!4d<lng>…).
 */
export async function findPlace(url: string, timeout: number): Promise<string> {
  return (await MapsPlace.find({ url, timeout })).url;
}
