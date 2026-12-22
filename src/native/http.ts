/**
 * A JSON GET for services that do not answer web pages from other sites (no CORS), such as
 * Tripadvisor's Content API: in the Android app it goes through the phone's own HTTP client
 * (Capacitor's), which a web page's limits do not apply to; on the web it is a plain fetch, and
 * a service that refuses the page shows as not reachable.
 */
import { NATIVE } from '../platform';

export type JsonAnswer = { status: number; data: unknown };

export async function getJson(url: string, headers: Record<string, string> = {}, signal?: AbortSignal): Promise<JsonAnswer> {
  if (NATIVE) {
    const { CapacitorHttp } = await import('@capacitor/core');
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const r = await CapacitorHttp.request({ url, method: 'GET', headers: { Accept: 'application/json', ...headers }, connectTimeout: 12_000, readTimeout: 15_000, responseType: 'json' });
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    return { status: r.status, data: r.data as unknown };
  }
  const res = await fetch(url, { headers: { Accept: 'application/json' }, signal });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}
