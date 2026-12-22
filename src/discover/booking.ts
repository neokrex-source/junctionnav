/**
 * Booking and ticket links for a place: the travel sites' own searches for it, opened in the
 * browser, so the price, the rooms or the tickets are the site's own and booked there.
 *
 * The big booking sites (Booking.com, Agoda, Expedia, Trip.com, Klook, GetYourGuide) let only
 * their contracted partners use their APIs, and those calls need a secret key kept on a server,
 * so the app links to their public search pages instead. Booking.com, Expedia, Klook,
 * GetYourGuide, Viator and Tripadvisor take the place's name in the link. Agoda and Trip.com
 * search only by their own city numbers, so for those the link asks Google for the place on that
 * site, which finds its page there.
 *
 * With affiliate IDs set when the site is built (VITE_BOOKING_AID, VITE_KLOOK_AID,
 * VITE_GYG_PARTNER_ID, VITE_VIATOR_PID), the links carry them and bookings count for the
 * program; without them they are plain links.
 */
import type { DiscoverCat } from './types';

export interface BookLink {
  /** The site, as shown on the button. */
  site: string;
  url: string;
  /** For the button's data-site and tests. */
  id: 'booking' | 'agoda' | 'expedia' | 'tripcom' | 'tripadvisor' | 'klook' | 'getyourguide' | 'viator';
}

export interface AffiliateIds {
  booking?: string;
  klook?: string;
  getyourguide?: string;
  viator?: string;
}

const env = import.meta.env;
const id = (v: string | undefined) => (v ?? '').trim() || undefined;

/** The IDs this build was made with (none by default). */
export const AFFILIATE: AffiliateIds = {
  booking: id(env.VITE_BOOKING_AID),
  klook: id(env.VITE_KLOOK_AID),
  getyourguide: id(env.VITE_GYG_PARTNER_ID),
  viator: id(env.VITE_VIATOR_PID),
};

/** What a place can be booked for: a stay, tickets and tours, or nothing. */
export type BookKind = 'stay' | 'tickets';

/** Hotels and resorts are stays; attractions and theme parks have tickets and tours. */
export function bookKindOf(cat: DiscoverCat | undefined, group?: string): BookKind | null {
  if (cat === 'hotels' || cat === 'resorts' || group === 'hotel' || group === 'resort') return 'stay';
  if (cat === 'attractions' || cat === 'themeparks' || group === 'attraction' || group === 'themepark') return 'tickets';
  return null;
}

/** The name with its town, as the sites' searches like it ("Hotel Stripes, Kuala Lumpur"). */
function query(name: string, area: string | undefined): string {
  const n = name.trim();
  const a = (area ?? '').trim();
  return a && !n.toLowerCase().includes(a.toLowerCase()) ? `${n}, ${a}` : n;
}

const enc = encodeURIComponent;
const google = (q: string, site: string) => `https://www.google.com/search?q=${enc(`${q} site:${site}`)}`;

/** Where to book a room at a hotel or resort. */
export function stayLinks(name: string, area: string | undefined, ids: AffiliateIds = AFFILIATE): BookLink[] {
  const q = query(name, area);
  const aid = ids.booking ? `&aid=${enc(ids.booking)}` : '';
  return [
    { id: 'booking', site: 'Booking.com', url: `https://www.booking.com/searchresults.html?ss=${enc(q)}${aid}` },
    { id: 'agoda', site: 'Agoda', url: google(q, 'agoda.com') },
    { id: 'expedia', site: 'Expedia', url: `https://www.expedia.com/Hotel-Search?destination=${enc(q)}` },
    { id: 'tripcom', site: 'Trip.com', url: google(q, 'trip.com/hotels') },
    { id: 'tripadvisor', site: 'Tripadvisor', url: `https://www.tripadvisor.com/Search?q=${enc(q)}` },
  ];
}

/** Where to buy tickets or join a tour at an attraction or theme park. */
export function ticketLinks(name: string, area: string | undefined, ids: AffiliateIds = AFFILIATE): BookLink[] {
  const q = query(name, area);
  const klook = ids.klook ? `&aid=${enc(ids.klook)}` : '';
  const gyg = ids.getyourguide ? `&partner_id=${enc(ids.getyourguide)}` : '';
  const viator = ids.viator ? `&pid=${enc(ids.viator)}&mcid=42383&medium=link` : '';
  return [
    { id: 'klook', site: 'Klook', url: `https://www.klook.com/search/result/?query=${enc(q)}${klook}` },
    { id: 'getyourguide', site: 'GetYourGuide', url: `https://www.getyourguide.com/s/?q=${enc(q)}${gyg}` },
    { id: 'viator', site: 'Viator', url: `https://www.viator.com/searchResults/all?text=${enc(q)}${viator}` },
    { id: 'tripcom', site: 'Trip.com', url: google(q, 'trip.com/things-to-do') },
    { id: 'tripadvisor', site: 'Tripadvisor', url: `https://www.tripadvisor.com/Search?q=${enc(q)}` },
  ];
}

/** The links for a place of this kind (none for foods and malls). */
export function bookLinks(kind: BookKind, name: string, area: string | undefined, ids: AffiliateIds = AFFILIATE): BookLink[] {
  return kind === 'stay' ? stayLinks(name, area, ids) : ticketLinks(name, area, ids);
}
