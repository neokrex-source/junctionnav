/**
 * Tripadvisor's ratings for Discover's hotels and attractions, with your own key for its Content
 * API (Settings → Places → Travel sites, or the site's VITE_TRIPADVISOR_KEY).
 *
 * Tripadvisor is the one big travel site with a self-serve API: sign up at
 * https://www.tripadvisor.com/developers, and the first 5,000 calls a month are free (it asks for
 * a card for anything past that). A Discover search asks for the up to 10 hotels or attractions
 * nearest the map centre (1 call) and each one's details (10 calls, kept for the day while the
 * app is open), so about 450 searches a month stay free.
 *
 * The ratings are shown as Tripadvisor draws them (its bubbles image), with the number of reviews
 * and a link to the place's page there, as its display rules ask; nothing is kept on the device.
 */
import type { LngLat } from '../geo/geo';
import { haversine } from '../geo/geo';
import type { LangCode } from '../routing/instructions';
import { addSource, websiteUrl } from './links';
import type { DiscoverCat, DiscoverPlace, SourceLink } from './types';

export const TA_API = 'https://api.content.tripadvisor.com/api/v1';

/** One GET that answers JSON (the app's own fetch, or the phone's native one in the Android app). */
export type HttpGet = (url: string, signal?: AbortSignal) => Promise<{ status: number; data: unknown }>;

export interface TaSource {
  key: string;
  get: HttpGet;
}

/** Tripadvisor's kind of place for a Discover button (null where it has none to add). */
export function taCategory(cat: DiscoverCat): 'hotels' | 'attractions' | null {
  if (cat === 'hotels' || cat === 'resorts') return 'hotels';
  if (cat === 'attractions' || cat === 'themeparks') return 'attractions';
  return null;
}

/** Tripadvisor's language for the app's (English where it has none). */
const LANG: Partial<Record<LangCode, string>> = { ja: 'ja', ko: 'ko', zh: 'zh', 'zh-TW': 'zh_TW', th: 'th', vi: 'vi', de: 'de' };
export const taLang = (lang: LangCode): string => LANG[lang] ?? 'en';

interface TaAddress {
  street1?: string;
  street2?: string;
  city?: string;
  address_string?: string;
}

export interface TaNearby {
  location_id: string;
  name: string;
  distance?: string;
  address_obj?: TaAddress;
}

export interface TaDetails {
  location_id: string;
  name: string;
  description?: string;
  web_url?: string;
  address_obj?: TaAddress;
  latitude?: string;
  longitude?: string;
  phone?: string;
  website?: string;
  ranking_data?: { ranking_string?: string };
  rating?: string;
  rating_image_url?: string;
  num_reviews?: string;
  hotel_class?: string;
  price_level?: string;
  category?: { name?: string; localized_name?: string };
  subcategory?: { name?: string; localized_name?: string }[];
}

/** Why Tripadvisor said no, in a few words (a wrong key, a key not allowed here, the month's calls used up). */
export class TaError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'TaError';
  }
}

function errorFrom(status: number, data: unknown): TaError {
  const msg = (data as { error?: { message?: string } } | null)?.error?.message ?? (data as { message?: string } | null)?.message;
  const why = status === 401 || status === 403 ? 'the key was not accepted' : status === 429 ? 'too many calls for now' : `answered ${status}`;
  return new TaError(status, `Tripadvisor: ${why}${msg ? ` (${msg})` : ''}`);
}

async function getJson<T>(src: TaSource, url: string, signal?: AbortSignal): Promise<T> {
  const r = await src.get(url, signal);
  if (r.status < 200 || r.status >= 300) throw errorFrom(r.status, r.data);
  const data = typeof r.data === 'string' ? (JSON.parse(r.data) as unknown) : r.data;
  return data as T;
}

/** The up to 10 places of a kind nearest a point. */
export async function nearbySearch(src: TaSource, center: LngLat, category: 'hotels' | 'attractions', radiusKm: number, lang: LangCode, signal?: AbortSignal): Promise<TaNearby[]> {
  const q = new URLSearchParams({
    key: src.key,
    latLong: `${center[1].toFixed(5)},${center[0].toFixed(5)}`,
    category,
    radius: String(Math.max(1, Math.round(radiusKm))),
    radiusUnit: 'km',
    language: taLang(lang),
  });
  const json = await getJson<{ data?: TaNearby[] }>(src, `${TA_API}/location/nearby_search?${q}`, signal);
  return (json.data ?? []).filter((d) => d && d.location_id && d.name);
}

/** One place's details: its position, rating, number of reviews and page. */
export async function locationDetails(src: TaSource, id: string, lang: LangCode, signal?: AbortSignal): Promise<TaDetails> {
  const q = new URLSearchParams({ key: src.key, language: taLang(lang), currency: 'MYR' });
  return getJson<TaDetails>(src, `${TA_API}/location/${encodeURIComponent(id)}/details?${q}`, signal);
}

const num = (v: string | undefined): number | undefined => {
  const n = Number.parseFloat((v ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : undefined;
};

/** A place's details as a place to discover (null without a position). */
export function taPlace(d: TaDetails, cat: DiscoverCat): DiscoverPlace | null {
  const lat = num(d.latitude);
  const lon = num(d.longitude);
  if (lat == null || lon == null || !d.name || (lat === 0 && lon === 0)) return null;
  const url = d.web_url && /^https:\/\/([a-z0-9-]+\.)*tripadvisor\.[a-z.]+\//i.test(d.web_url) ? d.web_url : `https://www.tripadvisor.com/${encodeURIComponent(d.location_id)}`;
  const value = num(d.rating);
  const count = Math.round(num(d.num_reviews) ?? 0);
  const stars = num(d.hotel_class);
  const sources: SourceLink[] = [{ kind: 'tripadvisor', url, label: 'Tripadvisor' }];
  const site = websiteUrl(d.website);
  if (site) addSource(sources, { kind: 'website', url: site, label: site.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '').slice(0, 40) });
  const image = d.rating_image_url && /^https:\/\//.test(d.rating_image_url) ? d.rating_image_url : undefined;
  const kind = d.subcategory?.[0]?.localized_name ?? d.category?.localized_name ?? '';
  // Well reviewed and much reviewed first: 6 points per bubble above 3, and up to 30 for the reviews.
  const score = 30 + (value ? (value - 3) * 6 : 0) + Math.min(30, Math.log10(count + 1) * 9);
  return {
    id: `ta:${d.location_id}`,
    name: d.name,
    lngLat: [lon, lat],
    cat,
    kind,
    ...(d.description ? { about: d.description.length > 600 ? `${d.description.slice(0, 597).trim()}…` : d.description, aboutFrom: 'tripadvisor' as const } : {}),
    address: d.address_obj?.address_string,
    phone: d.phone,
    website: site ?? undefined,
    price: d.price_level || undefined,
    area: d.address_obj?.city,
    ...(stars && stars >= 1 && stars <= 7 ? { stars } : {}),
    ...(value != null && value > 0 ? { rating: { value, count, url, ...(image ? { image } : {}), ...(d.ranking_data?.ranking_string ? { rank: d.ranking_data.ranking_string } : {}), from: 'tripadvisor' as const } } : {}),
    social: {},
    sources,
    score,
  };
}

/** Details already asked for this session, for a day (Tripadvisor's content is not kept on the device). */
export class TaCache {
  private details = new Map<string, { at: number; d: Promise<TaDetails> }>();
  constructor(private keepFor = 24 * 3600_000) {}

  get(src: TaSource, id: string, lang: LangCode, signal?: AbortSignal): Promise<TaDetails> {
    const k = `${id}|${taLang(lang)}`;
    const hit = this.details.get(k);
    if (hit && Date.now() - hit.at < this.keepFor) return hit.d;
    const d = locationDetails(src, id, lang, signal);
    this.details.set(k, { at: Date.now(), d });
    d.catch(() => this.details.delete(k));
    return d;
  }
}

/**
 * The hotels or attractions Tripadvisor lists nearest the centre, with their ratings: one nearby
 * search, then each one's details. A place whose details cannot be had is left out.
 */
export async function fetchTripadvisor(
  src: TaSource,
  cat: DiscoverCat,
  center: LngLat,
  radius: number,
  lang: LangCode,
  cache: TaCache,
  signal?: AbortSignal,
): Promise<DiscoverPlace[]> {
  const category = taCategory(cat);
  if (!category) return [];
  const near = await nearbySearch(src, center, category, radius / 1000, lang, signal);
  const details = await Promise.allSettled(near.slice(0, 10).map((n) => cache.get(src, n.location_id, lang, signal)));
  const out: DiscoverPlace[] = [];
  let firstError: unknown = null;
  for (const r of details) {
    if (r.status === 'rejected') {
      firstError ??= r.reason;
      continue;
    }
    const p = taPlace(r.value, cat);
    if (p && haversine(center, p.lngLat) <= radius * 1.1) out.push(p);
  }
  // Every details call failed (a key that searches but may not read details, or no calls left).
  if (!out.length && near.length && firstError) throw firstError;
  return out;
}
