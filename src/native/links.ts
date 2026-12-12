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

/** Whether Google Maps links open in this app: Android's version, Google Maps installed, each link address's state. */
export interface MapsLinksState {
  sdk: number;
  googleMaps: boolean;
  /** The app may open the links chosen for it (Android 12 and later). */
  allowed?: boolean;
  /** The link addresses the app declares, and whether the user chose this app for them ('selected') or not ('none'). */
  hosts: Record<string, 'verified' | 'selected' | 'none'>;
  /** Which app Android opens a link of each main address in now. */
  opens?: Record<string, 'self' | 'googleMaps' | 'other' | 'chooser'>;
  /** That app, by package and name (not for a chooser). */
  apps?: Record<string, { package: string; name: string }>;
}

/** The app's MapsLinksPlugin (android/app/src/main/java/.../MapsLinksPlugin.java). */
interface MapsLinks {
  state(): Promise<MapsLinksState>;
  openSettings(o: { app: 'self' | 'googleMaps' }): Promise<void>;
}
const MapsLinks = registerPlugin<MapsLinks>('MapsLinks');

export function mapsLinksState(): Promise<MapsLinksState> {
  return MapsLinks.state();
}

/** Android's "Open by default" page for JunctionNav, or for Google Maps (where it lets go of the links). */
export function openLinkSettings(app: 'self' | 'googleMaps'): Promise<void> {
  return MapsLinks.openSettings({ app });
}
