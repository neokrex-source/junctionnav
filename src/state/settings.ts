import { isLang } from '../i18n/langs';
import type { SignThemeId } from '../junction/signs';
import type { LangCode, Units } from '../routing/instructions';
import type { Avoid } from '../routing/types';
import type { JvSize } from '../ui/junctionPanel';
import type { PlacesUpdate } from '../places/schedule';
import { isDaylight } from './daylight';
import { DEFAULT_THEME, THEMES, type ThemeId } from '../theme/palette';
import type { SpeedAlertMode } from '../nav/speedWatch';
import type { TalkMode, TalkTopic } from '../talk/types';
import type { AddressAs, VoiceStyle } from '../voice/persona';

export interface Settings {
  mapStyle: string;
  customStyleUrl: string;
  maptilerKey: string;
  signTheme: 'auto' | SignThemeId;
  lang: LangCode;
  units: Units;
  voice: boolean;
  /** A man's or a woman's voice for the spoken prompts. */
  voiceGender: 'female' | 'male';
  /** One voice picked by name ('' = the best for the language and gender above). */
  voiceId: string;
  /** How the voice speaks: a polite personal assistant ('butler') or short neutral prompts. */
  voiceStyle: VoiceStyle;
  /** How the butler addresses the driver. */
  addressAs: AddressAs;
  /**
   * The phone's own voices, Google's natural voices (Cloud Text-to-Speech, with a Google Cloud key)
   * or Google's newest (Gemini, with a Gemini API key); the phone's speak offline.
   */
  voiceEngine: 'phone' | 'google' | 'gemini';
  /** The Google voice by name ('' for the most natural one for the language and gender). */
  cloudVoice: string;
  /** The Gemini voice by name ('' for the first of the gender: Sulafat, or Charon). */
  geminiVoice: string;
  /** The Gemini API key (Google AI Studio), kept on this device only. */
  geminiKey: string;
  /** Before a drive of more than 30 minutes: a reminder to check the toll card, the fuel and the car. */
  pretripCheck: boolean;
  /** The R&R guide: the next R&R on the route 2 km before it, and a way to stop there. */
  restGuide: boolean;
  appearance: 'auto' | 'day' | 'night';
  /** The app's look (Lime on graphite, Emerald, Blue, Fuchsia, JunctionNav or Casual), each by day and night. */
  theme: ThemeId;
  routerUrl: string;
  overpassUrls: string;
  photonUrl: string;
  avoid: Avoid;
  simSpeed: number;
  /** Draw buildings, land use and place names around junctions (extra download per junction). */
  jvSurround: boolean;
  /** Lay the map (streets, land use, water) on the ground of the 3D junction view. */
  jvMapGround: boolean;
  /** The height strip on the junction view: the climb or drop at flyovers, underpasses and hills. */
  jvElevation: boolean;
  /** Hills and valleys (ground heights) in the 3D junction view. */
  jvHills: boolean;
  /** Lane advice before exits, entrances, junctions and turns; 'gps' also checks the current lane. */
  laneAlerts: 'gps' | 'advice' | 'off';
  /** The drive camera (Android app): off, ask before each drive, or record every drive. */
  driveCam: 'off' | 'ask' | 'auto';
  /** Its video quality, which sets the space three hours take. */
  driveCamQuality: '480p' | '720p' | '1080p';
  /** Tunnel sign card and voice warning before tunnels. */
  tunnelAlerts: boolean;
  /** The toll plaza chip over the arrival time and the plazas on the map. */
  tollAlerts: boolean;
  /**
   * Spoken toll reminders: 'full' about 2 km before an expressway plaza and again 600 m before it
   * (500 m and just before in town), 'short' 1 km and just before, or none.
   */
  tollVoice: 'full' | 'short' | 'off';
  /** The speed limit beside the speed, and warnings near and over it: tone and voice, tone only, the sign only, or off. */
  speedAlerts: SpeedAlertMode;
  /** Warn this many km/h before the limit. */
  speedMargin: number;
  /** Warnings before speed cameras and average speed checks. */
  speedCams: boolean;
  /** The speed limit guide (sign and warnings) on highways (expressways), and on all other roads. */
  speedHighway: boolean;
  speedTown: boolean;
  /** Remind me to rest after this many minutes of driving without a break (0: no reminders). */
  focusLimit: number;
  /** The driving that counts toward it, and where its reminders come: highways only, or all roads. */
  focusRoads: 'highway' | 'all';
  /** Jokes, facts and riddles to keep the driver awake: off, when tired, or every 20 minutes on long drives. */
  talkMode: TalkMode;
  talkTopics: TalkTopic[];
  /** Watch the driving (lane and speed wander) for signs of tiredness. */
  drowsyDetect: boolean;
  /** On highways, a short melody every this many minutes of driving to keep the driver fresh (0: off). */
  refreshMelody: number;
  /**
   * With offline maps downloaded: use them only without internet ('auto'), all the time
   * ('always'), or for everything but TomTom and Google, never asking the public routing,
   * Overpass, Photon, map or terrain servers ('local').
   */
  offlineUse: 'auto' | 'always' | 'local';
  /** When TomTom cannot plan a route, plan it with the offline maps where they cover the trip (before OSRM). */
  offlineRoutes: boolean;
  /** Download the offline map for where you are by itself (on Wi-Fi, or asking first on mobile data). */
  offlineAuto: boolean;
  /** Version of the app's look the settings were saved with (moves old default map styles on). */
  look: number;
  /** How much map the navigation camera shows: 'auto', or what the scale bar stands for (100 to 1000 m). */
  mapScale: 'auto' | number;
  /** Junction view size next to the map: 1:3, 2:3, or full screen while it is up. */
  jvSize: JvSize;
  /** Zoom the map in to 20 m at dividers, ramps, exits, entrances and junctions, with the other roads in colour. */
  closeUp: boolean;
  /** Android app only: run the copy built into the app, or the latest website build downloaded into it. */
  appMode: 'built-in' | 'web';
  /** The user's own TomTom key for live traffic ('' = the one built into the site, if any). */
  tomtomKey: string;
  /** A Google Cloud key for Google Maps places in search ('' = the one built into the site, if any). */
  googleKey: string;
  /** Your Tripadvisor Content API key: ratings for Discover's hotels and attractions. */
  tripadvisorKey: string;
  /**
   * Routing, alternatives, place search and the category buttons: TomTom first (with the usual
   * services taking over whenever TomTom cannot answer), or the OpenStreetMap services only.
   */
  services: 'tomtom' | 'open';
  /** Live traffic on the map and the route (needs a TomTom key). */
  trafficMap: boolean;
  /** Spoken warnings for accidents, closures and slow traffic ahead on the route. */
  trafficAlerts: boolean;
  /** Traffic headlines from Malaysian news (no key needed). */
  trafficNews: boolean;
  /** A faster route on offer is taken by itself after this many seconds, unless you stay (0: only offered). */
  fasterSwitch: number;
  /** How often the places around you are brought up to date (src/places). */
  placesUpdate: PlacesUpdate;
  /** How far around you places are kept (km). */
  placesRadius: number;
  /** Automatic places updates only on Wi-Fi. */
  placesWifiOnly: boolean;
  /** The places around you as icons on the map. */
  placesOnMap: boolean;
}

const env = import.meta.env;

/** True in the self-contained build that runs inside a hosted preview page (no network, no GPS). */
export const ARTIFACT = env.VITE_ARTIFACT === '1';

/** Deployment defaults; override with VITE_* variables at build time (see README). */
export const DEFAULTS: Settings = {
  mapStyle: env.VITE_MAP_STYLE || 'tech',
  customStyleUrl: env.VITE_CUSTOM_STYLE_URL || '',
  maptilerKey: env.VITE_MAPTILER_KEY || '',
  signTheme: 'auto',
  lang: 'en',
  units: 'metric',
  voice: true,
  voiceGender: 'female',
  voiceId: '',
  voiceStyle: 'butler',
  addressAs: 'sir',
  voiceEngine: 'phone',
  cloudVoice: '',
  geminiVoice: '',
  geminiKey: '',
  pretripCheck: true,
  restGuide: true,
  appearance: 'auto',
  theme: DEFAULT_THEME,
  routerUrl: env.VITE_ROUTER_URL || 'https://routing.openstreetmap.de/routed-car/route/v1/driving',
  overpassUrls:
    env.VITE_OVERPASS_URLS || 'https://overpass-api.de/api/interpreter\nhttps://overpass.kumi.systems/api/interpreter',
  photonUrl: env.VITE_PHOTON_URL || 'https://photon.komoot.io',
  avoid: { tolls: false, motorways: false, ferries: false },
  simSpeed: 1,
  jvSurround: true,
  jvElevation: true,
  jvHills: true,
  jvMapGround: true,
  laneAlerts: 'gps',
  driveCam: 'off',
  driveCamQuality: '720p',
  tunnelAlerts: true,
  tollAlerts: true,
  tollVoice: 'full',
  speedAlerts: 'voice',
  speedMargin: 5,
  speedCams: true,
  speedHighway: true,
  speedTown: true,
  focusLimit: 120,
  focusRoads: 'highway',
  talkMode: 'tired',
  talkTopics: ['jokes', 'riddles', 'malaysia', 'world', 'cars', 'animals', 'lifehacks', 'science'],
  drowsyDetect: true,
  refreshMelody: 15,
  offlineUse: 'auto',
  offlineRoutes: true,
  offlineAuto: true,
  look: 3,
  mapScale: 'auto',
  jvSize: '1:3',
  closeUp: true,
  appMode: 'built-in',
  tomtomKey: '',
  googleKey: '',
  tripadvisorKey: '',
  services: 'tomtom',
  trafficMap: true,
  trafficAlerts: true,
  trafficNews: true,
  fasterSwitch: 15,
  placesUpdate: 'monthly',
  placesRadius: 100,
  placesWifiOnly: true,
  placesOnMap: true,
};

/** A TomTom key for everyone, set by the site's build (optional); a key in Settings takes its place. */
export const BUILT_IN_TOMTOM_KEY: string = env.VITE_TOMTOM_KEY || '';

export function tomtomKey(s: Settings): string {
  return s.tomtomKey.trim() || BUILT_IN_TOMTOM_KEY;
}

/** A Google key for everyone, set by the site's build (optional); a key in Settings takes its place. */
export const BUILT_IN_GOOGLE_KEY: string = env.VITE_GOOGLE_MAPS_KEY || '';

export function googleKey(s: Settings): string {
  return (s.googleKey ?? '').trim() || BUILT_IN_GOOGLE_KEY;
}

/** A Tripadvisor key for everyone, set by the site's build (optional); a key in Settings takes its place. */
export const BUILT_IN_TRIPADVISOR_KEY: string = env.VITE_TRIPADVISOR_KEY || '';

export function tripadvisorKey(s: Settings): string {
  return (s.tripadvisorKey ?? '').trim() || BUILT_IN_TRIPADVISOR_KEY;
}

/** How often the refresh melody can play on highways (minutes; 0 is off). */
export const REFRESH_MINUTES = [10, 15, 20, 30, 45, 60, 0];

const KEY = 'junctionnav.settings.v1';
/**
 * The current look: 2 made the JunctionNav day and night theme (and its map) the default, 3 made
 * Lime on graphite the default theme.
 */
const LOOK = 3;

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const saved = JSON.parse(raw) as Partial<Settings> & { avoidTolls?: boolean };
      const merged = { ...DEFAULTS, ...saved, avoid: { ...DEFAULTS.avoid, ...(saved.avoid ?? {}) } };
      // The junction view is the 3D view alone now (it had a zoomed map mode, and both side by side).
      delete (merged as Partial<Settings> & { jvMode?: unknown }).jvMode;
      if (saved.avoidTolls) merged.avoid.tolls = true; // older versions
      // Fighter jet is gone: its fuchsia route lives on in the Fuchsia look.
      if (!['auto', 'always', 'local'].includes(merged.offlineUse)) merged.offlineUse = DEFAULTS.offlineUse;
  if ((merged.theme as string) === 'jet') merged.theme = 'fuchsia';
      if (!Object.prototype.hasOwnProperty.call(THEMES, merged.theme)) merged.theme = DEFAULTS.theme;
      // A language this version does not have (from a newer or broken copy of the settings).
      if (!isLang(merged.lang)) merged.lang = DEFAULTS.lang;
      if (!Array.isArray(merged.talkTopics)) merged.talkTopics = [...DEFAULTS.talkTopics];
      if (!['full', 'short', 'off'].includes(merged.tollVoice)) merged.tollVoice = DEFAULTS.tollVoice;
      if (!['off', 'ask', 'auto'].includes(merged.driveCam)) merged.driveCam = DEFAULTS.driveCam;
      if (!['480p', '720p', '1080p'].includes(merged.driveCamQuality)) merged.driveCamQuality = DEFAULTS.driveCamQuality;
      if (merged.focusRoads !== 'highway' && merged.focusRoads !== 'all') merged.focusRoads = DEFAULTS.focusRoads;
      if (!['phone', 'google', 'gemini'].includes(merged.voiceEngine)) merged.voiceEngine = DEFAULTS.voiceEngine;
      if (!REFRESH_MINUTES.includes(merged.refreshMelody)) merged.refreshMelody = DEFAULTS.refreshMelody;
      // Before the toll voice had its own setting, turning off the toll alerts turned off both.
      if (saved.tollAlerts === false && saved.tollVoice === undefined) merged.tollVoice = 'off';
      // The old default map follows the app to its new look; a style picked on purpose stays.
      if ((saved.look ?? 1) < 2 && (!saved.mapStyle || saved.mapStyle === 'ofm-liberty')) merged.mapStyle = DEFAULTS.mapStyle;
      // Still on the old default theme (JunctionNav) from before Lime on graphite: the new default, once.
      if ((saved.look ?? 1) < 3 && merged.theme === 'junction') merged.theme = DEFAULTS.theme;
      merged.look = LOOK;
      return merged;
    }
  } catch {
    /* storage unavailable */
  }
  return { ...DEFAULTS, avoid: { ...DEFAULTS.avoid }, talkTopics: [...DEFAULTS.talkTopics] };
}

export function saveSettings(s: Settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage unavailable */
  }
}

export function overpassList(s: Settings): string[] {
  // On this phone only (with TomTom and Google): no Overpass server at all, the offline maps answer.
  if (s.offlineUse === 'local') return [];
  return s.overpassUrls
    .split(/[\s,]+/)
    .map((u) => u.trim())
    .filter(Boolean);
}

/** Where the automatic appearance looks at the sun: the user's position, once known. */
let sunPlace: [number, number] | null = null;
export function setSunPlace(p: [number, number]) {
  sunPlace = p;
}

/** Kuala Lumpur, when nothing better is known yet. */
const SUN_DEFAULT: [number, number] = [101.6869, 3.139];

export function isNight(s: Settings, now = new Date()): boolean {
  if (s.appearance === 'day') return false;
  if (s.appearance === 'night') return true;
  if (ARTIFACT) {
    // Follow the viewer's theme in the hosted preview.
    const t = document.documentElement.dataset.theme;
    if (t === 'dark' || t === 'light') return t === 'dark';
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  }
  // Automatic: dark from sunset to sunrise where the user is.
  const [lng, lat] = sunPlace ?? lastPosition() ?? SUN_DEFAULT;
  return !isDaylight(now, lat, lng);
}

const POS_KEY = 'junctionnav.lastpos';
export function lastPosition(): [number, number] | null {
  try {
    const v = JSON.parse(localStorage.getItem(POS_KEY) || 'null');
    return Array.isArray(v) && v.length === 2 ? (v as [number, number]) : null;
  } catch {
    return null;
  }
}
export function rememberPosition(p: [number, number]) {
  try {
    localStorage.setItem(POS_KEY, JSON.stringify(p.map((v) => Math.round(v * 1e4) / 1e4)));
  } catch {
    /* storage unavailable */
  }
}
