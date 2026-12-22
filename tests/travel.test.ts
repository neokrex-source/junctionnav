import { describe, expect, it, vi } from 'vitest';
import { bookKindOf, bookLinks, stayLinks, ticketLinks } from '../src/discover/booking';
import { osmPlace, osmStars, overpassQuery } from '../src/discover/osm';
import { DiscoverService, mergeInto } from '../src/discover/service';
import { fetchTripadvisor, nearbySearch, TaCache, taCategory, taLang, taPlace, type TaDetails, type TaSource } from '../src/discover/tripadvisor';
import type { DiscoverPlace } from '../src/discover/types';
import { wikiCat } from '../src/discover/wiki';

const KL: [number, number] = [101.71, 3.147];

describe('booking and ticket links', () => {
  it('hotels and resorts are stays; attractions and theme parks have tickets; foods and malls nothing', () => {
    expect(bookKindOf('hotels')).toBe('stay');
    expect(bookKindOf('resorts')).toBe('stay');
    expect(bookKindOf(undefined, 'hotel')).toBe('stay');
    expect(bookKindOf('attractions')).toBe('tickets');
    expect(bookKindOf('themeparks')).toBe('tickets');
    expect(bookKindOf(undefined, 'attraction')).toBe('tickets');
    expect(bookKindOf('food')).toBeNull();
    expect(bookKindOf('malls')).toBeNull();
    expect(bookKindOf(undefined, 'fuel')).toBeNull();
  });

  it('a stay opens each site at the hotel, by its name and town', () => {
    const l = stayLinks('Hotel Stripes', 'Kuala Lumpur', {});
    expect(l.map((x) => x.site)).toEqual(['Booking.com', 'Agoda', 'Expedia', 'Trip.com', 'Tripadvisor']);
    expect(l[0].url).toBe('https://www.booking.com/searchresults.html?ss=Hotel%20Stripes%2C%20Kuala%20Lumpur');
    // Agoda and Trip.com search by their own city numbers: Google finds the hotel's page there.
    expect(l[1].url).toBe('https://www.google.com/search?q=Hotel%20Stripes%2C%20Kuala%20Lumpur%20site%3Aagoda.com');
    expect(l[2].url).toBe('https://www.expedia.com/Hotel-Search?destination=Hotel%20Stripes%2C%20Kuala%20Lumpur');
    expect(l[4].url).toBe('https://www.tripadvisor.com/Search?q=Hotel%20Stripes%2C%20Kuala%20Lumpur');
    // The town is not repeated when the name has it.
    expect(stayLinks('Le Méridien Kuala Lumpur', 'Kuala Lumpur', {})[0].url).toBe('https://www.booking.com/searchresults.html?ss=Le%20M%C3%A9ridien%20Kuala%20Lumpur');
  });

  it('tickets open Klook, GetYourGuide, Viator, Trip.com and Tripadvisor', () => {
    const l = ticketLinks('Batu Caves', undefined, {});
    expect(l.map((x) => [x.id, x.url])).toEqual([
      ['klook', 'https://www.klook.com/search/result/?query=Batu%20Caves'],
      ['getyourguide', 'https://www.getyourguide.com/s/?q=Batu%20Caves'],
      ['viator', 'https://www.viator.com/searchResults/all?text=Batu%20Caves'],
      ['tripcom', 'https://www.google.com/search?q=Batu%20Caves%20site%3Atrip.com%2Fthings-to-do'],
      ['tripadvisor', 'https://www.tripadvisor.com/Search?q=Batu%20Caves'],
    ]);
  });

  it('affiliate IDs ride along when the site was built with them, and only then', () => {
    const ids = { booking: '1234567', klook: 'k9', getyourguide: 'GYG1', viator: 'P00012' };
    expect(bookLinks('stay', 'X', undefined, ids)[0].url).toBe('https://www.booking.com/searchresults.html?ss=X&aid=1234567');
    const t = bookLinks('tickets', 'Y', undefined, ids).map((x) => x.url);
    expect(t[0]).toBe('https://www.klook.com/search/result/?query=Y&aid=k9');
    expect(t[1]).toBe('https://www.getyourguide.com/s/?q=Y&partner_id=GYG1');
    expect(t[2]).toBe('https://www.viator.com/searchResults/all?text=Y&pid=P00012&mcid=42383&medium=link');
    expect(bookLinks('stay', 'X', undefined, {})[0].url).not.toContain('aid=');
  });
});

describe('hotels from the open sources', () => {
  it('asks OpenStreetMap for hotels, motels, guest houses, hostels and serviced apartments', () => {
    const q = overpassQuery('hotels', KL, 4000);
    expect(q).toContain('nwr["tourism"~"^(hotel|motel|guest_house|hostel|apartment)$"]["name"](around:4000,3.14700,101.71000);');
  });

  it('names the kind, reads the stars, ranks by class and does not count a brand as a chain', () => {
    expect(osmStars('4')).toBe(4);
    expect(osmStars('4S')).toBe(4);
    expect(osmStars('3.5')).toBe(3.5);
    expect(osmStars('yes')).toBeUndefined();
    const p = osmPlace({ type: 'node', id: 5, lat: 3.15, lon: 101.71, tags: { tourism: 'hotel', name: 'Hotel Stripes', stars: '5', brand: 'Autograph Collection' } }, 'hotels', 'en')!;
    expect(p.kind).toBe('Hotel');
    expect(p.stars).toBe(5);
    expect(p.chain).toBeUndefined();
    const gh = osmPlace({ type: 'node', id: 6, lat: 3.15, lon: 101.71, tags: { tourism: 'guest_house', name: 'Rumah Kita' } }, 'hotels', 'ms')!;
    expect(gh.kind).toBe('Rumah tumpangan');
    expect(p.score).toBeGreaterThan(gh.score);
    // Elsewhere a brand still comes after local places.
    expect(osmPlace({ type: 'node', id: 7, lat: 3.15, lon: 101.71, tags: { amenity: 'cafe', name: 'Chain Coffee', brand: 'Chain', website: 'https://c.example' } }, 'food', 'en')!.chain).toBe(true);
  });

  it('Wikipedia articles about hotels go to Hotels, resorts stay Resorts', () => {
    const page = (title: string, description: string) => ({ lang: 'en', title, description, lngLat: KL as [number, number] });
    expect(wikiCat(page('Majestic Hotel Kuala Lumpur', 'Heritage hotel in Kuala Lumpur, Malaysia'))).toBe('hotels');
    expect(wikiCat(page('Pangkor Laut Resort', 'Resort in Perak, Malaysia'))).toBe('resorts');
  });
});

const DETAILS: Record<string, TaDetails> = {
  '301': {
    location_id: '301',
    name: 'Hotel Stripes Kuala Lumpur, Autograph Collection',
    web_url: 'https://www.tripadvisor.com/Hotel_Review-g298570-d301-Reviews-Hotel_Stripes.html',
    latitude: '3.1612',
    longitude: '101.6987',
    rating: '4.5',
    num_reviews: '2,345',
    rating_image_url: 'https://www.tripadvisor.com/img/cdsi/img2/ratings/traveler/4.5-12345-5.svg',
    hotel_class: '5.0',
    ranking_data: { ranking_string: '#12 of 820 hotels in Kuala Lumpur' },
    address_obj: { city: 'Kuala Lumpur', address_string: '25 Jalan Kamunting, Kuala Lumpur 50300 Malaysia' },
    subcategory: [{ name: 'hotel', localized_name: 'Hotel' }],
    price_level: '$$$',
  },
  '302': { location_id: '302', name: 'Tiny Inn', latitude: '3.15', longitude: '101.71', rating: '3.5', num_reviews: '12', web_url: 'https://www.tripadvisor.com/Hotel_Review-d302' },
  '303': { location_id: '303', name: 'No Position', rating: '5.0', num_reviews: '9' },
};

function taFake(over: { status?: number; failDetails?: boolean } = {}) {
  const calls: string[] = [];
  const get = vi.fn(async (url: string) => {
    calls.push(url);
    if (over.status) return { status: over.status, data: { error: { message: 'Unauthorized', type: 'UnauthorizedException', code: 401 } } };
    const u = new URL(url);
    if (u.pathname.endsWith('/nearby_search')) return { status: 200, data: { data: Object.values(DETAILS).map((d) => ({ location_id: d.location_id, name: d.name })) } };
    const id = u.pathname.split('/')[4];
    if (over.failDetails) return { status: 429, data: { message: 'Limit Exceeded' } };
    return { status: 200, data: DETAILS[id] ?? null };
  });
  return { src: { key: 'KEY', get } as TaSource, calls, get };
}

describe('Tripadvisor (with your key)', () => {
  it('adds to hotels and resorts (its hotels) and attractions and theme parks (its attractions) only', () => {
    expect(taCategory('hotels')).toBe('hotels');
    expect(taCategory('resorts')).toBe('hotels');
    expect(taCategory('attractions')).toBe('attractions');
    expect(taCategory('themeparks')).toBe('attractions');
    expect(taCategory('food')).toBeNull();
    expect(taCategory('malls')).toBeNull();
    expect(taLang('ja')).toBe('ja');
    expect(taLang('zh-TW')).toBe('zh_TW');
    expect(taLang('ms')).toBe('en');
  });

  it('asks for the nearest places of the kind around the centre', async () => {
    const { src, calls } = taFake();
    await nearbySearch(src, KL, 'hotels', 4, 'en');
    const u = new URL(calls[0]);
    expect(u.origin + u.pathname).toBe('https://api.content.tripadvisor.com/api/v1/location/nearby_search');
    expect(Object.fromEntries(u.searchParams)).toEqual({ key: 'KEY', latLong: '3.14700,101.71000', category: 'hotels', radius: '4', radiusUnit: 'km', language: 'en' });
  });

  it('a place with its rating as Tripadvisor draws it, the reviews, its rank, stars and page', () => {
    const p = taPlace(DETAILS['301'], 'hotels')!;
    expect(p.lngLat).toEqual([101.6987, 3.1612]);
    expect(p.rating).toEqual({
      value: 4.5,
      count: 2345,
      url: DETAILS['301'].web_url,
      image: DETAILS['301'].rating_image_url,
      rank: '#12 of 820 hotels in Kuala Lumpur',
      from: 'tripadvisor',
    });
    expect(p.stars).toBe(5);
    expect(p.kind).toBe('Hotel');
    expect(p.area).toBe('Kuala Lumpur');
    expect(p.sources[0]).toEqual({ kind: 'tripadvisor', url: DETAILS['301'].web_url, label: 'Tripadvisor' });
    // Better reviewed and more reviewed ranks higher.
    expect(p.score).toBeGreaterThan(taPlace(DETAILS['302'], 'hotels')!.score);
    expect(taPlace(DETAILS['303'], 'hotels')).toBeNull();
    // Only Tripadvisor's own pages are linked.
    expect(taPlace({ ...DETAILS['302'], web_url: 'https://evil.example/x' }, 'hotels')!.rating!.url).toBe('https://www.tripadvisor.com/302');
  });

  it('one nearby search and each place’s details, kept for the day', async () => {
    const { src, get } = taFake();
    const cache = new TaCache();
    const got = await fetchTripadvisor(src, 'hotels', KL, 4000, 'en', cache);
    expect(got.map((p) => p.name)).toEqual(['Hotel Stripes Kuala Lumpur, Autograph Collection', 'Tiny Inn']);
    expect(get).toHaveBeenCalledTimes(4);
    await fetchTripadvisor(src, 'hotels', KL, 4000, 'en', cache);
    // The second time only the nearby search is asked again.
    expect(get).toHaveBeenCalledTimes(5);
  });

  it('a key that is not accepted, or no calls left, says so', async () => {
    await expect(fetchTripadvisor(taFake({ status: 401 }).src, 'hotels', KL, 4000, 'en', new TaCache())).rejects.toThrow('Tripadvisor: the key was not accepted (Unauthorized)');
    await expect(fetchTripadvisor(taFake({ failDetails: true }).src, 'hotels', KL, 4000, 'en', new TaCache())).rejects.toThrow('too many calls');
  });

  it('the same hotel from OpenStreetMap and Tripadvisor is one place, with OSM’s position and Tripadvisor’s rating', () => {
    const osm: DiscoverPlace = { id: 'osm:node/5', name: 'Hotel Stripes', lngLat: [101.6988, 3.1611], cat: 'hotels', kind: 'Hotel', social: {}, sources: [{ kind: 'osm', url: 'https://www.openstreetmap.org/node/5', label: 'OpenStreetMap' }], score: 40 };
    const ta = taPlace(DETAILS['301'], 'hotels')!;
    const [p] = mergeInto([osm], [ta]);
    expect(p.lngLat).toEqual([101.6988, 3.1611]);
    expect(p.name).toBe('Hotel Stripes');
    expect(p.rating?.value).toBe(4.5);
    expect(p.stars).toBe(5);
    expect(p.sources.map((s) => s.kind)).toEqual(['osm', 'tripadvisor']);
  });

  it('Discover asks Tripadvisor beside the open sources only with a key, and names why it failed', async () => {
    const fetchFn = vi.fn(async (url: string | URL | Request) => {
      const u = String(url);
      if (u.includes('overpass')) return new Response(JSON.stringify({ elements: [{ type: 'node', id: 5, lat: 3.1611, lon: 101.6988, tags: { tourism: 'hotel', name: 'Hotel Stripes', stars: '5' } }] }));
      if (u.includes('geosearch')) return new Response(JSON.stringify({ query: { geosearch: [] } }));
      return new Response(JSON.stringify({ query: { pages: [] } }));
    });
    const ok = taFake();
    let src: TaSource | null = null;
    const svc = new DiscoverService({ fetchFn: fetchFn as unknown as typeof fetch, overpass: () => ['https://overpass.test/api/interpreter'], tripadvisor: () => src });
    const plain = await svc.discover('hotels', KL, 4000, 'en');
    expect(plain.used).not.toContain('tripadvisor');
    expect(plain.places[0].rating).toBeUndefined();
    src = ok.src;
    // A key set since: the answer kept without Tripadvisor is not used.
    const r = await svc.discover('hotels', KL, 4000, 'en');
    expect(r.used).toContain('tripadvisor');
    const stripes = r.places.find((p) => p.name === 'Hotel Stripes')!;
    expect(stripes.rating?.count).toBe(2345);
    expect(r.places.some((p) => p.name === 'Tiny Inn')).toBe(true);
    // Foods do not spend Tripadvisor calls.
    const before = ok.get.mock.calls.length;
    await svc.discover('food', KL, 4000, 'en');
    expect(ok.get.mock.calls.length).toBe(before);
    src = taFake({ status: 401 }).src;
    const bad = await svc.discover('attractions', KL, 10_000, 'en');
    expect(bad.failed).toContain('tripadvisor');
    expect(bad.errors?.tripadvisor).toMatch(/key was not accepted/);
  });
});
