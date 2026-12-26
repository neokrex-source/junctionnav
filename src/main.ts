/** JunctionNav app controller: search → place → directions → navigate. */
import 'maplibre-gl/dist/maplibre-gl.css';
import './styles/fonts.css';
import './styles/app.css';
import './styles/themes.css';
import './styles/places.css';
import { DemoJunctionProvider, DemoPlaceSearch, DemoPoiProvider, DemoRouter, DemoSpeedProvider, DemoSurroundProvider, demoTerrain, DemoTollProvider, DemoTunnelProvider } from './demo/providers';
import { buildDemo } from './demo/network';
import { angleDiff, bearing, hashString, haversine, type LngLat } from './geo/geo';
import { detectJunctions, JUNCTION_CORE, type JunctionCandidate } from './junction/detect';
import { JunctionDataCache, OverpassProvider, type OsmData } from './junction/osmdata';
import { GroundMapper, type GroundMap, type GroundSource } from './junction/groundMap';
import { buildScene, type ForkLine, type JunctionScene } from './junction/scene';
import { OverpassSurroundProvider, SurroundCache, type SurroundData } from './junction/surroundings';
import { guessTheme, SIGN_THEMES, type SignTheme } from './junction/signs';
import { TerrainCache, TerrariumProvider, type TerrainPatch } from './junction/terrain';
import { closeWeight, MapView, SCALE_STEPS, routeBounds, type FollowOptions, type RouteZone } from './map/mapView';
import { RoadTiles } from './map/roadTiles';
import { tierAt, type RoadTier } from './map/roadWidths';
import { demoStyle, fallbackStyle, resolveStyle } from './map/styles';
import { OFM_TILES } from './map/techStyle';
import { TomTomMap } from './map/tomtomMap';
import { TT_SOURCE } from './map/tomtomStyle';
import type { StyleSpecification } from 'maplibre-gl';
import { OfflineClient } from './offline/client';
import { disableOfflineMap, enableOfflineMap, offlineStyle, packGlyphs, packTile, packTileFetch, packZoomAt } from './offline/offlineMap';
import { PackSurroundProvider } from './offline/packSurroundings';
import { downloadSize, packName, type CatalogEntry } from './offline/store';
import { autoDecision, connectionNow, type AutoAnswer } from './offline/autoDownload';
import { formatBytes } from './ui/offlinePanel';
import { safeStorage } from './auth/types';
import { HybridJunctionData, HybridPois, HybridRouter, HybridSearch, HybridSpeed, HybridSurround, HybridTerrain, HybridTolls, HybridTunnels, isNetworkError, LocalOnly, OfflineFirstRouter, OfflineRouter, type OfflineSwitch } from './offline/providers';
import { OfflineTerrainProvider, TerrainPackReader } from './offline/offlineTerrain';
import { OfflineStore } from './offline/store';
import { NavEngine, type Fix, type Progress, type Prompt } from './nav/engine';
import { distinctAlternatives, matchAlternative } from './nav/alternatives';
import { isMajor, OverpassTunnelProvider, TunnelLoader, type TunnelSpan } from './nav/tunnels';
import { TollLoader, tollPayment, type TollPay, type TollPlaza } from './nav/tolls';
import { limitAt, OverpassRoadsAhead, SpeedLoader, type SpeedInfo } from './nav/speed';
import { currentPosition, GpsSource, locationRefused, ScreenWake, Simulator, Voice, waitForFix, type LocationSource } from './nav/sources';
import { arrivalNearSpeech, arrivalSpeech, describeStep, forkInfo, forkSpeech, stoppedNearSpeech, formatDistance, formatDuration, joinSpeech, lanePhrase, LANGS, speedIn, speedSpeech, speedWords, spokenInstruction, t, tollPayLabel, tollSpeech, tollTitle, tunnelSpeech, turnSidePhrase, type LangCode, type UiKey } from './routing/instructions';
import { AligningRouter, RouteAligner, routeData } from './routing/aligner';
import { OsrmRouter } from './routing/osrm';
import type { Avoid, ManeuverType, Route, Router, Step } from './routing/types';
import { CATEGORIES, CategorySearch, OverpassPoiProvider, type Category, type CategoryPlace, type PoiProvider, type RawPoi } from './search/categories';
import { guidanceSoon, REST_GUIDE_LATE, RestGuide, restAreasAlong, type Facility, type RestArea } from './nav/restGuide';
import { attachSearch, parseCoordinates, PhotonSearch, type Place, type PlaceSearchEngine } from './search/places';
import { parsePlusCode } from './search/pluscode';
import { PlaceStore } from './state/places';
import { DiscoverService, radiusFor } from './discover/service';
import { discoverWords, type DiscoverCat, type DiscoverPlace } from './discover/types';
import { fetchPhotoCredit } from './discover/wiki';
import { bookRow, CAT_COLOR, CAT_ICON, discoverSources, discoverToPlace, discoverTop, isSaved, LIB_ICON, lookUpRow, newLibState, renderLibrary, savedNotes, savePanel } from './ui/library';
import { bookKindOf } from './discover/booking';
import type { PlaceCategory } from './places/placesIndex';
import { ARTIFACT, googleKey, isNight, lastPosition, loadSettings, overpassList, rememberPosition, saveSettings, setSunPlace, tomtomKey, tripadvisorKey, type Settings } from './state/settings';
import { getJson } from './native/http';
import { setThemeId, themeFor, THEMES } from './theme/palette';
import { Banner } from './ui/banner';
import { escapeHtml, h, hideToast, toast } from './ui/dom';
import { JunctionPanel } from './ui/junctionPanel';
import { JvPreview } from './ui/jvPreview';
import { openSettings } from './ui/settingsDialog';
import { stepsList } from './ui/stepsList';
import { TunnelCard } from './ui/tunnelCard';
import { AUTH_REQUIRED, createAuthProvider, SUPABASE, type AuthProvider, type SocialProvider, type User } from './auth';
import { AuthScreen } from './ui/authScreen';
import { hideSplash, SPLASH_MIN_MS } from './ui/splash';
import { openDrives } from './ui/drivesDialog';
import { DriveCamController } from './drivecam/controller';
import { formatClock, type DriveCamState } from './drivecam/types';
import { driveCam } from './native/driveCam';
import { driveQuery, KL_DRIVES, type TestDrive } from './sim/drives';
import { TestRun, type CheckId } from './sim/testRun';
import { showTestResult, TestCard, type CheckFix } from './ui/testCard';
import { buildRoadQuery, parseTripLink, resolveTrip, runOverpass, type ResolvedPoint, type TripLinkSpec } from './trip/tripLink';
import { BUILT_IN, NATIVE, PLACES_URL, TRAFFIC_NEWS_URL, WEB_APP_URL } from './platform';
import { SupabasePlaces, type SharedPlacesApi } from './community/remote';
import { MyPlacesStore, PublicPlaces } from './community/store';
import { CommunityPois, CommunitySearch, sharedToPlace } from './community/search';
import { parsePlaceLink, placeLink, PLACE_LINK_PARAMS } from './community/links';
import { placeWords, type SharedPlace } from './community/types';
import { CommunityLayer } from './map/communityLayer';
import { placeForm, type PlaceDraft } from './ui/placeForm';
import { googleMapsUrl, googleWords, openGooglePanel } from './google/placesKit';
import { AlertWatch, type AlertEvent, type AlertSnapshot } from './nav/alert';
import { TalkDeck } from './talk/deck';
import type { TalkTopic } from './talk/types';
import { answerLead, chipWords, sayAgain, drivenWords, drowsySpeech, limitSpeech, remindSpeech, restedText, restGoingSpeech, restGuideSpeech, restGuideWords, talkIntro, talkLead, type RestAhead } from './talk/speech';
import { Persona, PRETRIP_MIN, pretripWords, restWords, speechText, type TripInfo } from './voice/persona';
import { bestRestPlace, PULL_OUT_MS, PULL_SPEED, RestPlaceFinder, RestWatch, type RestEvent, type RestInput, type RestKind, type RestPlace, type Resting } from './nav/rest';
import { CloudTts, cloudTier, cloudVoicesFor, type CloudProblem } from './voice/cloud';
import { GeminiTts, geminiLabel } from './voice/gemini';
import { isHand, localeOf } from './i18n/langs';
import { PlacesService } from './places/service';
import { SmartSearch, searchTexts } from './search/smartSearch';
import { findLink, sharedText } from './search/googleLinks';
import { PinStore, pinPlace, type Pin } from './pins/pins';
import { PinsLayer, USER_PIN_SVG } from './map/pinsLayer';
import { ARROW_SVG, compass, headingText, normHeading } from './pins/heading';
import { MergedPois, MergedSearch, hitToPlace, hitInfo } from './places/search';
import { PlacesLayer, PLACES_LIMIT } from './map/placesLayer';
import { placeSvg } from './ui/placeIcons';
import type { PlaceInfo } from './places/format';
import { incidentColor, incidentIconUrl, TrafficLayer, TRAFFIC_ATTRIBUTION } from './map/trafficLayer';
import { jamSvg } from './ui/trafficIcon';
import { tollSvg } from './ui/tollIcon';
import { cameraSvg } from './ui/cameraIcon';
import { SpeedMeter } from './ui/speedMeter';
import { fasterAlternative, TrafficService } from './traffic/service';
import { incidentDelayAhead, plannedTraffic, routeTimeFrom, trafficRemaining } from './traffic/onRoute';
import { barEvents, barTraffic } from './ui/routeBar';
import { clearSpeech, etaChangeSpeech, fasterSpeech, kindName, minutes, nearSpeech, newsKindName, newsSpeech, summarySpeech, tt, warningSpeech, worthWarning } from './traffic/texts';
import { roadName } from './traffic/roads';
import { TomTomGate } from './tomtom/gate';
import { resetFamilies } from './tomtom/http';
import { TomTomRouter } from './tomtom/routing';
import { TomTomPlaceSearch, TomTomPoiProvider } from './tomtom/search';
import { FallbackPois, FallbackRouter, FallbackSearch } from './tomtom/fallback';
import type { Incident, NewsItem, RouteIncident } from './traffic/types';
import type { AppMode, ModeHooks } from './native/appMode';

/** Maneuvers the map zooms in on as they come up (plus every detected split: divider, ramp, exit, entrance). */
const CLOSE_UP_AT = new Set<ManeuverType>(['turn', 'fork', 'off ramp', 'on ramp', 'merge', 'end of road', 'roundabout', 'rotary', 'roundabout turn', 'exit roundabout', 'exit rotary']);

const KL: LngLat = [101.6869, 3.139];
/** Seconds before each new try at the list of offline maps after it could not be fetched. */
const AUTO_RETRY_S = [20, 60, 180, 600];
/** What Test voice says in Settings. */
const VOICE_SAMPLE: Record<'en' | 'ms' | 'ja', string> = {
  en: 'In 300 metres, keep left for the exit to Kuala Lumpur.',
  ms: 'Dalam 300 meter, ikut kiri untuk keluar ke Kuala Lumpur.',
  ja: '300メートル先、左方向です。クアラルンプール方面の出口です。',
};
/** What Test voice says in Settings: in the other languages, the same instruction from their catalog. */
function voiceSample(lang: LangCode): string {
  if (lang === 'en' || lang === 'ms' || lang === 'ja') return VOICE_SAMPLE[lang];
  const L = LANGS[lang];
  return L.inDistance(L.spokenDistance(300, 'metric'), L.build('keep', { side: 'left', toward: 'Kuala Lumpur' }));
}
/** Why Google's voice is not speaking, for the driver. */
function cloudProblemText(p: CloudProblem, engine: 'google' | 'gemini' = 'google'): string {
  if (engine === 'gemini')
    switch (p) {
      case 'api':
        return 'The Gemini voice needs the Generative Language API enabled for the key\u2019s project.';
      case 'billing':
        return 'The Gemini voice was refused for the key\u2019s project (billing or region).';
      case 'key':
        return 'The Gemini key was not accepted (create one at aistudio.google.com).';
      default:
        return 'The Gemini voice could not be reached.';
    }
  switch (p) {
    case 'api':
      return 'Google\u2019s voice needs the Cloud Text-to-Speech API enabled for the Google key\u2019s project.';
    case 'billing':
      return 'Google\u2019s voice needs billing turned on in the Google key\u2019s Cloud project.';
    case 'key':
      return 'The Google key was not accepted for Google\u2019s voice (check its API restrictions allow Cloud Text-to-Speech).';
    default:
      return 'Google\u2019s voice could not be reached.';
  }
}

/** "en-GB-Chirp3-HD-Charon" as "Charon (Chirp 3 HD, en-GB)". */
function cloudLabel(name: string): string {
  const m = /^([a-z]{2,3}-[A-Z]{2})-(.+)-([^-]+)$/.exec(name);
  if (!m) return name;
  const kind = m[2].replace('Chirp3-HD', 'Chirp 3 HD').replace('Chirp-HD', 'Chirp HD').replace('Wavenet', 'WaveNet');
  return `${m[3]} (${kind}, ${m[1]}${cloudTier(name) >= 4 ? ', most natural' : ''})`;
}

/** The traffic chip opens into a card with the details this close to an incident on the route. */
const TRAFFIC_CARD_WITHIN = 500;
/** Traffic answers older than this no longer count for the arrival time. */
const TRAFFIC_FRESH = 15 * 60_000;

/** What the traffic voice guide has said on a drive. */
function newTrafficVoice() {
  return {
    startedAt: Date.now(),
    lastAt: 0,
    near: new Set<string>(),
    inside: new Map<string, number>(),
    clearPending: false,
    /** Arrival time last announced (ms), and when traffic last came in for it. */
    arrival: null as number | null,
    answered: 0,
    updateAt: 0,
    news: new Set<string>(),
    newsAt: 0,
  };
}

/** A stretch worth saying "Traffic is clearing" after: slow traffic that cost time. */
function clearsAfter(i: RouteIncident): boolean {
  return i.kind !== 'closure' && (i.delay >= 60 || i.magnitude === 'major' || i.magnitude === 'moderate') && i.endS - i.s >= 150;
}
const MAX_STOPS = 3;
type View = 'browse' | 'results' | 'place' | 'directions' | 'nav' | 'traffic' | 'pin' | 'myplace' | 'library';
/** What the crosshair is placing: a new pin, one of your pins, or a point for the directions. */
type PinTarget = { kind: 'new' } | { kind: 'pin'; id: string } | { kind: 'field'; field: 'origin' | 'destination' | number } | { kind: 'myplace' };
type NavOverlay = null | 'steps' | 'search' | 'place' | 'traffic';

const svg = (body: string) => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
const S = 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
const ICON = {
  menu: svg(`<path ${S} d="M4 7h16M4 12h16M4 17h16"/>`),
  search: svg(`<circle ${S} cx="11" cy="11" r="6.5"/><path ${S} d="m16 16 4.5 4.5"/>`),
  back: svg(`<path ${S} d="M15 5l-7 7 7 7"/>`),
  close: svg(`<path ${S} stroke-width="2.4" d="M6 6l12 12M18 6L6 18"/>`),
  swap: svg(`<path ${S} d="M7 4v15M7 4L3.5 7.5M7 4l3.5 3.5M17 20V5M17 20l-3.5-3.5M17 20l3.5-3.5"/>`),
  plus: svg(`<path ${S} d="M12 5v14M5 12h14"/>`),
  star: svg(`<path ${S} d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/>`),
  starFill: svg(`<path fill="currentColor" d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/>`),
  home: svg(`<path ${S} d="M4 11 12 4l8 7v9h-5v-6H9v6H4z"/>`),
  work: svg(`<rect ${S} x="3" y="7" width="18" height="13" rx="2"/><path ${S} d="M9 7V5h6v2M3 13h18"/>`),
  copy: svg(`<rect ${S} x="8" y="8" width="12" height="12" rx="2"/><path ${S} d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>`),
  directions: svg(`<path fill="currentColor" d="M21.4 11.3 12.7 2.6a1 1 0 0 0-1.4 0l-8.7 8.7a1 1 0 0 0 0 1.4l8.7 8.7a1 1 0 0 0 1.4 0l8.7-8.7a1 1 0 0 0 0-1.4zM14 14.5V12h-4v3H8v-4a1 1 0 0 1 1-1h5V7.5l3.5 3.5z"/>`),
  list: svg(`<path ${S} d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>`),
  locate: svg(`<circle ${S} cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5" fill="currentColor"/><path ${S} d="M12 1.5v3M12 19.5v3M1.5 12h3M19.5 12h3"/>`),
  volume: svg(`<path fill="currentColor" d="M4 9v6h4l5 4V5L8 9z"/><path ${S} d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12"/>`),
  mute: svg(`<path fill="currentColor" d="M4 9v6h4l5 4V5L8 9z"/><path ${S} d="M16.5 9.5l5 5M21.5 9.5l-5 5"/>`),
  overview: svg(`<path ${S} d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14"/>`),
  videocam: svg(`<rect ${S} x="2.5" y="6.5" width="13" height="11" rx="2"/><path ${S} d="m15.5 10.5 6-3.5v10l-6-3.5z"/>`),
  recenter: svg(`<circle ${S} cx="12" cy="12" r="7"/><path ${S} d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3"/><circle cx="12" cy="12" r="2.6" fill="currentColor"/>`),
  dot: '<span class="dot" aria-hidden="true"></span>',
  traffic: jamSvg(),
  news: svg(`<path ${S} d="M5 5h11v14H6a1 1 0 0 1-1-1zM16 9h3v9a1 1 0 0 1-1 1h-2M8 9h5M8 12.5h5M8 16h3"/>`),
  bolt: svg(`<path fill="currentColor" d="M13 2 4.5 13.5H11L10 22l8.5-11.5H12z"/>`),
  clock: svg(`<circle ${S} cx="12" cy="12" r="8.5"/><path ${S} d="M12 7.5V12l3 2"/>`),
  pin: svg(`<path ${S} d="M12 21s7-6.2 7-11.5a7 7 0 0 0-14 0C5 14.8 12 21 12 21z"/><circle ${S} cx="12" cy="9.5" r="2.5"/>`),
  pinAdd: svg(`<path ${S} d="M12 21s7-6.2 7-11.5a7 7 0 0 0-14 0C5 14.8 12 21 12 21z"/><path ${S} d="M12 6.6v5.8M9.1 9.5h5.8"/>`),
  trash: svg(`<path ${S} d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10 11v5.5M14 11v5.5"/>`),
  phone: svg(`<path ${S} d="M6.5 3.5h3l1.5 4-2 1.5a11 11 0 0 0 6 6l1.5-2 4 1.5v3a2 2 0 0 1-2.2 2A17 17 0 0 1 4.5 5.7a2 2 0 0 1 2-2.2z"/>`),
  globe: svg(`<circle ${S} cx="12" cy="12" r="8.5"/><path ${S} d="M3.5 12h17M12 3.5c2.5 2.6 3.5 5.4 3.5 8.5s-1 5.9-3.5 8.5c-2.5-2.6-3.5-5.4-3.5-8.5s1-5.9 3.5-8.5z"/>`),
  food: svg(`<path ${S} d="M7 3v8M4.5 3v5a2.5 2.5 0 0 0 5 0V3M7 11v10M17 21V3c-2.5 1-3.5 4-3.5 7.5 0 2 1.5 3 3.5 3"/>`),
  card: svg(`<rect ${S} x="3" y="6" width="18" height="12" rx="2"/><path ${S} d="M3 10h18M7 15h4"/>`),
  fuel: svg(`<path ${S} d="M4 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16M3 21h12M6 9h6"/><path ${S} d="M14 10h2a2 2 0 0 1 2 2v4a1.5 1.5 0 0 0 3 0V8l-3-3"/>`),
  car: svg(`<path ${S} d="M5 16V11l2-5h10l2 5v5M3 16h18v3H3zM7.5 19v1.5M16.5 19v1.5M5 11h14"/><circle cx="7.5" cy="13.5" r="1" fill="currentColor"/><circle cx="16.5" cy="13.5" r="1" fill="currentColor"/>`),
  coffee: svg(`<path ${S} d="M4 9h12v4a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM16 10h1.5a2.5 2.5 0 0 1 0 5H16M8 3c0 1.5 1 1.5 1 3M12 3c0 1.5 1 1.5 1 3M3 21h14"/>`),
  parking: svg(`<rect ${S} x="3.5" y="3.5" width="17" height="17" rx="3"/><path ${S} d="M9.5 17V7h3.5a3 3 0 0 1 0 6H9.5"/>`),
  building: svg(`<path ${S} d="M4 21V5l8-2v18M12 8l8 2v11M3 21h18M7.5 8v.01M7.5 12v.01M7.5 16v.01M15.5 13v.01M15.5 17v.01"/>`),
  pause: svg(`<circle ${S} cx="12" cy="12" r="9"/><path ${S} d="M10 9v6M14 9v6"/>`),
  share: svg(`<circle ${S} cx="18" cy="5.5" r="2.5"/><circle ${S} cx="6" cy="12" r="2.5"/><circle ${S} cx="18" cy="18.5" r="2.5"/><path ${S} d="m8.2 10.8 7.6-4.1M8.2 13.2l7.6 4.1"/>`),
  edit: svg(`<path ${S} d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z"/><path ${S} d="m13.5 6.5 4 4"/>`),
  flag: svg(`<path ${S} d="M5 21V4M5 4h11l-2 4 2 4H5"/>`),
  map: svg(`<path ${S} d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14"/>`),
  addPlace: svg(`<path ${S} d="M12 21s7-6.2 7-11.5a7 7 0 0 0-14 0C5 14.8 12 21 12 21z"/><path ${S} d="M12 6.6v5.8M9.1 9.5h5.8"/>`),
};

const DRIVE_KEY = 'junctionnav.drive.v1';

/** The driving clock of the last real drive (for a break reminder that counts across stops under 15 minutes). */
function loadDriveClock(): AlertSnapshot | null {
  try {
    const raw = localStorage.getItem(DRIVE_KEY);
    const s = raw ? (JSON.parse(raw) as AlertSnapshot) : null;
    return s && Number.isFinite(s.driven) && Number.isFinite(s.at) ? s : null;
  } catch {
    return null;
  }
}

function saveDriveClock(s: AlertSnapshot) {
  try {
    localStorage.setItem(DRIVE_KEY, JSON.stringify(s));
  } catch {
    /* storage unavailable */
  }
}

interface Trip {
  /** null = my location */
  origin: Place | null;
  stops: (Place | null)[];
  destination: Place | null;
}

/** The alerts on the map the driver can close (each until the next one of its kind). */
type AlertKind = 'toll' | 'cam' | 'alert' | 'traffic';

/** What an R&R has, as small icons on the R&R card. */
const FACILITY_ICON: Record<Facility, string> = {
  fuel: ICON.fuel,
  ev: ICON.bolt,
  food: ICON.food,
  toilets: '<span class="rr-wc">WC</span>',
  prayer: svg(`<path ${S} d="M15.5 4.5a8 8 0 1 0 4 12 6.5 6.5 0 1 1-4-12zM18 6l.6 1.6 1.7.1-1.3 1.1.4 1.7-1.4-.9-1.4.9.4-1.7-1.3-1.1 1.7-.1z"/>`),
};

class App {
  settings: Settings = loadSettings();
  places = new PlaceStore();
  /** The Places tab: Saved and Discover (src/ui/library.ts). */
  lib = newLibState();
  private discoverSvc = new DiscoverService({
    overpass: () => overpassList(this.settings),
    // On this phone only: the places on the phone, no Overpass, Wikipedia, Wikidata or Wikivoyage.
    online: () => navigator.onLine !== false && this.settings.offlineUse !== 'local',
    local: (cat, center, radius, lang) => this.localDiscover(cat, center, radius, lang),
    tripadvisor: () => {
      if (this.settings.offlineUse === 'local') return null;
      const key = tripadvisorKey(this.settings);
      // In the app the request comes from the phone, so it names the site a key may be limited to.
      const headers: Record<string, string> = NATIVE && WEB_APP_URL ? { Referer: WEB_APP_URL } : {};
      return key && !this.demo ? { key, get: (url, signal) => getJson(url, headers, signal) } : null;
    },
  });
  private discoverCtrl: AbortController | null = null;
  /** The place page was opened from the Places tab (its back button goes back there). */
  private placeFrom: 'library' | null = null;
  /** The place page's Save to panel is open. */
  private saveOpen = false;
  /** What the photo markers show now (ids), so a redraw with the same places keeps them. */
  private photoSig = '';
  /** The saved group shown on the map. */
  private groupOnMap: string | null = null;
  pins = new PinStore();
  private pinsLayer: PinsLayer | null = null;
  /** Placing a pin, moving one, or choosing a point for the directions, with the crosshair. */
  private pinEdit: {
    target: PinTarget;
    heading: number | null;
    roads: { bearing: number; name: string | null }[];
    address: Place | null;
    back: View;
    backPlace: Place | null;
    seq: number;
  } | null = null;
  private pinUi: { addr: HTMLElement; chips: HTMLElement; readout: HTMLElement } | null = null;
  private pinTimer = 0;
  view: View = 'browse';
  showSteps = false;
  navOverlay: NavOverlay = null;
  demo = false;
  map!: MapView;
  /** Offline maps: the pack in browser storage and the worker that routes and searches in it. */
  offline = new OfflineStore();
  offlineClient = new OfflineClient();
  private offlineSw: OfflineSwitch = {
    available: () => this.offline.ready && this.offlineClient.loaded,
    mode: () => this.settings.offlineUse,
    client: this.offlineClient,
  };
  /** The offline map style can be drawn (pack installed and its tiles opened). */
  private offlineMapReady = false;
  /** Ground heights in the offline pack, for the 3D junction views without internet. */
  private packTerrain = new TerrainPackReader({
    at: (p) => (this.terrainPoint = p),
    key: () => {
      const pk = this.terrainPack();
      return pk?.manifest.files.some((f) => f.name === 'terrain.bin') ? pk.dir.join('/') : null;
    },
    blob: () => this.offline.file(this.terrainPack()!, 'terrain.bin'),
  });
  /** Where the 3D view last wanted ground heights: the offline pack there has them. */
  private terrainPoint: LngLat | null = null;
  private terrainPack() {
    return (this.terrainPoint ? this.offline.at(this.terrainPoint) : null) ?? this.offline.installed[0] ?? null;
  }
  private osrm: Router = new OsrmRouter(this.settings.routerUrl);
  /** TomTom's map (with TomTom first): whether it can be drawn now, and from which of its services. */
  private ttMap = new TomTomMap(
    () => tomtomKey(this.settings),
    () => this.settings.services === 'tomtom' && this.settings.mapStyle === 'tech' && !this.demo && !ARTIFACT,
    { at: () => this.myPos ?? lastPosition() ?? KL },
  );
  /**
   * Routes are moved onto the roads the map draws: TomTom's routes onto OpenStreetMap's roads
   * (the OpenFreeMap tiles) when the map is OpenStreetMap's, and OpenStreetMap routes (OSRM, the
   * offline maps) onto TomTom's roads when the map is TomTom's.
   */
  private osmAligner = new RouteAligner(new RoadTiles({ tileJson: OFM_TILES }));
  /** The same onto the offline maps' roads when the map is drawn from them (no tile server needed). */
  private packAligner = new RouteAligner(new RoadTiles({ tiles: () => 'offline-tiles://{z}/{x}/{y}', schema: 'protomaps', fetch: packTileFetch }));
  private ttAligner = new RouteAligner(new RoadTiles({ tiles: () => this.ttMap.tiles, schema: 'tomtom', zoom: 15 }));
  /** TomTom map tile errors lately (other than a refused key), to tell a bad patch from a few lost tiles. */
  private ttErrors: number[] = [];
  /** The map shown is TomTom's (for the note when it goes over to OpenStreetMap). */
  private mapOnTomTom = false;
  /** A route being driven now lined up all the way, to take over at the next quiet moment. */
  private pendingSwap: { from: Route; to: Route } | null = null;
  /** "TomTom first": whether TomTom is asked right now, or resting after a failure. */
  ttGate = new TomTomGate(
    () => tomtomKey(this.settings),
    () => this.settings.services === 'tomtom' && !this.demo && !ARTIFACT,
  );
  router!: Router;
  jdata!: JunctionDataCache;
  osmReady = new Map<string, OsmData | null>();
  surr!: SurroundCache;
  surroundReady = new Map<string, SurroundData>();
  /** Ground elevation around junctions (online terrain tiles or the offline pack; the demo has its own hills). */
  terrain = new TerrainCache(new TerrariumProvider());
  terrainReady = new Map<string, TerrainPatch | null>();
  search!: PlaceSearchEngine;
  /**
   * The search boxes also take coordinates, plus codes, Google Maps links (short share links in the
   * Android app) and rough addresses, on top of whichever place search is active (real or demo).
   */
  private smart = new SmartSearch(() => this.search, {
    resolveLink: NATIVE ? (u) => import('./native/links').then((m) => m.resolveMapsLink(u)) : null,
    findPlace: NATIVE ? (u, t) => import('./native/links').then((m) => m.findPlace(u, t)) : null,
    area: (street, postcode, town) => (this.placesSvc.available ? this.placesSvc.client.area(street, postcode, town) : Promise.resolve([])),
  });
  /** Stable engine handed to search boxes. */
  private searchProxy: PlaceSearchEngine = {
    search: (q, near, lang, signal) => this.smart.search(q, near, lang, signal),
    reverse: (p, signal) => this.search.reverse(p, signal),
  };
  private simNoticeShown = false;
  private themeSetByApp = false;
  cats!: CategorySearch;
  engine = new NavEngine();
  auth: AuthProvider = createAuthProvider();
  user: User | null = null;
  private signedIn = false;
  private afterSignIn: (() => void)[] = [];
  private authScreen: AuthScreen | null = null;
  /** The site's shared places service (Supabase), when it has one. */
  placesApi: SharedPlacesApi | null = SUPABASE && !ARTIFACT ? new SupabasePlaces(SUPABASE.url, SUPABASE.anonKey, () => this.auth.accessToken?.() ?? Promise.resolve(null)) : null;
  /** Places you registered, and everyone's public ones around the map. */
  myPlaces = new MyPlacesStore();
  publicPlaces = new PublicPlaces(() => this.placesApi);
  private communityLayer: CommunityLayer | null = null;
  /** The place being registered or changed in the form. */
  private placeDraft: PlaceDraft | null = null;
  /** A place opened from a link with its details in it (not saved anywhere yet). */
  private linkPlace: SharedPlace | null = null;
  /** The last link the Android app was opened with, and when (a cold start brings it twice). */
  private lastAppUrl = { url: '', at: 0 };
  tunnelCard = new TunnelCard();
  tunnels = new TunnelLoader(new OverpassTunnelProvider(() => overpassList(this.settings)), (spans) => this.onTunnels(spans));
  /** Toll booths and speed data share one Overpass query per stretch of route. */
  private roadsAhead = new OverpassRoadsAhead(() => overpassList(this.settings));
  /** Toll plazas on the route being driven (TomTom's toll gates, OSM toll booths, the offline maps). */
  tolls = new TollLoader(this.roadsAhead.tolls, (plazas) => this.onTolls(plazas));
  /** Speed limits, speed cameras and average speed checks on the route being driven. */
  speedData = new SpeedLoader(this.roadsAhead.speed, (info) => this.onSpeedInfo(info));
  /** The speed and the limit, drawn as the chosen look draws its instruments. */
  private meter = new SpeedMeter();
  private drTimer = 0;
  voice = new Voice();
  /** Google's natural voices (Settings → Voices from), with the Google key in use. */
  cloudTts = new CloudTts(() => googleKey(this.settings));
  /** Google's Gemini voices, with the Gemini key from Settings (or the one being tried in Test voice). */
  geminiTts = new GeminiTts(() => this.geminiKeyTry ?? (this.settings.geminiKey ?? '').trim());
  private geminiKeyTry: string | null = null;
  /** Steps whose "now" prompt has been fetched in Google's voice already. */
  private cloudPrefetched = new WeakSet<object>();
  wake = new ScreenWake();
  banner = new Banner();
  panel!: JunctionPanel;
  preview: JvPreview | null = null;
  myPos: LngLat | null = null;

  trip: Trip = { origin: null, stops: [], destination: null };
  place: Place | null = null;
  results: CategoryPlace[] = [];
  resultsTitle = '';
  resultsLoading = false;
  routes: Route[] = [];
  selected = 0;
  warnings: string[] = [];
  routesLoading = false;
  routeErr = '';
  /** Where the routes on offer came from, when worth a line under them. */
  routeNote = '';
  private routeAbort: AbortController | null = null;
  private routeTimer = 0;

  source: LocationSource | null = null;
  sim: Simulator | null = null;
  activeJ: string | null = null;
  jvDismissed: string | null = null;
  sceneCache = new Map<string, JunctionScene>();
  /** Map snapshots for the ground of the 3D junction view, by junction and map style. */
  private groundMaps = new GroundMapper(() => this.groundSource());
  private groundReady = new Map<string, GroundMap>();
  lastStepIdx = -1;
  rerouting = false;
  lastReroute = 0;
  /** Alternative routes kept ready during the drive (up to three), and when and where they were fetched. */
  alts: Route[] = [];
  private altsAt = 0;
  private altsFromS = 0;
  private altsBusy = false;
  lastPrefetch = 0;
  arrivedAnnounced = false;
  private endingNav = false;
  private stillSince = 0;
  /** How the voice speaks (butler or plain) and how it addresses the driver. */
  persona = new Persona();
  /** Staying alert on long drives: the driving clock, break reminders, tiredness and the talk. */
  alertWatch = new AlertWatch();
  private alertClock = 0;
  private alertLastFix = 0;
  /** Until when the talk is (probably) still speaking, so guidance can cut in. */
  private talkUntil = 0;
  private talkedThisDrive = false;
  /** Which refresh melody plays next (they take turns). */
  private melodyN = 0;
  private navSimulated = false;
  /** The drive camera (Android app), or null. */
  camCtl: DriveCamController | null = null;
  private recArmed = 0;
  private recTimer = 0;
  private lastSayAt = 0;
  private deckLoad: Promise<TalkDeck> | null = null;
  /** The next rest area found for a reminder (kept a few minutes). */
  private restCache: { at: number; s: number; rest: RestAhead | null } | null = null;
  stopsPassed = 0;
  /** The KL test drive running now, with its checklist. */
  private testRun: TestRun | null = null;
  private testCard = new TestCard((id) => this.checkFix(id));
  navDest: LngLat | null = null;
  navPlace: CategoryPlace | null = null;

  /** Live traffic (TomTom, with a key) and traffic news (no key). */
  traffic = new TrafficService({
    key: () => tomtomKey(this.settings),
    newsUrl: () => (ARTIFACT ? '' : TRAFFIC_NEWS_URL),
    newsOn: () => this.settings.trafficNews && !this.demo,
    incidentsOn: () => this.settings.trafficMap && !this.demo && !ARTIFACT,
    resting: () => this.ttGate.keyResting,
    // A refused key rests the routing and search side too (they share the key).
    onError: (e) => {
      const st = (e as { status?: number })?.status;
      if (st === 401 || st === 403) this.ttGate.fail(e);
    },
  });
  trafficLayer!: TrafficLayer;
  /** The places around you (src/places): kept up to date on the schedule from Settings. */
  placesSvc = new PlacesService({
    base: () => (ARTIFACT || this.demo ? null : PLACES_URL ?? null),
    settings: () => this.settings,
    position: () => this.myPos ?? lastPosition() ?? (this.map ? [this.map.map.getCenter().lng, this.map.map.getCenter().lat] : null),
    busy: () => this.view === 'nav',
  });
  placesLayer!: PlacesLayer;
  /** Which TomTom congestion tiles answer for this key. */
  private flowVariant: 'classic' | 'orbis' = 'classic';
  /** Incidents already announced on this drive. */
  private trafficWarned = new Set<string>();
  /** The traffic voice guide on this drive: what has been said, and when. */
  private tv = newTrafficVoice();
  /** Travel times with traffic for the routes being compared before a drive. */
  private planTraffic = new Map<Route, { travelTime: number; delay: number; at: number }>();
  /** The faster route on offer, and the ones turned down (with what they would have saved). */
  private faster: { route: Route; s: number; save: number; left: number; total: number } | null = null;
  /** The countdown before a faster route is taken by itself. */
  private fasterTimer = 0;
  private fasterTickAt = 0;
  /** The incident the popup card shows (within 500 m), and the ones closed by hand on this drive. */
  private cardId = '';
  private cardClosed = new Set<string>();
  /** Alerts on the map the driver closed, by kind: the one each was showing (the next one shows). */
  private closedAlert: Partial<Record<AlertKind, string>> = {};
  /** The R&R guide on this drive; the route its rest areas were found for, and how far on they were looked for. */
  private restGuide = new RestGuide();
  private restGuideRoute: Route | null = null;
  private restGuideTo = 0;
  private restGuideLoading = false;
  /** Rest areas already looked up for what is around them (petrol, a charger, food). */
  private restFacilitiesAsked = new Set<string>();

  /** A small × that closes an alert on the map until the next one of its kind. */
  private alertClose(kind: AlertKind, id: string, el: HTMLElement): HTMLButtonElement {
    const b = h('button', { type: 'button', class: 'mini chip-close', html: ICON.close, 'aria-label': this.tr('close'), title: this.tr('close') });
    b.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.closedAlert[kind] = id;
      el.hidden = true;
    });
    return b;
  }
  private fasterDeclined = new Map<Route, number>();
  private fasterCheckedAt = 0;

  el = {
    app: h('div', { class: 'app' }),
    map: h('div', { class: 'map', id: 'map' }),
    topbar: h('div', { class: 'topbar' }),
    searchCard: h('div', { class: 'card searchcard' }),
    q: h('input', { id: 'q', type: 'text', autocomplete: 'off', enterkeyhint: 'search', role: 'combobox', 'aria-autocomplete': 'list' }) as HTMLInputElement,
    qClear: h('button', { class: 'mini', type: 'button', hidden: true, html: ICON.close, 'aria-label': 'Clear search' }) as HTMLButtonElement,
    suggest: h('ul', { class: 'suggest', hidden: true, role: 'listbox' }),
    chips: h('div', { class: 'chips', role: 'toolbar' }),
    dir: h('div', { class: 'card dir', hidden: true }),
    sheet: h('section', { class: 'sheet card', hidden: true }),
    guide: h('div', { class: 'guide', hidden: true }),
    reroute: h('div', { class: 'reroute', hidden: true }),
    foot: h('div', { class: 'foot', hidden: true }),
    etaMain: h('div', { class: 'eta-main' }),
    etaSub: h('div', { class: 'eta-sub' }),
    speed: this.meter.el,
    mute: h('button', { class: 'icon-btn', type: 'button' }) as HTMLButtonElement,
    recenter: h('button', { class: 'recenter', type: 'button', hidden: true }) as HTMLButtonElement,
    sim: h('div', { class: 'sim card', hidden: true }),
    simPlay: h('button', { type: 'button' }, 'Pause') as HTMLButtonElement,
    simSpeed: h('button', { type: 'button' }, '×1') as HTMLButtonElement,
    fabs: h('div', { class: 'fabs' }),
    pinCross: h('div', { class: 'pin-cross', hidden: true }),
    trafficChip: h('div', { class: 'traffic-chip card', hidden: true }),
    trafficCard: h('div', { class: 'traffic-card card', hidden: true, role: 'status', 'aria-live': 'polite' }),
    tollChip: h('div', { class: 'toll-chip card', hidden: true, role: 'status' }),
    camChip: h('div', { class: 'cam-chip card', hidden: true, role: 'status' }),
    /** The drive camera recording: a red REC pill with the time; two taps stop it. */
    recChip: h('button', { class: 'rec-chip card', type: 'button', hidden: true, 'aria-live': 'polite' }) as HTMLButtonElement,
    /** The drive camera's button beside the voice button. */
    dcBtn: h('button', { class: 'icon-btn dc-btn', type: 'button', hidden: true, 'aria-label': 'Start the drive camera' }) as HTMLButtonElement,
    alertChip: h('div', { class: 'alert-chip card', hidden: true, role: 'status' }),
    rrCard: h('div', { class: 'rr-card card', hidden: true, role: 'status' }),
    pretrip: h('div', { class: 'pretrip card', hidden: true, role: 'status' }),
    restCard: h('div', { class: 'pretrip rest-card card', hidden: true, role: 'status' }),
    offlineAsk: h('div', { class: 'offline-ask card', hidden: true, role: 'dialog', 'aria-label': 'Offline map' }),
    faster: h('div', { class: 'faster card', hidden: true, role: 'status' }),
    /** The alerts on the map (traffic, R&R, breaks, cameras, tolls), at the top under the banner. */
    alerts: h('div', { class: 'nav-alerts' }),
  };

  get L() {
    return this.settings.lang;
  }
  tr(key: UiKey, vars?: Record<string, string>) {
    return t(this.L, key, vars);
  }

  constructor() {
    this.realProviders();
  }

  /**
   * The online services (OSRM, Overpass, Photon), each falling back to the offline maps when
   * there is no connection, or used after them when the settings say "always offline".
   */
  private realProviders() {
    const sw = this.offlineSw;
    // Empty on this phone only (Settings → Offline): then no Overpass server is asked at all.
    const overpass = () => overpassList(this.settings);
    // On this phone only, with TomTom and Google: the public routing and search servers are never
    // asked; where TomTom cannot answer, the offline maps do (or say the trip is beyond them).
    const local = () => this.settings.offlineUse === 'local';
    this.osrm = new OsrmRouter(this.settings.routerUrl);
    const packRouter: Router = { name: 'Offline', route: (req) => new OfflineRouter(sw.client).route(req) };
    // TomTom first (when chosen and the key works); when it cannot answer, the offline maps where
    // they cover the trip (no routing server needed), else OSRM; the offline maps without internet.
    const ttKey = () => tomtomKey(this.settings);
    const noTomTom = new OfflineFirstRouter(sw, () => (local() ? packRouter : this.osrm), () => local() || this.settings.offlineRoutes);
    const online = new FallbackRouter(new TomTomRouter(ttKey, () => this.L), () => noTomTom, this.ttGate);
    this.router = new AligningRouter(new HybridRouter(() => online, sw), (r) => this.alignerFor(r));
    this.jdata = new JunctionDataCache(new HybridJunctionData(new OverpassProvider(overpass()), sw));
    // Buildings, land use and trees around the 3D junction views: Overpass, or the offline maps' tiles.
    const surround = new OverpassSurroundProvider(overpass);
    const packSurround = new PackSurroundProvider(packTile, (p) => (this.offlineMapReady ? packZoomAt(p) : null));
    this.surr = new SurroundCache(new HybridSurround(() => surround, packSurround, () => this.settings.offlineUse));
    const tunnels = new OverpassTunnelProvider(overpass);
    this.tunnels.provider = new HybridTunnels(() => tunnels, sw);
    this.roadsAhead = new OverpassRoadsAhead(overpass);
    const ahead = this.roadsAhead;
    this.tolls.provider = new HybridTolls(() => ahead.tolls, sw);
    this.speedData.provider = new HybridSpeed(() => ahead.speed, sw);
    const places = () => (this.placesSvc.available ? this.placesSvc.client : null);
    this.cats = new CategorySearch(this.withRegistered(new MergedPois(new HybridPois(new FallbackPois(new TomTomPoiProvider(ttKey, () => this.L), new OverpassPoiProvider(overpass), this.ttGate), sw), places)));
    const photon = new PhotonSearch(() => this.settings.photonUrl);
    const noPhoton: PlaceSearchEngine = {
      search: () => Promise.reject(new LocalOnly('The Photon search server')),
      reverse: () => Promise.reject(new LocalOnly('The Photon search server')),
    };
    const search = new FallbackSearch(new TomTomPlaceSearch(ttKey), () => (local() ? noPhoton : photon), this.ttGate);
    this.search = new CommunitySearch(new MergedSearch(new HybridSearch(() => search, sw), places, () => this.L), this.myPlaces, this.publicPlaces, () => this.L);
    this.terrain = this.realTerrain();
    this.terrainReady.clear();
    this.surroundReady.clear();
    this.osmReady.clear();
    this.sceneCache.clear();
  }

  /** The category buttons with the places people registered added (yours and the public ones). */
  private withRegistered(p: PoiProvider): PoiProvider {
    return new CommunityPois(p, this.myPlaces, this.publicPlaces, () => this.L);
  }

  /** Online terrain tiles, or the pack's heights without a connection. */
  private realTerrain(): TerrainCache {
    return new TerrainCache(
      new HybridTerrain(new TerrariumProvider(), new OfflineTerrainProvider(this.packTerrain), {
        available: () => this.packTerrain.available,
        mode: () => this.settings.offlineUse,
      }),
    );
  }

  /** The pack came or went: fetch the junction ground again (a failed online fetch may be cached). */
  private resetTerrain() {
    if (this.demo || ARTIFACT) return;
    this.terrain = this.realTerrain();
    this.terrainReady.clear();
  }

  /**
   * Map style for the real (non-demo) map: the offline maps when they should be used, else the
   * chosen style (the JunctionNav look on TomTom's map when TomTom first can draw it; `tomtom`
   * false: OpenStreetMap's map in any case).
   */
  private baseStyle(settings = this.settings, tomtom = true): string | StyleSpecification {
    const tt = tomtom && settings.services === 'tomtom' && settings.mapStyle === 'tech' && tomtomKey(settings) === tomtomKey(this.settings) ? this.ttMap.tiles : null;
    if (this.packMapShown(settings, !!tt)) return offlineStyle(isNight(settings), settings.lang);
    const style = resolveStyle(settings, isNight(settings), tt);
    // On this phone only, TomTom's map takes its label fonts from the offline maps, not a font server.
    return settings.offlineUse === 'local' && this.offlineMapReady && typeof style !== 'string' ? packGlyphs(style) : style;
  }

  /**
   * The map is drawn from the offline maps: without internet, set to always use them, or on this
   * phone only (unless TomTom's map is shown, `tomtomMap`).
   */
  private packMapShown(settings = this.settings, tomtomMap = this.mapIsTomTom): boolean {
    if (!this.offlineMapReady) return false;
    return settings.offlineUse === 'always' || !navigator.onLine || (settings.offlineUse === 'local' && !tomtomMap);
  }

  /** The map shown is drawn from TomTom's tiles. */
  private get mapIsTomTom(): boolean {
    if (this.demo || ARTIFACT) return false;
    const s = this.baseStyle();
    return typeof s !== 'string' && !!s.sources?.[TT_SOURCE];
  }

  /** The aligner a route needs to lie on the map shown, or null when it was planned on the map's own data. */
  private alignerFor(r: Route): RouteAligner | null {
    if (this.demo || ARTIFACT) return null;
    const map = this.mapIsTomTom ? 'tomtom' : 'osm';
    if (routeData(r) === map) return null;
    if (map === 'tomtom') return this.ttAligner;
    return this.packMapShown() ? this.packAligner : this.osmAligner;
  }

  /** The aligner still finishing a route, if any. */
  private alignerOf(r: Route): RouteAligner | null {
    if (this.packAligner.pending(r)) return this.packAligner;
    if (this.osmAligner.pending(r)) return this.osmAligner;
    if (this.ttAligner.pending(r)) return this.ttAligner;
    return null;
  }

  /** TomTom's map became usable or stopped being usable: draw the map from the other source. */
  private onTomTomMap() {
    const was = this.mapOnTomTom;
    this.refreshMapSource(true);
    this.mapOnTomTom = this.mapIsTomTom;
    if (was && !this.mapOnTomTom && this.ttMap.reason) toast(`Map from OpenStreetMap for now: ${this.ttMap.reason}.`, 5000);
  }

  /** A TomTom map tile failed: a refused key or the day's tiles used up at once, else a run of failures. */
  private tomtomTileError(status: number) {
    if (status === 401 || status === 403 || status === 429) {
      this.ttMap.failed(status);
      return;
    }
    const now = Date.now();
    this.ttErrors = [...this.ttErrors.filter((t) => now - t < 60_000), now];
    if (this.ttErrors.length >= 8 && status !== 404) {
      this.ttErrors = [];
      this.ttMap.failed(status);
    }
  }

  private mapOnOffline = false;
  /** Switches the map between online and offline styles when the connection or the pack changes. */
  private refreshMapSource(force = false) {
    if (ARTIFACT || this.demo || !this.map) return;
    const style = this.baseStyle();
    const offline = typeof style !== 'string' && !!style.sources?.protomaps && JSON.stringify(style.sources.protomaps).includes('offline-tiles://');
    if (!force && offline === this.mapOnOffline) return;
    this.mapOnOffline = offline;
    this.map.setStyle(style);
  }

  /**
   * Opens the packs on the device: the worker answers routing and search from the pack where each
   * request is, and the map draws all of them as one.
   */
  private async activateOffline() {
    if (ARTIFACT) return;
    const packs = this.offline.installed;
    if (!packs.length) {
      this.offlineClient.unload();
      disableOfflineMap();
      this.offlineMapReady = false;
      this.forgetSurroundings();
      this.refreshMapSource(true);
      return;
    }
    try {
      this.offlineClient.setPacks(packs);
      // The pack where you are opens now (a broken one shows here, not on the next drive).
      const here = this.offline.at(this.myPos ?? lastPosition() ?? KL) ?? packs[0];
      await this.offlineClient.load(here.dir);
      await enableOfflineMap(this.offline);
      this.offlineMapReady = true;
      this.forgetSurroundings();
      this.refreshMapSource(true);
    } catch (err) {
      console.warn('[offline] could not open the offline maps', err);
      this.offlineMapReady = false;
      this.offlineClient.unload();
      toast('The offline maps could not be opened. Delete them in Settings and download again.', 6000);
    }
  }

  /** The surroundings of junctions are read again (the offline maps came or went). */
  private forgetSurroundings() {
    this.surr?.clear();
    this.surroundReady.clear();
  }

  private async initOffline() {
    if (ARTIFACT || !this.offline.supported) return;
    const sig = () => this.offline.installed.map((p) => p.dir[1]).sort().join('|');
    let jobsBefore = new Map(this.offline.jobs);
    this.offline.onChange(() => {
      const now = sig();
      if (now !== this.offlineDir) {
        // A pack added, updated or deleted: the worker and the map follow.
        const added = this.offline.installed.filter((p) => !(this.offlineDir ?? '').split('|').includes(p.dir[1]));
        this.offlineDir = now;
        this.offlineMapReady = false;
        this.resetTerrain();
        void this.activateOffline().then(() => {
          for (const p of added) if (jobsBefore.get(p.id)?.status === 'downloading' && this.offlineMapReady) toast(`Offline maps for ${packName(p.manifest, this.L)} are ready.`, 4500);
        });
      }
      for (const [id, j] of this.offline.jobs) if (j.status === 'error' && jobsBefore.get(id)?.status === 'downloading') toast(j.message, 5000);
      jobsBefore = new Map(this.offline.jobs);
    });
    await this.offline.init();
    this.offlineDir = sig();
    const had = this.offline.ready;
    if (had) {
      await this.activateOffline();
      // Ask again each start: the browser may agree now (added to the home screen, used more).
      void this.offline.keep(true);
    }
    // Losing the connection switches to the offline map at once. Coming back waits until the
    // connection has held for a while and no drive is running, so patchy coverage does not flip the map.
    let back = 0;
    window.addEventListener('offline', () => {
      clearTimeout(back);
      this.refreshMapSource();
    });
    window.addEventListener('online', () => {
      clearTimeout(back);
      back = window.setTimeout(() => {
        if (navigator.onLine && this.view !== 'nav') this.refreshMapSource();
      }, 30_000);
    });
  }
  private offlineDir: string | undefined;

  /* ================================================================ the offline map for where you are */

  private autoKv = safeStorage('local');
  private offlineStarted: Promise<void> = Promise.resolve();
  private autoBusy = false;
  /** The next try when the list of maps could not be fetched, and how many tries missed in a row. */
  private autoRetry = 0;
  private autoMisses = 0;

  /** What was said before to the offer of each pack ("Later", "Not now"). */
  private autoAnswers(): Record<string, AutoAnswer> {
    try {
      return (JSON.parse(this.autoKv.get('junctionnav.offline.auto') || '{}') as Record<string, AutoAnswer>) ?? {};
    } catch {
      return {};
    }
  }

  private answerAuto(id: string, answer: AutoAnswer['answer']) {
    const all = this.autoAnswers();
    all[id] = { answer, at: Date.now() };
    this.autoKv.set('junctionnav.offline.auto', JSON.stringify(all));
  }

  /**
   * Gets the offline map for where you are, so routes are planned on the phone when TomTom cannot
   * answer and everything keeps working without a signal: in the Android app on Wi-Fi by itself,
   * on mobile data or in the browser after asking once. Checked at start, at the first GPS fix
   * (however long a cold GPS takes), when the connection changes (Wi-Fi joined) or comes back, and
   * again a while later when the list of maps could not be fetched.
   */
  private async autoOffline() {
    if (ARTIFACT || this.demo || this.autoBusy || !this.settings.offlineAuto || !this.offline.supported) return;
    const position = this.myPos ?? lastPosition();
    if (!position) return;
    this.autoBusy = true;
    try {
      const catalog = await this.offline.catalog().catch(() => null);
      clearTimeout(this.autoRetry);
      if (!catalog) {
        // No internet yet (a phone just woken, the network still starting) or the site busy: try
        // again in a while, less often each time. Coming online tries straight away.
        const wait = AUTO_RETRY_S[this.autoMisses++];
        if (wait) this.autoRetry = window.setTimeout(() => void this.autoOffline(), wait * 1000);
        return;
      }
      this.autoMisses = 0;
      const d = autoDecision({
        enabled: this.settings.offlineAuto,
        supported: this.offline.supported,
        native: NATIVE,
        position,
        catalog,
        installed: this.offline.installed.map((p) => p.id),
        jobs: this.offline.jobs,
        answers: this.autoAnswers(),
        connection: connectionNow(),
        now: Date.now(),
      });
      const name = d.kind === 'none' ? '' : packName(d.pack, this.L);
      if (d.kind === 'download') {
        this.answerAuto(d.pack.id, 'auto');
        toast(`Downloading the offline map for ${name} (${formatBytes(downloadSize(d.pack.manifest))}) on Wi-Fi. Then routes work without TomTom or a signal.`, 6500);
        void this.offline.download(d.pack.id);
      } else if (d.kind === 'pause') {
        this.offline.pause(d.pack.id);
        toast(`On mobile data now: the offline map for ${name} carries on when you're back on Wi-Fi.`, 5000);
      } else if (d.kind === 'resume') {
        void this.offline.download(d.pack.id);
      } else if (d.kind === 'ask' && this.view !== 'nav') this.askOffline(d.pack);
    } finally {
      this.autoBusy = false;
    }
  }

  /** The offer to download the offline map for where you are, with its size. */
  private askOffline(pack: CatalogEntry) {
    const card = this.el.offlineAsk;
    if (!card.hidden) return;
    const name = packName(pack, this.L);
    const size = formatBytes(downloadSize(pack.manifest));
    const cell = connectionNow().type === 'cellular';
    const go = h('button', { type: 'button', class: 'btn btn-primary', id: 'offline-ask-go' }, `Download (${size})`);
    const later = h('button', { type: 'button', class: 'btn btn-ghost', id: 'offline-ask-later' }, NATIVE ? 'Later, on Wi-Fi' : 'Not now');
    go.addEventListener('click', () => {
      card.hidden = true;
      this.answerAuto(pack.id, 'yes');
      void this.offline.download(pack.id);
      toast(`Downloading the offline map for ${name}. Progress is in Settings → Offline.`, 4500);
    });
    later.addEventListener('click', () => {
      card.hidden = true;
      this.answerAuto(pack.id, NATIVE ? 'wifi' : 'no');
    });
    card.replaceChildren(
      h('strong', {}, `Offline map for ${name}`),
      h(
        'p',
        {},
        `With it on your phone, routes are planned on the phone when TomTom can't answer, and the map, directions and search keep working with no signal.${cell ? ' You are on mobile data.' : ''}`,
      ),
      h('div', { class: 'offline-ask-btns' }, later, go),
    );
    card.hidden = false;
  }

  init() {
    const e = this.el;
    document.body.append(e.app);
    e.app.append(e.map, e.offlineAsk);
    // The layout keys off the view (the map buttons show only while browsing on phones).
    e.app.dataset.view = this.view;
    this.applyTheme();
    // The hosted preview can only draw the bundled demo roads, so never ask for remote tiles there.
    // TomTom's map when it worked last time with this key (checked again straight after).
    if (!ARTIFACT) this.ttMap.restore();
    const startStyle = ARTIFACT ? demoStyle(buildDemo().geojson, isNight(this.settings)) : this.baseStyle();
    this.map = new MapView(e.map, startStyle, ARTIFACT ? buildDemo().start : lastPosition() ?? KL, ARTIFACT ? 14 : 12);
    this.nightNow = isNight(this.settings);
    this.map.setTheme(themeFor(this.nightNow));
    // Automatic appearance: check the sun every minute and switch the whole app at sunset and sunrise.
    window.setInterval(() => this.checkDayNight(), 60_000);
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && this.checkDayNight());
    // When the usual map cannot load: the offline maps if they are on this device, else a simpler online map.
    const fallback = () => (this.offlineMapReady ? offlineStyle(isNight(this.settings), this.settings.lang) : fallbackStyle(isNight(this.settings)));
    this.map.fallback = fallback;
    this.mapOnTomTom = this.mapIsTomTom;
    this.ttMap.onChange = () => this.onTomTomMap();
    this.map.onTomTomTileError = (st) => this.tomtomTileError(st);
    if (!ARTIFACT) void this.ttMap.check();
    this.map.onLongPress((p) => this.pickOnMap(p));
    this.map.onUserPan(() => this.paintRecenter());
    this.map.onScaleShown = () => this.paintRecenter();
    this.map.onFollowChange(() => {
      // A scale picked by pinch or wheel is kept for next time, like one picked with the button.
      const sc = this.map.followScale;
      if (sc !== this.settings.mapScale) {
        this.settings = { ...this.settings, mapScale: sc };
        saveSettings(this.settings);
      }
      this.paintRecenter();
    });
    this.map.setFollowScale(this.settings.mapScale);
    this.map.setUnits(this.settings.units);
    this.map.onRouteClick((idx) => this.selectRoute(idx));
    // Live traffic over the map.
    this.trafficLayer = new TrafficLayer(this.map.map, { describe: (i) => this.incidentPopup(i) });
    this.trafficLayer.onFlowFailing = () => {
      if (this.flowVariant !== 'classic') return console.warn('[traffic] the congestion tiles do not load for this key');
      this.flowVariant = 'orbis';
      this.syncTrafficFlow();
    };
    this.traffic.onChange = () => this.onTraffic();
    this.map.map.on('moveend', () => this.browseTraffic());
    // The places around you on the map (icons and names, tap for details).
    this.placesLayer = new PlacesLayer(this.map.map, {
      query: (bbox, zoom, driving) => this.placesSvc.client.box(bbox, zoom, PLACES_LIMIT, driving),
      onPick: (id) => void this.pickPlace(id),
      coverage: () => this.placesSvc.coverage,
      enabled: () => this.settings.placesOnMap && !this.demo && !ARTIFACT,
      driving: () => this.view === 'nav',
    });
    this.placesLayer.setNight(this.nightNow);
    // Your pins: tap for the card, drag to move.
    this.pinsLayer = new PinsLayer(this.map.map, {
      click: (id) => this.openPin(id),
      moved: (id, at) => void this.movePin(id, at),
    });
    this.pins.onChange = () => this.renderPins();
    this.renderPins();
    // Registered places: yours and everyone's public ones (tap for the card).
    this.communityLayer = new CommunityLayer(this.map.map, {
      list: (bbox) => {
        const own = new Set<string>();
        const marks = this.myPlaces.list().map((p) => (own.add(p.id), { id: p.id, lngLat: p.lngLat, name: p.name, group: p.category, own: true }));
        for (const p of this.publicPlaces.inBox(bbox))
          if (!own.has(p.id) && !p.hidden && p.visibility === 'public' && !(this.myPlaces.owner && p.owner === this.myPlaces.owner)) marks.push({ id: p.id, lngLat: p.lngLat, name: p.name, group: p.category, own: false });
        return marks;
      },
      moved: (bbox) => void this.publicPlaces.load(bbox),
      onPick: (id, own) => this.pickRegistered(id, own),
      enabled: () => !this.demo && !ARTIFACT,
    });
    this.communityLayer.setNight(this.nightNow);
    // Saved places and groups changed: the Places tab or the place page shows it.
    this.places.onChange = () => {
      if (this.view === 'library' || this.view === 'place') this.renderSheet();
    };
    this.myPlaces.onChange = () => {
      this.communityLayer?.refresh(0);
      // A card of one of your places follows its changes (another device, the service's answer).
      const ref = this.place?.shared;
      if (this.view === 'place' && ref?.own) {
        const sp = this.myPlaces.get(ref.id);
        if (!sp) return this.closePlace();
        this.place = sharedToPlace(sp, this.L, true);
        this.renderSheet();
      }
    };
    this.publicPlaces.onChange = () => this.communityLayer?.refresh(0);
    window.addEventListener('online', () => void this.myPlaces.sync());
    // Placing a pin: the map moves under the crosshair; a tap brings that spot under it.
    this.map.map.on('move', () => this.view === 'pin' && this.pinMoving());
    this.map.map.on('moveend', () => this.view === 'pin' && this.pinSettled());
    this.map.map.on('click', (ev) => {
      if (this.view !== 'pin') return;
      const pt = this.pinPoint();
      this.map.map.panBy([ev.point.x - pt.x, ev.point.y - pt.y], { duration: 300 });
    });
    window.addEventListener('resize', () => this.view === 'pin' && this.placeCross());
    this.placesSvc.onChange(() => this.placesLayer.refresh(0));
    window.addEventListener('online', () => this.browseTraffic());

    this.buildTopbar();
    this.buildNav();
    e.app.append(e.sheet);
    void this.setUpDriveCam();
    this.applyLang();
    new ResizeObserver(() => {
      document.documentElement.style.setProperty('--topbar-h', `${Math.round(e.topbar.getBoundingClientRect().height)}px`);
    }).observe(e.topbar);

    if (ARTIFACT) {
      this.buildNotice();
      this.watchViewerTheme();
      this.startDemo(new URLSearchParams(location.search).has('demo'));
      if (parseTripLink(location.search)) toast('Trip links need the full app with internet access. This preview only has the demo roads.', 6000);
      (window as unknown as { __app: App }).__app = this;
      return;
    }

    // Where you are: a quick lookup, and when a cold GPS needs longer than that, listening quietly
    // for its first fix. A late fix leaves the map where it is; the dot, the sun times and the
    // offline map for here follow it all the same.
    const here = (p: LngLat, fly: boolean) => {
      rememberPosition(p);
      // Sunrise and sunset where the user actually is.
      setSunPlace(p);
      this.checkDayNight();
      if (this.demo) return; // the demo drive keeps its own position
      this.myPos = p;
      void this.offlineStarted.then(() => this.autoOffline());
      if (this.view !== 'nav') {
        this.map.setPuck(p, 0);
        if (fly && this.view === 'browse') this.map.flyTo(p, 14);
      }
    };
    currentPosition()
      .then((p) => here(p, true))
      .catch((err) => (locationRefused(err) ? undefined : waitForFix().then((p) => here(p, false))))
      .catch(() => {
        /* no permission yet, or no fix in two minutes; GPS starts with navigation */
      });

    this.offlineStarted = this.initOffline();
    void this.offlineStarted.then(() => this.autoOffline());
    // Joining Wi-Fi (home after a trip somewhere new) is the moment to fetch that region's map.
    (navigator as Navigator & { connection?: EventTarget }).connection?.addEventListener?.('change', () => void this.autoOffline());
    window.addEventListener('online', () => void this.autoOffline());
    void this.placesSvc.start();
    this.syncTrafficFlow();
    if (this.settings.trafficNews) void this.traffic.refreshNews(true);
    const tripLink = parseTripLink(location.search);
    const placeLinkSpec = tripLink ? null : parsePlaceLink(location.search);
    // Demo drives, trip links and place links open once someone is signed in.
    this.whenSignedIn(() => {
      if (new URLSearchParams(location.search).has('demo')) this.startDemo(true);
      else if (tripLink) void this.openTripLink(tripLink);
      else if (placeLinkSpec) void this.openPlaceLink(placeLinkSpec);
    });
    (window as unknown as { __app: App }).__app = this;
    // The Android app: which copy is running (for the emulator check), and website mode's update.
    (window as unknown as { __appCopy: string }).__appCopy = NATIVE ? (BUILT_IN ? 'built-in' : 'web') : 'browser';
    if (NATIVE)
      void import('./native/appMode')
        .then((m) => m.startAppMode(this.settings.appMode, this.modeHooks()))
        .catch((err) => console.info('[app] app version check skipped:', (err as Error).message));
  }

  /* ================================================================ top bar */

  private buildTopbar() {
    const e = this.el;
    const menu = h('button', { class: 'mini', type: 'button', html: ICON.menu, 'aria-label': 'Settings' });
    menu.addEventListener('click', () => this.editSettings());
    e.qClear.addEventListener('click', () => {
      e.q.value = '';
      e.qClear.hidden = true;
      this.closePlace();
      e.q.focus();
    });
    e.searchCard.append(h('div', { class: 'searchbar' }, menu, h('span', { class: 'sb-ico', html: ICON.search }), e.q, e.qClear), e.suggest);
    attachSearch(e.q, e.suggest, {
      engine: this.searchProxy,
      near: () => this.near(),
      lang: () => this.L,
      extra: () => this.savedSuggestions(),
      decorate: (p) => this.withDistance(p),
      footer: (q) => this.googleRow(q),
      pending: (q) => this.linkPending(q),
      onInput: (v) => (e.qClear.hidden = !v),
      onPick: (p) => {
        if (!Number.isFinite(p.lngLat[0])) return;
        e.qClear.hidden = false;
        this.openPlace(p);
      },
    });
    e.topbar.append(e.searchCard, e.chips, e.dir);
    e.app.append(e.topbar);

    const locate = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Show my location', html: ICON.locate });
    locate.addEventListener('click', async () => {
      if (ARTIFACT && this.myPos) return this.map.flyTo(this.myPos, 15);
      try {
        const p = await currentPosition();
        this.myPos = p;
        this.map.setPuck(p, 0);
        this.map.flyTo(p, 15);
      } catch (err) {
        toast(`Location unavailable: ${(err as Error).message}`);
      }
    });
    // Traffic: what is happening around here, and the news (browsing the map).
    const traffic = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Traffic', html: ICON.traffic, id: 'btn-traffic' });
    traffic.addEventListener('click', () => (this.view === 'traffic' ? this.setView('browse') : this.openTraffic()));
    if (!ARTIFACT) e.fabs.append(traffic);
    // A pin: placed with the crosshair, kept on the map, with a direction of travel if you like.
    const pinBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': this.tr('pinNew'), title: this.tr('pinNew'), html: ICON.pinAdd, id: 'btn-pin' });
    pinBtn.addEventListener('click', () => this.openPinMode({ kind: 'new' }, null, null));
    e.fabs.append(pinBtn, locate);
    e.app.append(e.fabs);
    this.buildPinCross();
    e.app.append(e.pinCross);
  }

  /** One-line note in the hosted preview explaining what is simulated. */
  private buildNotice() {
    let dismissed = false;
    try {
      dismissed = localStorage.getItem('junctionnav.notice') === '1';
    } catch {
      /* storage unavailable */
    }
    if (dismissed) return;
    const close = h('button', { class: 'mini', type: 'button', html: ICON.close, 'aria-label': 'Dismiss' });
    const note = h(
      'div',
      { class: 'card notice', role: 'note' },
      h('p', {}, 'Preview on a demo road network with simulated driving. Search the demo places, open Steps to preview junction views, or press Start.'),
      close,
    );
    close.addEventListener('click', () => {
      note.remove();
      try {
        localStorage.setItem('junctionnav.notice', '1');
      } catch {
        /* storage unavailable */
      }
    });
    this.el.topbar.append(note);
  }

  /** Re-theme the map and views when the viewer switches light/dark. */
  private watchViewerTheme() {
    const refresh = () => {
      if (this.settings.appearance !== 'auto' || !this.demo) return;
      this.applyDayNight();
    };
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', refresh);
    new MutationObserver((m) => {
      if (!this.themeMutating && m.some((r) => r.attributeName === 'data-theme')) refresh();
    }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  }
  private themeMutating = false;

  private renderChips(target: HTMLElement, onPick: (c: Category) => void, withDemo: boolean) {
    target.innerHTML = '';
    if (target === this.el.chips) {
      const lib = h('button', { class: 'cat-chip is-places', type: 'button', id: 'btn-places', html: `${LIB_ICON.bookmark}<span>${discoverWords(this.L).tab}</span>` });
      lib.addEventListener('click', () => this.openLibrary());
      target.append(lib);
    }
    for (const c of CATEGORIES) {
      const b = h('button', { class: 'cat-chip', type: 'button', html: `${c.icon}<span>${this.tr(c.label)}</span>` });
      b.addEventListener('click', () => onPick(c));
      target.append(b);
    }
    if (withDemo) {
      const d = h('button', { class: 'cat-chip is-demo', type: 'button', id: 'btn-demo' }, this.tr('demo'));
      d.addEventListener('click', () => this.startDemo(false));
      const kl = h('button', { class: 'cat-chip is-demo', type: 'button', id: 'btn-kl' }, this.tr('klDrives'));
      kl.addEventListener('click', () => void this.pickTestDrive());
      target.append(d, kl);
    }
  }

  private near(): LngLat {
    return this.myPos ?? (this.map.map.getCenter().toArray() as LngLat);
  }

  private withDistance(p: Place): Place {
    if (!this.myPos || !Number.isFinite(p.lngLat[0])) return p;
    return { ...p, note: formatDistance(haversine(this.myPos, p.lngLat), this.settings.units) };
  }

  private savedSuggestions(): Place[] {
    const d = this.places.data;
    const out: Place[] = [];
    if (d.home) out.push({ ...d.home, tag: this.tr('home') });
    if (d.work) out.push({ ...d.work, tag: this.tr('work') });
    for (const f of d.favourites.slice(0, 5)) out.push({ ...f, tag: '★' });
    for (const pin of this.pins.list().slice(0, 5)) out.push({ ...pinPlace(pin), tag: this.tr('pin') });
    const mine = placeWords(this.L).mine;
    for (const mp of this.myPlaces.list().slice(0, 5)) out.push({ ...sharedToPlace(mp, this.L, true), tag: mine });
    for (const r of d.recents.slice(0, 6)) out.push({ ...r, tag: this.tr('recent') });
    return out.map((p) => this.withDistance(p));
  }

  /* ================================================================ views */

  private setView(v: View) {
    this.view = v;
    const e = this.el;
    const nav = v === 'nav';
    const pinning = v === 'pin';
    e.topbar.hidden = nav || pinning;
    e.pinCross.hidden = !pinning;
    e.searchCard.hidden = v === 'directions';
    e.chips.hidden = v === 'directions' || v === 'place' || v === 'traffic' || v === 'myplace' || v === 'library';
    e.dir.hidden = v !== 'directions';
    e.fabs.hidden = nav || pinning;
    e.guide.hidden = !nav;
    e.foot.hidden = !nav;
    e.sim.hidden = !(nav && this.sim);
    e.recenter.hidden = !nav;
    e.app.dataset.view = v;
    this.syncSystemBars();
    // Traffic: only the route's own while driving.
    if (this.trafficLayer) this.syncTrafficFlow();
    if (!nav) {
      this.panel.hide();
      this.navOverlay = null;
    }
    if (v !== 'results' && !(nav && this.navOverlay === 'search')) this.map.setResultMarkers([], () => {});
    if (v !== 'myplace' && v !== 'pin') this.placeDraft = null;
    // The Places tab's markers stay while it, or a place opened from it, is up.
    if (!(v === 'library' || (v === 'place' && this.placeFrom === 'library'))) {
      this.setPhotoMarks([]);
      this.groupOnMap = null;
      this.discoverCtrl?.abort();
    }
    this.renderSheet();
    this.renderPins();
  }

  private renderSheet() {
    const s = this.el.sheet;
    // The Places tab and a place page keep their scroll when redrawn for a change on them (a
    // tick in Save to, a group renamed); anything else starts at the top.
    const key = this.view === 'library' ? `library|${this.lib.tab}|${this.lib.group ?? ''}|${this.lib.cat ?? ''}` : this.view === 'place' ? `place|${this.place?.name}|${this.place?.lngLat.join(',')}` : '';
    const keep = key && key === this.sheetKey ? s.scrollTop : 0;
    this.sheetKey = key;
    s.innerHTML = '';
    s.classList.toggle('is-nav', this.view === 'nav');
    let show = true;
    if (this.view === 'results') this.renderResults(s, this.results, this.resultsTitle, () => this.closePlace(), (p) => this.openPlace(p));
    else if (this.view === 'place' && this.place) this.renderPlace(s, this.place);
    else if (this.view === 'directions') this.showSteps ? this.renderStepsSheet(s) : this.renderRoutes(s);
    else if (this.view === 'nav' && this.navOverlay) this.renderNavOverlay(s);
    else if (this.view === 'traffic') this.renderTraffic(s, false);
    else if (this.view === 'pin' && this.pinEdit) this.renderPinBar(s);
    else if (this.view === 'myplace' && this.placeDraft) this.renderPlaceForm(s);
    else if (this.view === 'library') this.renderLibrarySheet(s);
    else show = false;
    s.hidden = !show;
    s.scrollTop = keep;
  }
  private sheetKey = '';

  private sheetHead(title: string, onClose: () => void, back = false) {
    const b = h('button', { class: 'mini', type: 'button', html: back ? ICON.back : ICON.close, 'aria-label': back ? this.tr('back') : this.tr('close') });
    b.addEventListener('click', onClose);
    return back ? h('div', { class: 'sheet-head' }, b, h('h2', {}, title)) : h('div', { class: 'sheet-head' }, h('h2', {}, title), b);
  }

  /* ================================================================ search results and places */

  private async runNearby(cat: Category) {
    this.resultsTitle = `${this.tr(cat.label)} · ${this.tr('nearby')}`;
    this.results = [];
    this.resultsLoading = true;
    this.setView('results');
    try {
      this.results = await this.cats.nearby(cat, this.near(), this.L, this.settings.units);
    } catch (err) {
      toast((err as Error).message);
    }
    this.resultsLoading = false;
    if (this.view !== 'results') return;
    this.showResultMarkers(this.results, (p) => this.openPlace(p));
    if (this.results.length) this.map.fitPoints(this.results.map((r) => r.lngLat), this.overviewPadding());
    this.renderSheet();
  }

  private showResultMarkers(list: CategoryPlace[], onPick: (p: CategoryPlace) => void) {
    this.map.setResultMarkers(
      list.map((r, i) => ({ lngLat: r.lngLat, label: String(i + 1), title: r.name })),
      (i) => onPick(list[i]),
    );
  }

  private renderResults(s: HTMLElement, list: CategoryPlace[], title: string, onClose: () => void, onPick: (p: CategoryPlace) => void) {
    s.append(this.sheetHead(title, onClose));
    if (this.resultsLoading) {
      s.append(h('p', { class: 'muted' }, this.tr('searching')));
      return;
    }
    if (!list.length) {
      s.append(h('p', { class: 'muted' }, this.tr('noResults')));
      return;
    }
    const ul = h('ol', { class: 'results' });
    list.forEach((p, i) => {
      const b = h(
        'button',
        { type: 'button' },
        h('span', { class: 'r-num' }, String(i + 1)),
        h('span', { class: 'r-body' }, h('span', { class: 's-name' }, p.name), h('span', { class: 's-sub' }, p.sub)),
        h('span', { class: 's-note' }, p.note ?? ''),
      );
      b.addEventListener('click', () => onPick(p));
      ul.append(h('li', {}, b));
    });
    s.append(ul);
  }

  private openPlace(p: Place, from: 'library' | null = null) {
    this.placeFrom = from;
    this.saveOpen = false;
    this.place = p;
    this.map.setDestination(p.pinId ? null : p.lngLat);
    this.map.flyTo(p.lngLat, Math.max(15, this.map.map.getZoom()));
    this.setView('place');
    void this.fillPlaceInfo(p, () => this.place === p && this.view === 'place');
    // A bare point (coordinates or a plus code, typed or from a link): what is there, under it.
    if (p.kind === 'coords' && (parseCoordinates(p.name) || parsePlusCode(p.name)))
      void this.search
        .reverse(p.lngLat)
        .then((named) => {
          if (!named || this.place !== p) return;
          // The name, and the area when it is a plain address (not a place's own line of details).
          const area = named.sub && !named.sub.includes(' · ') ? `, ${named.sub}` : '';
          p.sub = `${p.sub.split(' · ')[0]} · ${searchTexts(this.L).near(`${named.name}${area}`)}`;
          if (this.view === 'place') this.renderSheet();
        })
        .catch(() => {});
  }

  /** Details for a place found elsewhere (a category button) from the places around you. */
  private async fillPlaceInfo(p: Place, stillShown: () => boolean) {
    if (p.info || !p.placeId) return;
    const hit = await this.placesSvc.client.get(p.placeId).catch(() => null);
    if (!hit || !stillShown()) return;
    p.info = hitInfo(hit, this.L);
    this.renderSheet();
  }

  /** A place's icon on the map was tapped: its card (while driving, with Add as stop). */
  private async pickPlace(id: string) {
    if (this.view === 'pin') return;
    const hit = await this.placesSvc.client.get(id).catch(() => null);
    if (!hit) return;
    const p = hitToPlace(hit, this.L);
    if (this.view === 'nav') {
      const d = this.myPos ? haversine(this.myPos, p.lngLat) : 0;
      this.navPlace = { ...p, note: d ? formatDistance(d, this.settings.units) : undefined };
      this.navOverlay = 'place';
      this.renderSheet();
      return;
    }
    if (this.view === 'directions') return;
    this.results = [];
    this.el.q.value = p.name;
    this.el.qClear.hidden = false;
    this.openPlace(p);
  }

  /** What the places around you know about a place: kind, opening hours, address, phone, website. */
  private placeDetails(info: PlaceInfo | undefined, registered = false): HTMLElement | null {
    if (!info) return null;
    const row = (icon: string, content: Node | string, cls = '') => h('div', { class: `pd-row ${cls}` }, h('span', { class: 'pd-ico', html: icon }), h('span', { class: 'pd-text' }, content));
    const rows: HTMLElement[] = [];
    if (info.hours) rows.push(row(ICON.clock, info.hours.replace(/;\s*/g, '; ')));
    if (info.address) rows.push(row(ICON.pin, info.address));
    if (info.phone) rows.push(row(ICON.phone, h('a', { href: `tel:${info.phone.replace(/[^\d+]/g, '')}` }, info.phone)));
    if (info.website) {
      let label = info.website;
      try {
        const u = new URL(info.website);
        label = (u.hostname.replace(/^www\./, '') + u.pathname.replace(/\/$/, '')).slice(0, 48);
      } catch {
        /* shown as it is */
      }
      rows.push(row(ICON.globe, h('a', { href: info.website, target: '_blank', rel: 'noopener' }, label)));
    }
    if (info.cuisine) rows.push(row(ICON.food, info.cuisine.split(';').map((c) => c.trim().replace(/_/g, ' ')).filter(Boolean).join(', ')));
    // A registered place says who added it in the line under its name.
    if (registered) return rows.length ? h('div', { class: 'place-details' }, ...rows) : null;
    const src = info.source === 'om' ? 'Overture Maps and OpenStreetMap' : info.source === 'm' ? 'OpenStreetMap' : 'Overture Maps';
    return h('div', { class: 'place-details' }, ...rows, h('div', { class: 'pd-src' }, `From ${src}`));
  }

  private closePlace() {
    this.placeFrom = null;
    this.place = null;
    this.results = [];
    this.el.q.value = '';
    this.el.qClear.hidden = true;
    this.map.setDestination(null);
    this.setView('browse');
  }

  private renderPlace(s: HTMLElement, p: Place) {
    const saved = this.places.savedCopy(p);
    // A saved place keeps what Discover found about it, and your note and link.
    const disc = p.discover ?? saved?.discover;
    const fav = isSaved(p, this.places);
    const dist = this.myPos ? formatDistance(haversine(this.myPos, p.lngLat), this.settings.units) : '';
    const back = () => {
      if (this.placeFrom === 'library') {
        this.place = null;
        this.map.setDestination(null);
        return this.setView('library');
      }
      return this.results.length ? this.setView('results') : this.closePlace();
    };
    const head = this.sheetHead(p.name, back);
    if (p.info) head.prepend(h('span', { class: 'place-kind', html: placeSvg(p.info.group) }));
    else if (disc) head.prepend(h('span', { class: 'place-kind is-disc', style: `--dc:${CAT_COLOR[disc.cat]}`, html: CAT_ICON[disc.cat] }));
    // The address has its own line in the details.
    const sub = p.info?.address ? p.sub.replace(` · ${p.info.address}`, '') : p.sub;
    s.append(head, h('p', { class: 'place-sub' }, [sub, dist].filter(Boolean).join(' · ')));
    if (disc) {
      s.append(...discoverTop(disc, this.L));
      this.photoCredit(disc, p);
    }
    const bookKind = p.kind === 'coords' ? null : bookKindOf(disc?.cat, p.info?.group);
    const notes = saved ? savedNotes(saved, this.L) : null;
    if (notes) s.append(notes);
    const details = this.placeDetails(p.info, !!p.shared);
    if (details) s.append(details);
    if (p.shared && !ARTIFACT && !this.demo) this.registeredInfo(s, p);
    const dirBtn = h('button', { class: 'btn btn-primary', type: 'button', html: `${ICON.directions}<span>${this.tr('directions')}</span>` });
    dirBtn.addEventListener('click', () => this.openDirections(p));
    const go = h('button', { class: 'btn btn-ghost', type: 'button' }, this.tr('start'));
    go.addEventListener('click', () => this.quickStart(p));
    s.append(h('div', { class: 'sheet-row' }, dirBtn, go));
    const small = (icon: string, label: string, fn: () => void, pressed?: boolean) => {
      const b = h('button', { class: 'pill', type: 'button', html: `${icon}<span>${label}</span>`, 'aria-pressed': pressed == null ? null : String(pressed) });
      b.addEventListener('click', fn);
      return b;
    };
    if (!ARTIFACT && !this.demo) this.registeredBits(s, p, small);
    const pin = p.pinId ? this.pins.get(p.pinId) : undefined;
    if (pin) {
      // Your pin: its direction of travel, and moving or removing it.
      const turn = h('button', { class: 'pill', type: 'button', html: `${ICON.directions}<span>${this.tr('editHeading')}</span>` });
      turn.addEventListener('click', () => this.openPinMode({ kind: 'pin', id: pin.id }, pin.lngLat, pin.heading));
      s.append(
        h(
          'div',
          { class: 'pin-heading-row' },
          h('span', { class: `phr-arrow${pin.heading == null ? ' is-any' : ''}`, html: ARROW_SVG, style: pin.heading == null ? '' : `transform: rotate(${pin.heading}deg)` }),
          h('span', { class: 'phr-text' }, h('strong', {}, this.tr('heading')), h('span', {}, pin.heading == null ? this.tr('anyDirection') : headingText(pin.heading, this.L))),
          turn,
        ),
      );
      s.append(
        h(
          'div',
          { class: 'pills' },
          small(ICON.pin, this.tr('movePin'), () => this.openPinMode({ kind: 'pin', id: pin.id }, pin.lngLat, pin.heading)),
          small(ICON.trash, this.tr('removePin'), () => {
            this.pins.remove(pin.id);
            toast(this.tr('pinRemoved'));
            this.closePlace();
          }),
        ),
      );
    }
    const saveBtn = small(fav ? ICON.starFill : ICON.star, fav ? this.tr('saved') : this.tr('save'), () => {
      this.saveOpen = !this.saveOpen;
      this.renderSheet();
    }, fav);
    saveBtn.id = 'place-save';
    saveBtn.setAttribute('aria-expanded', String(this.saveOpen));
    s.append(
      h(
        'div',
        { class: 'pills' },
        saveBtn,
        small(ICON.home, this.tr('setHome'), () => {
          this.places.setHome(p);
          toast(`${this.tr('home')}: ${p.name}`);
        }),
        small(ICON.work, this.tr('setWork'), () => {
          this.places.setWork(p);
          toast(`${this.tr('work')}: ${p.name}`);
        }),
        small(ICON.copy, this.tr('copy'), () => {
          const txt = `${p.lngLat[1].toFixed(6)}, ${p.lngLat[0].toFixed(6)}`;
          navigator.clipboard?.writeText(txt).then(
            () => toast(this.tr('copied')),
            () => toast(txt),
          );
        }),
      ),
      ...[
        this.saveOpen ? savePanel({ ...p, ...(disc && !p.discover ? { discover: disc } : {}) }, this.places, this.L, () => this.renderSheet(), (m) => toast(m, 2200)) : null,
        // A hotel's rooms or an attraction's tickets, on the travel sites.
        bookKind ? bookRow(bookKind, p.name, disc?.area, this.L) : null,
        // What people post about it: TikTok, Instagram, Facebook, Google Maps.
        disc || (p.info && p.kind !== 'coords') || p.shared ? lookUpRow(p.name, disc?.area, p.lngLat, this.L) : null,
        disc ? discoverSources(disc, this.L) : null,
      ].filter((x): x is HTMLElement => !!x),
      h('p', { class: 'coords' }, `${p.lngLat[1].toFixed(5)}, ${p.lngLat[0].toFixed(5)}`),
    );
  }

  /** Who took the photo and its licence, looked up once the place page shows it. */
  private photoCredit(d: DiscoverPlace, p: Place) {
    const ph = d.photo;
    if (!ph?.file || ph.credit) return;
    ph.credit = '…';
    void fetchPhotoCredit(ph.file, (...a) => fetch(...a))
      .then((c) => {
        ph.credit = c?.credit ?? 'Wikimedia Commons';
        if (c?.page) ph.page = c.page;
        if (this.view === 'place' && this.place === p) this.renderSheet();
      })
      .catch(() => (ph.credit = 'Wikimedia Commons'));
  }

  /* ================================================================ the Places tab */

  private openLibrary(tab?: 'saved' | 'discover') {
    if (tab) this.lib.tab = tab;
    if (ARTIFACT) this.lib.tab = 'saved';
    this.place = null;
    this.placeFrom = null;
    this.map.setDestination(null);
    this.setView('library');
  }

  private renderLibrarySheet(s: HTMLElement) {
    renderLibrary(s, this.lib, {
      L: this.L,
      units: this.settings.units,
      myPos: this.myPos,
      places: this.places,
      pins: this.pins.list().map(pinPlace),
      mine: this.myPlaces.list().map((mp) => sharedToPlace(mp, this.L, true)),
      noDiscover: ARTIFACT,
      head: (t, close, back) => this.sheetHead(t, close, back),
      rerender: () => this.renderSheet(),
      open: (p) => this.openPlace(p, 'library'),
      close: () => this.setView('browse'),
      runDiscover: (cat, force) => void this.runDiscover(cat, force),
      showGroup: (id) => this.showGroupOnMap(id),
      toast: (m) => toast(m, 2200),
    });
    // The markers for what the tab shows: Discover's places, or the group shown on the map.
    const lib = this.lib;
    if (lib.tab === 'discover' && !ARTIFACT) this.setPhotoMarks(lib.result && lib.result.cat === lib.cat ? lib.result.places.map(discoverToPlace) : []);
    else this.setPhotoMarks(lib.group && this.groupOnMap === lib.group ? this.places.items(lib.group) : []);
  }

  /** Photo markers for places (Discover's, or a saved group's); a tap opens the place. */
  private setPhotoMarks(list: Place[]) {
    const sig = list.map((p) => `${p.name}@${p.lngLat.join(',')}`).join('|');
    if (sig === this.photoSig) return;
    this.photoSig = sig;
    this.map.setPhotoMarkers(
      list.map((p) => {
        const d = p.discover;
        return { lngLat: p.lngLat, photo: d?.photo?.url, icon: d ? CAT_ICON[d.cat] : LIB_ICON.bookmark, color: d ? CAT_COLOR[d.cat] : '#7c3aed', title: p.name };
      }),
      (i) => this.openPlace(list[i], 'library'),
    );
  }

  /** A saved group's places on the map, all in view. */
  private showGroupOnMap(id: string) {
    const items = this.places.items(id);
    if (!items.length) return;
    this.groupOnMap = id;
    this.renderSheet();
    this.map.fitPoints(
      items.map((p) => p.lngLat),
      this.markerPadding(),
    );
  }

  /**
   * Discover: the places of one kind around the map centre, from the free sources, asked when
   * the button is tapped (an answer from the last 15 minutes for the same area is shown at once;
   * Refresh asks again).
   */
  private async runDiscover(cat: DiscoverCat, force: boolean) {
    const m = this.map.map;
    const c = m.getCenter();
    const center: LngLat = [c.lng, c.lat];
    const b = m.getBounds();
    const view = haversine(center, [b.getEast(), b.getNorth()]);
    const radius = radiusFor(cat, view);
    const lib = this.lib;
    lib.cat = cat;
    lib.error = '';
    this.discoverCtrl?.abort();
    const hit = force ? null : this.discoverSvc.cached(cat, center, radius, this.L);
    if (hit) {
      lib.result = hit;
      lib.loading = false;
      this.renderSheet();
      return;
    }
    const ctrl = new AbortController();
    this.discoverCtrl = ctrl;
    lib.loading = true;
    if (lib.result?.cat !== cat) lib.result = null;
    this.renderSheet();
    try {
      const r = await this.discoverSvc.discover(cat, center, radius, this.L, force, ctrl.signal);
      if (ctrl.signal.aborted) return;
      lib.result = r;
      lib.error = r.places.length || r.used.length ? '' : discoverWords(this.L).partial(r.failed.map((k) => k).join(', '));
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      lib.error = (err as Error).message;
    } finally {
      if (this.discoverCtrl === ctrl) {
        lib.loading = false;
        this.discoverCtrl = null;
      }
    }
    if (this.view !== 'library' || lib.cat !== cat) return;
    this.renderSheet();
    const pts = lib.result?.places.map((p) => p.lngLat) ?? [];
    if (pts.length) this.map.fitPoints(pts, this.markerPadding());
  }

  /** Room around photo markers when fitting them in view (they stand 50 px above their spot). */
  private markerPadding() {
    const pad = this.overviewPadding();
    return { ...pad, top: pad.top + 52, left: pad.left + 10, right: pad.right + 10 };
  }

  /** Without internet: the places of that kind on this phone (no photos). */
  private async localDiscover(cat: DiscoverCat, center: LngLat, radius: number, lang: string): Promise<DiscoverPlace[]> {
    const map: Record<DiscoverCat, PlaceCategory> = { attractions: 'attraction', hotels: 'hotel', food: 'food', resorts: 'resort', themeparks: 'themepark', malls: 'mall' };
    const hits = await this.placesSvc.client.near([center], radius, map[cat], 60);
    return hits.map((hit) => {
      const info = hitInfo(hit, lang);
      const at: LngLat = [hit.lon, hit.lat];
      return {
        id: `local:${hit.id}`,
        name: hit.name,
        lngLat: at,
        cat,
        kind: info.label,
        address: info.address,
        phone: info.phone,
        website: info.website,
        hours: info.hours,
        cuisine: info.cuisine,
        social: {},
        sources: [{ kind: 'osm' as const, url: `https://www.openstreetmap.org/?mlat=${hit.lat.toFixed(6)}&mlon=${hit.lon.toFixed(6)}#map=18/${hit.lat.toFixed(5)}/${hit.lon.toFixed(5)}`, label: 'OpenStreetMap' }],
        score: hit.rank,
        ...(info.brand ? { chain: true } : {}),
      };
    });
  }

  private async pickOnMap(p: LngLat) {
    if (this.view === 'nav' || this.view === 'myplace') return;
    if (this.view === 'pin') {
      // Placing a pin: bring the spot under the crosshair.
      const at = this.map.map.project(p);
      const pt = this.pinPoint();
      this.map.map.panBy([at.x - pt.x, at.y - pt.y], { duration: 300 });
      return;
    }
    const pin: Place = { name: `${p[1].toFixed(5)}, ${p[0].toFixed(5)}`, sub: this.tr('droppedPin'), lngLat: p };
    if (this.view === 'directions') {
      this.trip.destination = pin;
      this.renderDirEditor();
      this.computeRoutes();
    } else {
      // A long-press drops one of your pins, kept on the map until you remove it.
      this.openPlace(pinPlace(this.dropPin(p)));
      return;
    }
    const named = await this.search.reverse(p);
    if (!named) return;
    const better = { ...named, lngLat: p };
    if (this.trip.destination?.lngLat === p) {
      this.trip.destination = better;
      if (this.view === 'directions') this.renderDirEditor();
    }
  }

  /* ================================================================ pins */

  private renderPins() {
    if (!this.pinsLayer) return;
    const editing = this.view === 'pin' && this.pinEdit?.target.kind === 'pin' ? this.pinEdit.target.id : null;
    this.pinsLayer.render(editing ? this.pins.pins.filter((p) => p.id !== editing) : this.pins.pins, {
      draggable: this.view === 'browse' || this.view === 'place' || this.view === 'results',
      selected: this.view === 'place' ? (this.place?.pinId ?? null) : null,
    });
  }

  /** A tap on one of your pins: its card, or in the directions, the destination. */
  private openPin(id: string) {
    const pin = this.pins.get(id);
    if (!pin || this.view === 'nav' || this.view === 'pin') return;
    if (this.view === 'directions') {
      this.trip.destination = pinPlace(pin);
      this.renderDirEditor();
      this.computeRoutes();
      return;
    }
    this.openPlace(pinPlace(pin));
  }

  /** A new pin, named once the address there is known. */
  private dropPin(at: LngLat, heading: number | null = null, known: { name: string; sub: string } | null = null): Pin {
    const pin = this.pins.add(at, known?.name ?? this.tr('droppedPin'), known?.sub ?? `${at[1].toFixed(5)}, ${at[0].toFixed(5)}`, heading);
    if (!known) void this.namePin(pin.id);
    return pin;
  }

  private async namePin(id: string) {
    const pin = this.pins.get(id);
    if (!pin) return;
    const [lng, lat] = pin.lngLat;
    const named = await this.search.reverse([lng, lat]).catch(() => null);
    const now = this.pins.get(id);
    if (!named || !now || now.lngLat[0] !== lng || now.lngLat[1] !== lat) return;
    this.pins.update(id, { name: named.name, sub: named.sub });
    this.refreshPinCard(id);
  }

  private refreshPinCard(id: string) {
    const pin = this.pins.get(id);
    if (!pin || this.place?.pinId !== id) return;
    this.place = pinPlace(pin);
    if (this.view === 'place') this.renderSheet();
  }

  /** Dragged to a new spot: what is there now. */
  private async movePin(id: string, at: LngLat) {
    this.pins.update(id, { lngLat: at, name: this.tr('droppedPin'), sub: `${at[1].toFixed(5)}, ${at[0].toFixed(5)}` });
    this.refreshPinCard(id);
    await this.namePin(id);
  }

  /** The crosshair's spot on the map: the middle of what the pin sheet leaves free. */
  private pinPoint(): { x: number; y: number } {
    const box = this.el.map.getBoundingClientRect();
    const sheet = this.el.sheet.hidden ? null : this.el.sheet.getBoundingClientRect();
    if (sheet && this.wide()) {
      const left = Math.max(0, sheet.right - box.left);
      return { x: left + (box.width - left) / 2, y: box.height / 2 };
    }
    const free = sheet ? Math.max(120, Math.min(box.height, sheet.top - box.top)) : box.height;
    return { x: box.width / 2, y: Math.max(70, free / 2 + 16) };
  }

  private placeCross() {
    const pt = this.pinPoint();
    const map = this.el.map.getBoundingClientRect();
    const app = this.el.app.getBoundingClientRect();
    this.el.pinCross.style.left = `${map.left - app.left + pt.x}px`;
    this.el.pinCross.style.top = `${map.top - app.top + pt.y}px`;
  }

  /** The point under the crosshair. */
  private pinAt(): LngLat {
    const pt = this.pinPoint();
    const ll = this.map.map.unproject([pt.x, pt.y]);
    return [ll.lng, ll.lat];
  }

  /** The crosshair: the pin, and a ring around it to turn the direction of travel. */
  private buildPinCross() {
    const ring = h('div', { class: 'pc-ring', role: 'slider', tabindex: '0', 'aria-label': this.tr('heading'), 'aria-valuemin': '0', 'aria-valuemax': '359' });
    ring.innerHTML =
      '<svg viewBox="-80 -80 160 160" aria-hidden="true"><circle class="pc-band" r="60"/><circle class="pc-line" r="60"/>' +
      '<g class="pc-handle"><circle class="pc-knob" cy="-60" r="15"/><path class="pc-tip" d="M0 -72 L8.5 -54 L0 -58.5 L-8.5 -54 Z"/></g></svg>';
    this.el.pinCross.append(ring, h('div', { class: 'pc-pin', html: USER_PIN_SVG }), h('div', { class: 'pc-dot' }));
    const angleAt = (ev: PointerEvent) => {
      const r = ring.getBoundingClientRect();
      const a = (Math.atan2(ev.clientX - (r.left + r.width / 2), r.top + r.height / 2 - ev.clientY) * 180) / Math.PI;
      return a + this.map.map.getBearing();
    };
    let dragging = false;
    const band = ring.querySelector('svg')!;
    band.addEventListener('pointerdown', (ev) => {
      if (!this.pinEdit || this.pinEdit.heading == null) return;
      dragging = true;
      band.setPointerCapture(ev.pointerId);
      this.setPinHeading(angleAt(ev));
      ev.preventDefault();
      ev.stopPropagation();
    });
    band.addEventListener('pointermove', (ev) => dragging && this.setPinHeading(angleAt(ev)));
    const end = () => (dragging = false);
    band.addEventListener('pointerup', end);
    band.addEventListener('pointercancel', end);
    ring.addEventListener('keydown', (ev) => {
      const st = this.pinEdit;
      if (!st) return;
      const step = ev.shiftKey ? 15 : 5;
      if (ev.key === 'ArrowLeft' || ev.key === 'ArrowDown') this.setPinHeading((st.heading ?? this.map.map.getBearing()) - step);
      else if (ev.key === 'ArrowRight' || ev.key === 'ArrowUp') this.setPinHeading((st.heading ?? this.map.map.getBearing()) + step);
      else return;
      ev.preventDefault();
    });
  }

  /**
   * Places a pin with the crosshair: a new one, one of yours (to move it or set its direction), or
   * a point for the directions. The map moves under the crosshair; the sheet offers the direction
   * of travel along the road there (both ways), any direction, or turning it by hand.
   */
  private openPinMode(target: PinTarget, start: LngLat | null, heading: number | null) {
    if (this.view === 'nav') return;
    this.pinEdit = { target, heading: heading == null ? null : normHeading(heading), roads: [], address: null, back: this.view === 'pin' ? 'browse' : this.view, backPlace: this.place, seq: 0 };
    this.setView('pin');
    this.placeCross();
    const m = this.map.map;
    const pt = this.pinPoint();
    if (start) {
      m.jumpTo({ center: start, zoom: Math.max(m.getZoom(), 17) });
      const at = m.project(start);
      m.panBy([at.x - pt.x, at.y - pt.y], { duration: 0 });
    } else if (m.getZoom() < 15) {
      m.easeTo({ zoom: 16, around: m.unproject([pt.x, pt.y]), duration: 400 });
    }
    this.paintPinArrow();
    this.pinSettled();
  }

  private pinMoving() {
    this.paintPinArrow();
    if (this.pinUi && this.pinEdit && !this.pinEdit.address) {
      const at = this.pinAt();
      this.pinUi.addr.textContent = `${at[1].toFixed(5)}, ${at[0].toFixed(5)}`;
    }
    if (this.pinEdit) this.pinEdit.address = null;
  }

  /** The map has stopped: the roads under the crosshair, and (a moment later) what is there. */
  private pinSettled() {
    const st = this.pinEdit;
    if (!st) return;
    const seq = ++st.seq;
    this.refreshPinBar();
    // The roads are read from the map's drawing: once it has drawn the spot.
    const roads = () => {
      if (!this.pinEdit || this.pinEdit.seq !== seq) return;
      this.pinEdit.roads = this.map.roadDirections(this.pinPoint());
      this.refreshPinBar();
    };
    this.map.map.once('idle', roads);
    window.setTimeout(roads, 700);
    const at = this.pinAt();
    clearTimeout(this.pinTimer);
    this.pinTimer = window.setTimeout(async () => {
      const named = await this.search.reverse(at).catch(() => null);
      if (!this.pinEdit || this.pinEdit.seq !== seq) return;
      this.pinEdit.address = named ? { ...named, lngLat: at } : null;
      this.refreshPinBar();
    }, 450);
  }

  private setPinHeading(hd: number | null) {
    if (!this.pinEdit) return;
    this.pinEdit.heading = hd == null ? null : normHeading(hd);
    this.paintPinArrow();
    this.refreshPinBar();
  }

  private paintPinArrow() {
    const st = this.pinEdit;
    const cross = this.el.pinCross;
    const on = st?.heading != null;
    cross.classList.toggle('has-heading', on);
    const ring = cross.querySelector('.pc-ring');
    if (on && st) {
      cross.style.setProperty('--pin-rot', `${st.heading! - this.map.map.getBearing()}deg`);
      ring?.setAttribute('aria-valuenow', String(st.heading));
      ring?.setAttribute('aria-valuetext', headingText(st.heading!, this.L));
    } else {
      ring?.removeAttribute('aria-valuenow');
      ring?.setAttribute('aria-valuetext', this.tr('anyDirection'));
    }
  }

  private renderPinBar(s: HTMLElement) {
    const st = this.pinEdit!;
    const tgt = st.target;
    const pw = placeWords(this.L);
    const title = tgt.kind === 'new' ? this.tr('pinNew') : tgt.kind === 'pin' ? this.tr('movePin') : tgt.kind === 'myplace' ? pw.movePin : this.tr('chooseOnMap');
    s.append(this.sheetHead(title, () => this.closePinMode(false)));
    const addr = h('p', { class: 'pin-addr', 'aria-live': 'polite' });
    const chips = h('div', { class: 'pills pin-headings', role: 'group', 'aria-label': this.tr('heading') });
    const readout = h('p', { class: 'pin-readout' });
    const confirm =
      tgt.kind === 'new'
        ? this.tr('placePin')
        : tgt.kind === 'pin'
          ? this.tr('savePin')
          : tgt.kind === 'myplace'
            ? pw.useSpot
            : tgt.field === 'origin'
            ? this.tr('setStart')
            : tgt.field === 'destination'
              ? this.tr('setDest')
              : this.tr('setStop', { n: String(tgt.field + 1) });
    const ok = h('button', { class: 'btn btn-primary', type: 'button', id: 'pin-confirm', html: `${ICON.pin}<span>${confirm}</span>` });
    ok.addEventListener('click', () => this.closePinMode(true));
    const cancel = h('button', { class: 'btn btn-ghost', type: 'button' }, this.tr('cancel'));
    cancel.addEventListener('click', () => this.closePinMode(false));
    s.append(h('p', { class: 'pin-hint' }, this.tr('pinHint')), addr, h('div', { class: 'pin-hd-label' }, this.tr('heading')), chips, readout, h('div', { class: 'sheet-row' }, ok, cancel));
    this.pinUi = { addr, chips, readout };
    this.refreshPinBar();
  }

  private refreshPinBar() {
    const st = this.pinEdit;
    const ui = this.pinUi;
    if (!st || !ui || this.view !== 'pin') return;
    const at = this.pinAt();
    const coords = `${at[1].toFixed(5)}, ${at[0].toFixed(5)}`;
    ui.addr.textContent = st.address ? `${st.address.name} · ${coords}` : coords;
    ui.chips.innerHTML = '';
    const bearingNow = this.map.map.getBearing();
    const chip = (label: string, pressed: boolean, fn: () => void, arrow: number | null, cls = '') => {
      const b = h('button', {
        class: `pill toggle-pill ${cls}`.trim(),
        type: 'button',
        'aria-pressed': String(pressed),
        html: (arrow == null ? '' : `<span class="ph-chip-arrow" style="transform: rotate(${arrow - bearingNow}deg)">${ARROW_SVG}</span>`) + `<span>${escapeHtml(label)}</span>`,
      });
      b.addEventListener('click', fn);
      ui.chips.append(b);
    };
    chip(this.tr('anyDirection'), st.heading == null, () => this.setPinHeading(null), null);
    let onRoad = false;
    for (const r of st.roads) {
      const match = st.heading != null && Math.abs(angleDiff(st.heading, r.bearing)) < 4;
      onRoad ||= match;
      chip(`${compass(r.bearing, this.L)}${r.name ? ` · ${r.name}` : ''}`, match, () => this.setPinHeading(r.bearing), r.bearing, 'is-road');
    }
    chip(
      this.tr('turnByHand'),
      st.heading != null && !onRoad,
      () => {
        if (this.pinEdit?.heading == null) this.setPinHeading(this.map.map.getBearing());
        (this.el.pinCross.querySelector('.pc-ring') as HTMLElement | null)?.focus();
      },
      null,
    );
    ui.readout.textContent = st.heading == null ? '' : `${this.tr('headingTo', { dir: headingText(st.heading, this.L) })}. ${this.tr('headingHint')}.`;
  }

  /** Done (or cancelled): the pin, the pin moved, or the point in the directions. */
  private closePinMode(confirm: boolean) {
    const st = this.pinEdit;
    if (!st) return;
    const at = this.pinAt();
    clearTimeout(this.pinTimer);
    this.pinEdit = null;
    this.pinUi = null;
    if (!confirm) {
      if (st.back === 'place' && st.backPlace) {
        this.place = st.backPlace.pinId && this.pins.get(st.backPlace.pinId) ? pinPlace(this.pins.get(st.backPlace.pinId)!) : st.backPlace;
        this.setView('place');
      } else this.setView(st.back);
      if (st.back === 'directions') this.renderDirEditor();
      return;
    }
    const coords = `${at[1].toFixed(5)}, ${at[0].toFixed(5)}`;
    const known = st.address ? { name: st.address.name, sub: st.address.sub } : null;
    const tgt = st.target;
    if (tgt.kind === 'new') {
      this.openPlace(pinPlace(this.dropPin(at, st.heading, known)));
    } else if (tgt.kind === 'pin') {
      const before = this.pins.get(tgt.id);
      const moved = !!before && haversine(before.lngLat, at) > 3;
      this.pins.update(tgt.id, { heading: st.heading, ...(moved ? { lngLat: at, ...(known ?? { name: this.tr('droppedPin'), sub: coords }) } : {}) });
      if (moved && !known) void this.namePin(tgt.id);
      const pin = this.pins.get(tgt.id);
      if (pin) this.openPlace(pinPlace(pin));
      else this.setView('browse');
    } else if (tgt.kind === 'myplace') {
      // The place being registered: its new spot and direction, back in the form.
      const d = this.placeDraft;
      if (!d) return this.setView('browse');
      d.lngLat = at;
      d.heading = st.heading;
      d.where = known ? `${known.name} · ${coords}` : coords;
      this.setView('myplace');
      this.map.setDestination(at);
    } else {
      const place: Place = { name: known?.name ?? coords, sub: known?.sub ?? this.tr('droppedPin'), lngLat: at, ...(st.heading != null ? { bearing: st.heading } : {}) };
      const set = (p: Place) => {
        if (tgt.field === 'origin') this.trip.origin = p;
        else if (tgt.field === 'destination') this.trip.destination = p;
        else this.trip.stops[tgt.field] = p;
      };
      set(place);
      this.setView('directions');
      this.renderDirEditor();
      this.computeRoutes();
      // Named once the address there is known (the route stays as it is).
      if (!known)
        void this.search
          .reverse(at)
          .then((named) => {
            const now = tgt.field === 'origin' ? this.trip.origin : tgt.field === 'destination' ? this.trip.destination : this.trip.stops[tgt.field];
            if (!named || now !== place) return;
            set({ ...place, name: named.name, sub: named.sub });
            if (this.view === 'directions') this.renderDirEditor();
          })
          .catch(() => {});
    }
  }

  /* ================================================================ my places */

  /** Why Public cannot be picked now (null: it can). */
  private publicBlocked(): string | null {
    const w = placeWords(this.L);
    if (!this.placesApi) return w.publicNeedsService;
    if (!this.myPlaces.canShare) return w.publicNeedsAccount;
    return null;
  }

  /** The registered place a card shows, as the stores have it now. */
  private sharedOf(p: Place): SharedPlace | undefined {
    const ref = p.shared;
    if (!ref) return undefined;
    if (ref.link) return this.linkPlace?.id === ref.id ? this.linkPlace : undefined;
    return ref.own ? this.myPlaces.get(ref.id) : this.publicPlaces.get(ref.id);
  }

  private openShared(sp: SharedPlace, own: boolean, link = false) {
    const p = sharedToPlace(sp, this.L, own, link);
    if (this.view === 'nav') {
      const d = this.myPos ? haversine(this.myPos, p.lngLat) : 0;
      this.navPlace = { ...p, note: d ? formatDistance(d, this.settings.units) : undefined };
      this.navOverlay = 'place';
      this.renderSheet();
      return;
    }
    if (this.view === 'directions' || this.view === 'pin' || this.view === 'myplace') return;
    this.results = [];
    this.el.q.value = p.name;
    this.el.qClear.hidden = false;
    this.openPlace(p);
  }

  /** A registered place was tapped on the map. */
  private pickRegistered(id: string, own: boolean) {
    const sp = own ? this.myPlaces.get(id) : this.publicPlaces.get(id);
    if (sp) this.openShared(sp, own);
  }

  /** The form for a new place, from a place's card (its details as a start) or a spot. */
  private registerPlace(from: Place, copy?: SharedPlace) {
    const pin = from.pinId ? this.pins.get(from.pinId) : undefined;
    const info = from.info;
    const coords = `${from.lngLat[1].toFixed(5)}, ${from.lngLat[0].toFixed(5)}`;
    // A pin is named after the address there, not the place: the name is for you to give.
    const draft: PlaceDraft = {
      id: null,
      ...(pin ? { fromPin: pin.id } : {}),
      name: copy?.name ?? (pin || parseCoordinates(from.name) ? '' : from.name),
      category: copy?.category ?? (info?.group && info.group !== 'locality' ? info.group : 'other'),
      note: copy?.note ?? '',
      phone: copy?.phone ?? info?.phone ?? '',
      website: copy?.website ?? info?.website ?? '',
      lngLat: from.lngLat,
      heading: copy ? copy.heading : (from.bearing ?? pin?.heading ?? null),
      visibility: 'private',
      where: pin && pin.name !== this.tr('droppedPin') ? `${pin.name} · ${coords}` : coords,
    };
    this.openPlaceForm(draft);
    if (!copy)
      void this.search
        .reverse(from.lngLat)
        .then((named) => {
          if (!named || this.placeDraft !== draft || draft.where !== coords || named.shared) return;
          draft.where = `${named.name} · ${coords}`;
          if (this.view === 'myplace') this.renderSheet();
        })
        .catch(() => {});
  }

  private editMyPlace(id: string) {
    const p = this.myPlaces.get(id);
    if (!p) return;
    this.openPlaceForm({
      id,
      name: p.name,
      category: p.category,
      note: p.note,
      phone: p.phone,
      website: p.website,
      lngLat: p.lngLat,
      heading: p.heading,
      visibility: p.visibility,
      where: `${p.lngLat[1].toFixed(5)}, ${p.lngLat[0].toFixed(5)}`,
    });
  }

  private openPlaceForm(d: PlaceDraft) {
    if (this.view === 'nav') return;
    this.placeDraft = d;
    this.setView('myplace');
    this.map.setDestination(d.lngLat);
    this.map.flyTo(d.lngLat, Math.max(16, this.map.map.getZoom()));
  }

  private renderPlaceForm(s: HTMLElement) {
    const d = this.placeDraft!;
    const w = placeWords(this.L);
    const was = d.id ? this.myPlaces.get(d.id) : undefined;
    s.append(this.sheetHead(d.id ? w.editPlace : w.addPlace, () => this.closePlaceForm()));
    s.append(
      placeForm({
        lang: this.L,
        draft: d,
        publicBlocked: was?.visibility === 'public' ? null : this.publicBlocked(),
        onMove: () => this.openPinMode({ kind: 'myplace' }, d.lngLat, d.heading),
        onSave: () => this.savePlaceDraft(),
        onCancel: () => this.closePlaceForm(),
        onDelete: d.id ? () => this.deleteMyPlace(d.id!) : undefined,
      }),
    );
  }

  /** Back to the card the form was opened from (or the map). */
  private closePlaceForm() {
    this.placeDraft = null;
    if (this.place) {
      const sp = this.sharedOf(this.place);
      if (this.place.shared && !sp && !this.place.shared.link) return this.closePlace();
      if (sp && this.place.shared) this.place = sharedToPlace(sp, this.L, this.place.shared.own, this.place.shared.link);
      this.map.setDestination(this.place.pinId ? null : this.place.lngLat);
      this.setView('place');
    } else this.closePlace();
  }

  private savePlaceDraft() {
    const d = this.placeDraft;
    if (!d) return;
    const w = placeWords(this.L);
    const fields = { name: d.name, category: d.category, note: d.note, phone: d.phone, website: d.website, lngLat: d.lngLat, heading: d.heading, visibility: d.visibility };
    const saved = d.id ? this.myPlaces.update(d.id, fields) : this.myPlaces.add(fields);
    if (!saved) return;
    if (d.fromPin) this.pins.remove(d.fromPin);
    if (this.linkPlace && this.place?.shared?.link) this.linkPlace = null;
    this.placeDraft = null;
    toast(this.myPlaces.canShare ? w.saved : `${w.saved}. ${w.savedHere}`, 3000);
    const p = sharedToPlace(saved, this.L, true);
    this.results = [];
    this.el.q.value = p.name;
    this.el.qClear.hidden = false;
    this.openPlace(p);
  }

  private deleteMyPlace(id: string) {
    this.myPlaces.remove(id);
    this.placeDraft = null;
    toast(placeWords(this.L).deleted);
    this.closePlace();
  }

  /** A link to the place: by its id when it is public on the service, else with its details. */
  private async sharePlace(sp: SharedPlace, byId: boolean) {
    const w = placeWords(this.L);
    const base = NATIVE ? WEB_APP_URL : location.origin + location.pathname;
    if (!base) return toast(w.placeGone);
    const url = placeLink(base, sp, byId);
    const nav = navigator as Navigator & { share?: (d: ShareData) => Promise<void> };
    if (nav.share && !NATIVE) {
      try {
        await nav.share({ title: sp.name, text: w.shareText(sp.name), url });
        return;
      } catch (e) {
        if ((e as Error).name === 'AbortError') return;
      }
    }
    navigator.clipboard?.writeText(url).then(
      () => toast(w.linkCopied),
      () => toast(url, 8000),
    );
  }

  private async reportPlace(id: string, reason: string) {
    const w = placeWords(this.L);
    if (!this.placesApi || !this.myPlaces.canShare) return toast(w.needAccountToReport, 4000);
    try {
      await this.placesApi.report(id, reason);
      toast(w.reported, 5000);
    } catch (e) {
      toast((e as Error).message, 5000);
    }
  }

  /** A place link (?sp= or ?place=) the app was opened with: its card. */
  private async openPlaceLink(l: NonNullable<ReturnType<typeof parsePlaceLink>>) {
    try {
      const q = new URLSearchParams(location.search);
      for (const k of PLACE_LINK_PARAMS) q.delete(k);
      const rest = q.toString();
      history.replaceState(null, '', location.pathname + (rest ? `?${rest}` : '') + location.hash);
    } catch {
      /* address bar unchanged */
    }
    const w = placeWords(this.L);
    if (l.kind === 'inline') {
      this.linkPlace = l.place;
      this.openShared(l.place, false, true);
      return;
    }
    const mine = this.myPlaces.get(l.id);
    if (mine) return this.openShared(mine, true);
    const got = this.placesApi ? await this.placesApi.get(l.id).catch(() => null) : null;
    if (!got) return toast(w.placeGone, 5000);
    this.publicPlaces.put(got);
    this.openShared(got, !!this.myPlaces.owner && got.owner === this.myPlaces.owner);
  }

  /** A registered place's note, and where it stands (from a link, not uploaded, hidden after reports). */
  private registeredInfo(s: HTMLElement, p: Place) {
    const w = placeWords(this.L);
    const ref = p.shared!;
    if (ref.note) s.append(h('p', { class: 'place-note' }, ref.note));
    if (ref.link) s.append(h('p', { class: 'place-by' }, w.fromLink));
    if (!ref.own) return;
    const local = this.myPlaces.get(ref.id);
    if (ref.hidden) s.append(h('p', { class: 'place-warn' }, w.hiddenByReports));
    else if (local && !local.synced && this.myPlaces.canShare) s.append(h('p', { class: 'place-by' }, w.notSynced));
  }

  /** What you can do with a place as a registered place: add it, change yours, share, report, compare with Google Maps. */
  private registeredBits(s: HTMLElement, p: Place, small: (icon: string, label: string, fn: () => void) => HTMLElement) {
    const w = placeWords(this.L);
    const ref = p.shared;
    const sp = this.sharedOf(p);
    const pills = h('div', { class: 'pills' });
    const google = h('a', { class: 'pill', href: googleMapsUrl(p.lngLat), target: '_blank', rel: 'noopener', html: `${ICON.map}<span>${escapeHtml(w.openGoogle)}</span>` });
    if (!ref) {
      pills.append(small(ICON.addPlace, w.addThisPlace, () => this.registerPlace(p)), google);
      s.append(pills);
      return;
    }
    if (ref.own && sp) {
      const local = this.myPlaces.get(sp.id);
      pills.append(
        small(ICON.edit, w.edit, () => this.editMyPlace(sp.id)),
        small(ICON.share, w.share, () => void this.sharePlace(sp, !!local?.remote)),
        google,
      );
    } else if (sp) {
      pills.append(small(ICON.addPlace, w.saveToMine, () => this.registerPlace(p, sp)));
      if (!ref.link) {
        pills.append(small(ICON.share, w.share, () => void this.sharePlace(sp, true)));
        const report = small(ICON.flag, w.report, () => {
          const box = h('div', { class: 'report-box', role: 'group', 'aria-label': w.reportReason }, h('p', {}, w.reportReason));
          const row = h('div', { class: 'pills' });
          for (const r of w.reasons)
            row.append(
              small('', r, () => {
                box.remove();
                void this.reportPlace(sp.id, r);
              }),
            );
          box.append(row);
          report.replaceWith(box);
        });
        pills.append(report);
      }
      pills.append(google);
    } else pills.append(google);
    s.append(pills);
  }

  /** Searching Google Maps for what was typed, under the results (when the site or you have a key). */
  private googleRow(q: string): HTMLElement | null {
    const key = googleKey(this.settings);
    if (!key || this.demo || ARTIFACT || !navigator.onLine) return null;
    const gw = googleWords(this.L);
    const b = h('button', { type: 'button', class: 's-google', html: `${ICON.search}<span>${escapeHtml(gw.searchFor(q))}</span>` });
    b.addEventListener('click', () => {
      this.el.suggest.hidden = true;
      openGooglePanel({ key, lang: this.L, query: q, near: this.near(), onDirections: (at) => this.directionsToSpot(at) });
    });
    return b;
  }

  /** Directions to a spot, named by the app's own search once it knows what is there. */
  private directionsToSpot(at: LngLat) {
    const place: Place = { name: `${at[1].toFixed(5)}, ${at[0].toFixed(5)}`, sub: this.tr('droppedPin'), lngLat: at };
    if (this.view === 'nav') return;
    this.openDirections(place);
    void this.search
      .reverse(at)
      .then((named) => {
        if (!named || this.trip.destination !== place) return;
        this.trip.destination = { ...named, lngLat: at };
        if (this.view === 'directions') this.renderDirEditor();
      })
      .catch(() => {});
  }

  /* ================================================================ directions */

  private openDirections(dest: Place | null) {
    if (dest) this.trip.destination = dest;
    this.showSteps = false;
    this.setView('directions');
    this.renderDirEditor();
    this.computeRoutes();
  }

  /* ================================================================ accounts */

  private whenSignedIn(fn: () => void) {
    if (this.signedIn) fn();
    else this.afterSignIn.push(fn);
  }

  /**
   * Start-up: the splash stays up while the saved session is checked (and at least long enough
   * to finish drawing), then either the app or the sign-in screen appears. The map loads behind.
   */
  async boot() {
    const t0 = performance.now();
    let user: User | null = null;
    try {
      user = await this.auth.current();
    } catch {
      user = null;
    }
    const left = SPLASH_MIN_MS - (performance.now() - t0);
    if (left > 0) await new Promise((r) => setTimeout(r, left));
    if (user) {
      hideSplash();
      return this.setUser(user, false);
    }
    const screen = this.authUi();
    const pending = screen.open();
    hideSplash();
    this.setUser(await pending, true);
  }

  /** The sign-in screen, with Google and Apple when the site's accounts have them. */
  private authUi(): AuthScreen {
    return (this.authScreen ??= new AuthScreen(this.auth, {
      allowGuest: !AUTH_REQUIRED,
      social: this.auth.socialUrl ? (p, remember) => this.startSocial(p, remember) : undefined,
    }));
  }

  /** Off to Google's or Apple's sign-in page (on a phone, in the browser, coming back by the app's link). */
  private async startSocial(p: SocialProvider, remember: boolean): Promise<string | null> {
    if (NATIVE) {
      const m = await import('./native/social');
      if (!m.canSignInWithBrowser()) throw new Error('Install the latest app to sign in with Google or Apple.');
      await m.openSignIn(this.auth.socialUrl!(p, m.AUTH_CALLBACK, remember));
      return 'Finish signing in in the browser. You come back here by yourself.';
    }
    location.assign(this.auth.socialUrl!(p, location.origin + location.pathname, remember));
    return null;
  }

  /** The Android app was opened by a link: the end of signing in with Google or Apple. */
  async onAppUrl(url: string) {
    // A place shared into the app, or another app's "show on a map" or "navigate there".
    const shared = sharedText(url);
    if (shared != null) {
      if (url === this.lastAppUrl.url && Date.now() - this.lastAppUrl.at < 5000) return;
      this.lastAppUrl = { url, at: Date.now() };
      this.whenSignedIn(() => void this.openSharedText(shared));
      return;
    }
    const m = await import('./native/social');
    if (!m.isAuthCallback(url) || !this.auth.completeSocial) return;
    void m.closeSignIn();
    // Opened cold by the link: wait for start-up to show the sign-in screen (or a saved session).
    for (let i = 0; i < 100 && !this.signedIn && !this.authScreen?.isOpen; i++) await new Promise((r) => setTimeout(r, 100));
    try {
      const u = await this.auth.completeSocial(url);
      if (this.authScreen?.isOpen) this.authScreen.finishSocial(u);
      else this.setUser(u, true);
    } catch (e) {
      if (this.authScreen?.isOpen) this.authScreen.socialFailed((e as Error).message);
      else toast((e as Error).message, 5000);
    }
  }

  /** While a Google Maps link is being looked up (Google Maps can take a few seconds): a note saying so. */
  private linkPending(q: string): Place | null {
    return findLink(q) ? { name: searchTexts(this.L).finding, sub: '', lngLat: [NaN, NaN] } : null;
  }

  /**
   * A place shared into the app (a Google Maps link, coordinates, an address): found as the search
   * box would find it (a short link followed, a named place's coordinates from its Google Maps
   * page), then its card, to go there. While navigating: Add as stop or Go here instead.
   */
  async openSharedText(text: string) {
    const box = this.el.q;
    const link = findLink(text);
    // What was shared, in the search box: a long message is just its link.
    box.value = (link ?? text).replace(/\s+/g, ' ').trim();
    this.el.qClear.hidden = false;
    let found: Place[];
    // Google Maps takes a few seconds to find a named place: say so while it does.
    let asking = false;
    const slow = link ? window.setTimeout(() => ((asking = true), toast(searchTexts(this.L).finding, 35_000)), 700) : 0;
    const done = () => {
      clearTimeout(slow);
      if (asking) hideToast();
    };
    try {
      found = await this.smart.search(text, this.near(), this.L);
    } catch (e) {
      done();
      toast((e as Error).message, 5000);
      return;
    }
    done();
    const places = found.filter((p) => Number.isFinite(p.lngLat[0]));
    if (!places.length) {
      const n = found[0];
      toast(n ? `${n.name}. ${n.sub}` : searchTexts(this.L).nothing(box.value), 6000);
      return;
    }
    if (places.length > 1 && this.view !== 'nav') {
      // Several places of that name, and no exact point: the list, to choose.
      box.focus();
      box.dispatchEvent(new Event('input'));
      return;
    }
    const p = places[0];
    box.value = p.name;
    if (this.view === 'nav') {
      this.navPlace = p;
      this.navOverlay = 'place';
      this.renderSheet();
      return;
    }
    this.openPlace(p);
  }

  private setUser(user: User | null, fresh: boolean) {
    this.user = user;
    this.places.useScope(user?.id ?? null);
    this.pins.useScope(user?.id ?? null);
    this.myPlaces.useScope(user?.id ?? null, user && this.auth.kind === 'supabase' && this.placesApi ? { owner: user.id, name: user.name } : null, this.placesApi);
    this.signedIn = true;
    if (fresh && user) toast(`Welcome, ${user.name.split(/\s+/)[0]}`, 2500);
    const todo = this.afterSignIn.splice(0);
    for (const fn of todo) fn();
    if (this.view === 'browse') this.renderSheet();
  }

  private async signOut(removeAccount = false) {
    if (this.view === 'nav') this.endNav();
    try {
      if (removeAccount && this.user && this.auth.deleteAccount) await this.auth.deleteAccount(this.user.email, '');
      else await this.auth.signOut();
    } catch (err) {
      toast((err as Error).message, 5000);
    }
    toast(removeAccount ? 'Account removed' : 'Signed out', 2500);
    this.user = null;
    this.signedIn = false;
    this.places.useScope(null);
    this.pins.useScope(null);
    this.myPlaces.useScope(null, null, this.placesApi);
    const screen = this.authUi();
    this.setUser(await screen.open(), true);
  }

  /** Ready-made KL drives: pick one and it plans the route, starts the simulator and the checklist. */
  private async pickTestDrive() {
    const d = await openDrives(KL_DRIVES, { offlineReady: this.offlineSw.available(), online: navigator.onLine });
    if (d) await this.runTestDrive(d);
  }

  private async runTestDrive(d: TestDrive) {
    const spec = parseTripLink(driveQuery(d));
    if (!spec) return;
    if (this.demo) this.leaveDemo();
    this.stopTest();
    if (this.view === 'nav') this.endNav();
    await this.openTripLink(spec, d);
  }

  /** The checklist starts with the simulator, once the route is planned. */
  private startTest(d: TestDrive) {
    const run = new TestRun(d, (id) => this.testCard.ticked(id));
    this.testRun = run;
    this.testCard.start(run);
    const route = this.engine.route;
    if (route) run.routePlanned(route.provider, route.distance);
  }

  private stopTest() {
    this.testRun = null;
    this.testCard.stop();
  }

  /** Settings a check depends on, with a button to turn them on during the drive. */
  private checkFix(id: CheckId): CheckFix | null {
    const st = this.settings;
    const apply = (change: Partial<Settings>) => {
      this.settings = { ...this.settings, ...change };
      saveSettings(this.settings);
      this.engine.laneMode = this.settings.laneAlerts;
      this.engine.tunnelAlerts = this.settings.tunnelAlerts;
      const cand = this.engine.junctions.find((c) => c.id === this.activeJ);
      if (cand && this.panel.visible) this.showJunction(cand, true);
      this.testCard.refresh();
    };
    if (id === 'lanes' && st.laneAlerts === 'off') return { label: 'Turn on the lane guide', run: () => apply({ laneAlerts: 'gps' }) };
    if ((id === 'tunnelSign' || id === 'dr') && !st.tunnelAlerts) return { label: 'Turn on tunnel alerts', run: () => apply({ tunnelAlerts: true }) };
    return null;
  }

  /** Plans the trip from a trip link (see src/trip/tripLink.ts) and starts the simulator if asked. */
  private async openTripLink(spec: TripLinkSpec, test?: TestDrive) {
    toast('Planning the trip from the link…', 4000);
    try {
      const pts = await resolveTrip(spec, {
        geocode: async (q, near) => {
          const r = await this.search.search(q, near, this.L);
          return r[0] ? { lngLat: r[0].lngLat, label: r[0].name } : null;
        },
        // Road points: Overpass online, the offline maps without a connection.
        roads: async (names, center, radius) => {
          const offline = () => this.offlineClient.roads(names, center, radius);
          const sw = this.offlineSw;
          if (sw.available() && (sw.mode() === 'always' || sw.mode() === 'local' || !navigator.onLine)) return offline();
          try {
            return await runOverpass(overpassList(this.settings), buildRoadQuery(names, center, radius));
          } catch (e) {
            if (!sw.available()) throw e;
            return offline();
          }
        },
        here: async () => this.myPos ?? (await currentPosition().catch(() => null)),
        near: this.myPos ?? lastPosition() ?? KL,
      });
      const place = (p: ResolvedPoint, sub: string): Place => ({ name: p.label, sub, lngLat: p.lngLat, bearing: p.bearing ?? undefined });
      const stops = pts.slice(1, -1);
      if (stops.length > MAX_STOPS) toast(`Only the first ${MAX_STOPS} stops are used.`, 4000);
      this.trip = {
        origin: spec.from.kind === 'here' ? null : place(pts[0], 'Trip start'),
        stops: stops.slice(0, MAX_STOPS).map((p, i) => place(p, `Stop ${i + 1}`)),
        destination: place(pts[pts.length - 1], 'Destination'),
      };
      if (spec.from.kind === 'here') this.myPos = pts[0].lngLat;
      // Avoid options from the link apply to this trip only.
      if (Object.keys(spec.avoid).length) this.settings = { ...this.settings, avoid: { ...this.settings.avoid, ...spec.avoid } };
      this.openDirections(null);
      if (spec.sim == null) return;
      const started = Date.now();
      const wait = window.setInterval(() => {
        if (this.routesLoading || Date.now() - started < 300) return;
        clearInterval(wait);
        if (!this.routes.length) return;
        this.settings = { ...this.settings, simSpeed: spec.sim! };
        this.startNav(true);
        if (test) this.startTest(test);
      }, 100);
    } catch (err) {
      const msg = isNetworkError(err) && !this.offlineSw.available() ? 'No connection. Download the offline maps in Settings to plan this without internet.' : (err as Error).message;
      toast(`Trip link: ${msg}`, 7000);
    }
  }

  private closeDirections() {
    this.routeAbort?.abort();
    this.routes = [];
    this.map.clearRoutes();
    if (this.demo && !ARTIFACT) return this.leaveDemo();
    if (this.trip.destination) {
      this.place = this.trip.destination;
      this.map.setDestination(this.place.lngLat);
      this.setView('place');
    } else {
      this.closePlace();
    }
  }

  private renderDirEditor() {
    const d = this.el.dir;
    d.innerHTML = '';
    const back = h('button', { class: 'mini', type: 'button', html: ICON.back, 'aria-label': this.tr('back') });
    back.addEventListener('click', () => this.closeDirections());
    const swap = h('button', { class: 'mini', type: 'button', html: ICON.swap, 'aria-label': 'Swap start and destination' });
    swap.addEventListener('click', () => {
      const pts = [this.trip.origin, ...this.trip.stops, this.trip.destination];
      pts.reverse();
      this.trip.origin = pts[0];
      this.trip.destination = pts[pts.length - 1];
      this.trip.stops = pts.slice(1, -1);
      this.renderDirEditor();
      this.computeRoutes();
    });
    const fields = h('div', { class: 'dir-fields' });
    const field = (
      id: string,
      key: 'origin' | 'destination' | number,
      value: Place | null,
      placeholder: string,
      marker: string,
      onPick: (p: Place | null) => void,
      onRemove?: () => void,
    ) => {
      const input = h('input', { id, type: 'text', autocomplete: 'off', placeholder, value: value?.name ?? '' }) as HTMLInputElement;
      const list = h('ul', { class: 'suggest', hidden: true });
      const row = h('div', { class: 'dir-field' }, h('span', { class: `dir-mark ${marker}`, 'aria-hidden': 'true' }), input);
      // The direction of travel there, when set (a pin's heading).
      if (value?.bearing != null)
        row.append(h('span', { class: 'dir-heading', role: 'img', title: headingText(value.bearing, this.L), 'aria-label': this.tr('headingTo', { dir: headingText(value.bearing, this.L) }), html: ARROW_SVG, style: `transform: rotate(${value.bearing}deg)` }));
      const onMap = h('button', { class: 'mini dir-onmap', type: 'button', html: ICON.pin, 'aria-label': this.tr('chooseOnMap'), title: this.tr('chooseOnMap') });
      onMap.addEventListener('click', () => this.openPinMode({ kind: 'field', field: key }, value?.lngLat ?? null, value?.bearing ?? null));
      row.append(onMap);
      if (onRemove) {
        const rm = h('button', { class: 'mini', type: 'button', html: ICON.close, 'aria-label': 'Remove stop' });
        rm.addEventListener('click', onRemove);
        row.append(rm);
      }
      attachSearch(input, list, {
        engine: this.searchProxy,
        near: () => this.near(),
        lang: () => this.L,
        decorate: (p) => this.withDistance(p),
        extra: () => (id === 'from' ? [{ name: this.tr('myLocation'), sub: 'GPS', lngLat: [NaN, 0] as LngLat }, ...this.savedSuggestions()] : this.savedSuggestions()),
        pending: (q) => this.linkPending(q),
        onPick: (p) => onPick(Number.isFinite(p.lngLat[0]) ? p : null),
      });
      fields.append(row, list);
      return input;
    };
    field('from', 'origin', this.trip.origin, this.tr('myLocation'), 'is-origin', (p) => {
      this.trip.origin = p;
      if (!p) (document.getElementById('from') as HTMLInputElement).value = '';
      this.computeRoutes();
    });
    this.trip.stops.forEach((st, i) => {
      field(`stop${i}`, i, st, `${this.tr('stop')} ${i + 1}`, 'is-stop', (p) => {
        this.trip.stops[i] = p;
        this.computeRoutes();
      }, () => {
        this.trip.stops.splice(i, 1);
        this.renderDirEditor();
        this.computeRoutes();
      });
    });
    field('to', 'destination', this.trip.destination, this.tr('search'), 'is-dest', (p) => {
      this.trip.destination = p;
      this.computeRoutes();
    });
    const add = h('button', { class: 'pill', type: 'button', html: `${ICON.plus}<span>${this.tr('addStop')}</span>` }) as HTMLButtonElement;
    add.disabled = this.trip.stops.length >= MAX_STOPS;
    add.addEventListener('click', () => {
      this.trip.stops.push(null);
      this.renderDirEditor();
      (document.getElementById(`stop${this.trip.stops.length - 1}`) as HTMLInputElement | null)?.focus();
    });
    const avoid = h('div', { class: 'pills', role: 'group', 'aria-label': this.tr('options') });
    const opt = (key: keyof Avoid, label: UiKey) => {
      const b = h('button', { class: 'pill toggle-pill', type: 'button', 'aria-pressed': String(this.settings.avoid[key]) }, this.tr(label));
      b.addEventListener('click', () => {
        this.settings.avoid = { ...this.settings.avoid, [key]: !this.settings.avoid[key] };
        saveSettings(this.settings);
        b.setAttribute('aria-pressed', String(this.settings.avoid[key]));
        this.computeRoutes();
      });
      return b;
    };
    avoid.append(opt('tolls', 'avoidTolls'), opt('motorways', 'avoidHighways'), opt('ferries', 'avoidFerries'));
    d.append(
      h('div', { class: 'dir-top' }, back, h('h2', {}, this.tr('directions')), swap),
      fields,
      h('div', { class: 'dir-bottom' }, add),
      avoid,
    );
  }

  private computeRoutes() {
    clearTimeout(this.routeTimer);
    this.routeTimer = window.setTimeout(() => this.doComputeRoutes(), 120);
  }

  private async doComputeRoutes() {
    if (this.view !== 'directions') return;
    const dest = this.trip.destination;
    this.routeAbort?.abort();
    this.routeErr = '';
    if (!dest) {
      this.routes = [];
      this.map.clearRoutes();
      this.drawTraffic();
      this.renderSheet();
      return;
    }
    let origin = this.trip.origin?.lngLat ?? this.myPos;
    if (!origin) {
      try {
        origin = await currentPosition();
        this.myPos = origin;
      } catch {
        this.routeErr = 'Waiting for your location. Allow location access or type a start point.';
        this.renderSheet();
        return;
      }
    }
    const ctrl = new AbortController();
    this.routeAbort = ctrl;
    this.routesLoading = true;
    if (this.view === 'directions') this.renderSheet();
    this.map.setDestination(dest.lngLat, dest.bearing ?? null);
    try {
      const res = await this.router.route(
        {
          origin,
          destination: dest.lngLat,
          via: this.trip.stops.filter((p): p is Place => !!p).map((p) => p.lngLat),
          viaBearings: this.trip.stops.filter((p): p is Place => !!p).map((p) => p.bearing ?? null),
          bearing: this.trip.origin?.bearing ?? null,
          destinationBearing: dest.bearing ?? null,
          alternatives: true,
          avoid: this.settings.avoid,
          offerTollFree: !this.settings.avoid.tolls,
        },
        ctrl.signal,
      );
      if (ctrl.signal.aborted) return;
      this.routes = res.routes;
      this.warnings = res.warnings;
      this.routeNote = res.note ?? '';
      this.selected = 0;
      this.planTraffic.clear();
      void this.loadPlanTraffic(this.routes, ctrl.signal);
      this.finishAlignment(this.routes);
      this.map.showRoutes(this.routes, 0);
      this.drawTraffic();
      // Not while a point is being placed on the map: the map stays where it is.
      if ((this.view as View) === 'directions') this.map.fit(routeBounds(this.routes), this.overviewPadding());
      if (!this.demo) this.places.addRecent(dest);
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      this.routes = [];
      this.map.clearRoutes();
      this.drawTraffic();
      this.routeErr = (err as Error).message;
    } finally {
      if (this.routeAbort === ctrl) this.routesLoading = false;
    }
    // Placing a point meanwhile: its sheet stays.
    if ((this.view as View) !== 'pin') this.renderSheet();
  }

  private selectRoute(idx: number) {
    if (this.view !== 'directions' || !this.routes[idx]) return;
    this.selected = idx;
    this.map.showRoutes(this.routes, idx);
    this.drawTraffic();
    this.renderSheet();
  }

  private routeTollText(r: Route): string {
    if (!r.hasToll) return this.tr('noTolls');
    return r.tollDistance > 100 ? this.tr('tollKm', { d: formatDistance(r.tollDistance, this.settings.units) }) : this.tr('toll');
  }

  private renderRoutes(s: HTMLElement) {
    if (this.routesLoading && !this.routes.length) {
      s.append(h('p', { class: 'muted' }, this.tr('finding')));
      return;
    }
    if (this.routeErr) {
      s.append(h('p', { class: 'warn' }, this.routeErr));
      return;
    }
    if (!this.routes.length) {
      s.hidden = true;
      return;
    }
    for (const w of this.warnings) s.append(h('p', { class: 'warn' }, w));
    const list = h('div', { class: 'routes', role: 'group', 'aria-label': this.tr('routes') });
    const locale = localeOf(this.L);
    this.routes.forEach((r, i) => {
      const jCount = detectJunctions(r).length;
      // With live traffic: TomTom's time for this route, and what traffic adds to it.
      const tr = this.planTraffic.get(r);
      const dur = tr?.travelTime ?? r.duration;
      const eta = new Date(Date.now() + dur * 1000).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
      const share = tr ? tr.delay / Math.max(60, tr.travelTime) : 0;
      const traffic = tr
        ? h(
            'span',
            { class: `r-traffic is-${tr.delay < 60 ? 'clear' : share >= 0.25 ? 'major' : share >= 0.1 ? 'moderate' : 'minor'}` },
            tr.delay < 60 ? tt(this.L, 'noDelays') : tt(this.L, 'trafficDelay', { m: minutes(tr.delay) }),
          )
        : null;
      const label = r.label === 'fastest' ? 'fastest' : r.label === 'tollFree' ? 'tollFree' : r.label === 'shortest' ? 'shortest' : 'alternative';
      const b = h(
        'button',
        { class: `route-opt is-${r.label}`, type: 'button', 'aria-pressed': String(i === this.selected) },
        h('span', { class: 'r-label' }, this.tr(label)),
        h('span', { class: 'r-time' }, formatDuration(dur)),
        h('span', { class: 'r-eta' }, `${this.tr('arrive')} ${eta}`),
        traffic,
        h('span', { class: 'r-meta' }, `${formatDistance(r.distance, this.settings.units)}${r.summary ? ` · ${this.tr('via')} ${r.summary}` : ''}`),
        h(
          'span',
          { class: 'r-meta' },
          h('span', { class: r.hasToll ? 'r-toll' : 'r-free' }, this.routeTollText(r)),
          ` · ${jCount} ${this.tr('junctionViews')}`,
        ),
      );
      b.addEventListener('click', () => (i === this.selected ? this.toggleSteps(true) : this.selectRoute(i)));
      list.append(b);
    });
    const steps = h('button', { class: 'btn btn-ghost', type: 'button', html: `${ICON.list}<span>${this.tr('steps')}</span>` });
    steps.addEventListener('click', () => this.toggleSteps(true));
    const sim = h('button', { class: 'btn btn-ghost', type: 'button' }, this.tr('simulate'));
    sim.addEventListener('click', () => this.startNav(true));
    const go = h('button', { class: 'btn btn-primary', type: 'button' }, this.tr('start'));
    go.addEventListener('click', () => this.startNav(false));
    const src = this.routeSourceText();
    const hd = this.trip.destination?.bearing;
    const arrive = hd != null ? h('p', { class: 'routes-src routes-heading', html: `<span class="ph-chip-arrow" style="transform: rotate(${hd}deg)">${ARROW_SVG}</span><span>${escapeHtml(this.tr('arriveHeading', { dir: headingText(hd, this.L) }))}</span>` }) : '';
    s.append(list, arrive, src ? h('p', { class: 'routes-src' }, src) : '', h('div', { class: 'sheet-row' }, steps, sim, go));
  }

  private toggleSteps(on: boolean) {
    this.showSteps = on;
    this.renderSheet();
  }

  private junctionMap(route: Route): Map<number, JunctionCandidate> {
    return new Map(detectJunctions(route).map((j) => [j.stepIndex, j]));
  }

  private renderStepsSheet(s: HTMLElement) {
    const r = this.routes[this.selected];
    if (!r) return;
    s.append(this.sheetHead(`${formatDuration(r.duration)} · ${formatDistance(r.distance, this.settings.units)}`, () => this.toggleSteps(false), true));
    s.append(
      stepsList(r, {
        lang: this.L,
        units: this.settings.units,
        junctions: this.junctionMap(r),
        onStep: (st) => this.map.showPoint(st.location, st.bearingBefore),
        onPreview: (cand) => this.openPreview(r, cand),
      }),
    );
  }

  /* ================================================================ junction preview */

  private themeFor(route: Route): SignTheme {
    const id = this.settings.signTheme === 'auto' ? guessTheme(this.demo ? [101.5, 3.1] : route.geometry[0]) : this.settings.signTheme;
    return SIGN_THEMES[id];
  }

  private sceneFor(route: Route, cand: JunctionCandidate): JunctionScene {
    const osm = this.osmReady.get(JunctionDataCache.key(cand.location)) ?? null;
    const surround = this.settings.jvSurround ? this.surroundReady.get(SurroundCache.key(cand.location)) ?? null : null;
    // Hills off in Settings: the ground stays flat (and its heights are not fetched).
    const terrain = this.settings.jvHills ? this.terrainReady.get(TerrainCache.key(cand.location)) ?? null : null;
    const gKey = this.groundKey(cand);
    const groundMap = gKey ? this.groundReady.get(gKey) ?? null : null;
    const key = `${cand.id}|${osm ? 'osm' : 'schematic'}|${surround ? 'surr' : ''}|${terrain ? 'dem' : ''}|${groundMap ? gKey : ''}|${this.L}`;
    let sc = this.sceneCache.get(key);
    if (!sc) {
      try {
        sc = buildScene(route, cand, osm, { lang: this.L, surround, terrain, groundMap });
      } catch (err) {
        console.warn('[junction] OSM scene failed, using schematic', err);
        sc = buildScene(route, cand, null, { lang: this.L, terrain, groundMap });
      }
      this.sceneCache.set(key, sc);
    }
    this.refineJunction(cand, sc);
    return sc;
  }

  /** Junctions already moved onto their split. */
  private refined = new WeakSet<JunctionCandidate>();

  /**
   * The view found the split as OpenStreetMap has it some metres from the router's maneuver
   * point (TomTom's often is): the junction moves there, so the view, the distance to it, the
   * orange stretch of the route and the close-up all centre on the split.
   */
  private refineJunction(cand: JunctionCandidate, sc: JunctionScene) {
    if (!sc.shift || this.refined.has(cand)) return;
    this.refined.add(cand);
    cand.s += sc.shift;
    cand.showFromS += sc.shift;
    cand.hideAtS += sc.shift;
    if (this.engine.junctions.includes(cand)) this.paintJunctions();
  }

  /** Get OSM detail for a junction, then call back (used to upgrade a schematic view). */
  private loadDetail(cand: JunctionCandidate, then: () => void) {
    const k = JunctionDataCache.key(cand.location);
    if (this.osmReady.has(k)) return;
    this.jdata.prefetch([cand.location]);
    this.jdata.peek(cand.location)?.then((d) => {
      if (!d) return;
      this.osmReady.set(k, d);
      then();
    });
  }

  /** Get the ground elevation around a junction, then call back to redraw with hills and valleys. */
  private loadTerrain(cand: JunctionCandidate, then: () => void) {
    if (!this.settings.jvHills) return;
    const k = TerrainCache.key(cand.location);
    if (this.terrainReady.has(k)) return;
    const cache = this.terrain;
    cache.get(cand.location).then((t) => {
      if (cache !== this.terrain || this.terrainReady.has(k)) return;
      this.terrainReady.set(k, t);
      if (t) then();
    });
  }

  /**
   * The map style the 3D view's ground is drawn with: the map's own (online or offline), or the
   * demo roads. Null when the map ground is off or the 3D view is not shown.
   */
  private groundSource(): GroundSource | null {
    const st = this.settings;
    if (!st.jvMapGround) return null;
    const night = isNight(st);
    if (ARTIFACT || this.demo) return { style: demoStyle(buildDemo().geojson, night), key: `demo|${night ? 'n' : 'd'}` };
    // OpenStreetMap's map even when TomTom's is shown: the 3D roads on it are built from OpenStreetMap.
    const style = this.baseStyle(this.settings, false);
    const id = typeof style === 'string' ? style : String(hashString(JSON.stringify(style.sources ?? {}) + (style.layers?.length ?? 0)));
    return { style, key: `${id}|${night ? 'n' : 'd'}` };
  }

  private groundKey(cand: JunctionCandidate): string | null {
    const k = this.groundMaps.currentKey();
    return k ? GroundMapper.key(cand.location, k) : null;
  }

  /** Snapshot the map around a junction for the ground of the 3D view, then call back to redraw. */
  private loadGroundMap(cand: JunctionCandidate, then: () => void) {
    const k = this.groundKey(cand);
    if (!k || this.groundReady.has(k)) return;
    this.groundMaps.snapshot(cand.location).then((gm) => {
      if (!gm || this.groundReady.has(k)) return;
      this.groundReady.set(k, gm);
      // The snapshots are large images: keep the few around the current stretch of road.
      while (this.groundReady.size > 6) this.groundReady.delete(this.groundReady.keys().next().value!);
      then();
    });
  }

  /** Get buildings, land use and places around a junction, then call back to redraw. */
  private loadSurround(cand: JunctionCandidate, then: () => void) {
    if (!this.settings.jvSurround) return;
    const k = SurroundCache.key(cand.location);
    if (this.surroundReady.has(k)) return;
    this.surr.get(cand.location).then((d) => {
      if (!d || this.surroundReady.has(k)) return;
      this.surroundReady.set(k, d);
      then();
    });
  }

  private openPreview(route: Route, cand: JunctionCandidate) {
    this.preview ??= new JvPreview();
    const step = route.steps[cand.stepIndex];
    const d = describeStep(step, this.L);
    const o = { night: isNight(this.settings), lang: this.L, units: this.settings.units, elevation: this.settings.jvElevation };
    this.preview.open(this.sceneFor(route, cand), this.themeFor(route), { ...o, title: d.action, sub: d.primary !== d.action ? d.primary : '' });
    const refresh = () => this.preview?.update(this.sceneFor(route, cand), this.themeFor(route), o);
    this.loadDetail(cand, refresh);
    this.loadSurround(cand, refresh);
    this.loadTerrain(cand, refresh);
    this.loadGroundMap(cand, refresh);
  }

  /* ================================================================ demo */

  private startDemo(autoStart: boolean) {
    const demo = buildDemo();
    this.demo = true;
    this.traffic.clear();
    this.syncTrafficFlow();
    this.placesLayer?.refresh(0);
    this.router = new DemoRouter();
    this.jdata = new JunctionDataCache(new DemoJunctionProvider());
    this.surr = new SurroundCache(new DemoSurroundProvider());
    this.tunnels.provider = new DemoTunnelProvider();
    this.tolls.provider = new DemoTollProvider();
    this.speedData.provider = new DemoSpeedProvider();
    this.terrain = new TerrainCache(demoTerrain());
    this.terrainReady.clear();
    this.surroundReady.clear();
    this.cats = new CategorySearch(this.withRegistered(new DemoPoiProvider()));
    this.search = new CommunitySearch(new DemoPlaceSearch(), this.myPlaces, this.publicPlaces, () => this.L);
    this.osmReady.clear();
    this.sceneCache.clear();
    const style = demoStyle(demo.geojson, isNight(this.settings));
    this.map.setStyle(style);
    if (ARTIFACT) {
      // Simulated "my location" at the start of the demo road.
      this.myPos = demo.start;
      this.map.setPuck(demo.start, 0);
    } else {
      this.map.setPuck(null);
    }
    this.trip = {
      origin: { name: 'Jalan Demo', sub: 'Demo start', lngLat: demo.start },
      stops: [],
      destination: { name: 'Sungai Buloh (demo)', sub: 'Demo destination', lngLat: demo.end },
    };
    this.openDirections(null);
    if (autoStart) {
      const wait = window.setInterval(() => {
        if (this.routes.length && !this.routesLoading) {
          clearInterval(wait);
          this.startNav(true);
        }
      }, 50);
    }
  }

  private leaveDemo() {
    this.demo = false;
    this.syncTrafficFlow();
    this.placesLayer?.refresh(0);
    this.realProviders();
    this.refreshMapSource(true);
    this.trip = { origin: null, stops: [], destination: null };
    this.routes = [];
    this.map.clearRoutes();
    if (this.myPos) {
      this.map.setPuck(this.myPos, 0);
      this.map.flyTo(this.myPos, 14);
    }
    this.closePlace();
  }

  /* ================================================================ navigation UI */

  private buildNav() {
    const e = this.el;
    this.panel = new JunctionPanel(e.guide, {
      onClose: () => (this.jvDismissed = this.activeJ),
      onSizeChange: (sz) => {
        this.settings = { ...this.settings, jvSize: sz };
        saveSettings(this.settings);
        this.layoutJv();
        this.refollow();
      },
    });
    e.guide.prepend(this.banner.el, this.banner.then, e.reroute);
    e.guide.append(this.tunnelCard.el);
    // Junction view size follows the banner (lane cue, "then" chip) and the window.
    const relayout = () => this.layoutJv();
    new ResizeObserver(relayout).observe(this.banner.el);
    new ResizeObserver(relayout).observe(this.banner.then);
    new ResizeObserver(relayout).observe(e.reroute);
    // ... and makes room under it for the tunnel card and the alerts.
    new ResizeObserver(relayout).observe(this.tunnelCard.el);
    new ResizeObserver(relayout).observe(e.alerts);
    window.addEventListener('resize', () => {
      relayout();
      this.refollow();
    });
    this.banner.el.classList.add('is-tappable');
    this.banner.el.addEventListener('click', () => this.toggleNavOverlay('steps'));

    const overview = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Route overview', html: ICON.overview });
    overview.addEventListener('click', () => {
      const r = this.engine.route;
      if (!r) return;
      this.map.fit(routeBounds([r]), this.overviewPadding());
    });
    const find = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Search along route', html: ICON.search });
    find.addEventListener('click', () => this.toggleNavOverlay('search'));
    const end = h('button', { class: 'icon-btn danger', type: 'button', 'aria-label': 'End navigation', html: ICON.close });
    end.addEventListener('click', () => this.endNav());
    e.dcBtn.innerHTML = ICON.videocam;
    e.dcBtn.addEventListener('click', () => void this.camCtl?.toggle());
    e.recChip.addEventListener('click', () => {
      // Two taps stop it: a stray touch while driving does not.
      if (!this.recArmed) {
        this.recArmed = window.setTimeout(() => {
          this.recArmed = 0;
          this.paintRec();
        }, 4000);
        this.paintRec();
        return;
      }
      window.clearTimeout(this.recArmed);
      this.recArmed = 0;
      void this.camCtl?.toggle();
    });
    e.mute.addEventListener('click', () => {
      this.settings.voice = !this.settings.voice;
      saveSettings(this.settings);
      this.paintMute();
      if (!this.settings.voice) this.voice.stop();
    });
    this.paintMute();
    // Tapping the arrival time opens the traffic on the route (incidents ahead and the news).
    const etaText = h('button', { class: 'eta-text', type: 'button', 'aria-label': 'Traffic on the route' }, e.etaMain, e.etaSub);
    etaText.addEventListener('click', () => this.toggleNavOverlay('traffic'));
    e.trafficChip.addEventListener('click', (ev) => {
      if (!(ev.target as Element).closest('.chip-close')) this.toggleNavOverlay('traffic');
    });
    e.trafficCard.addEventListener('click', () => this.toggleNavOverlay('traffic'));
    // The alerts go at the top, under the banner (and the junction view while it is up), the most
    // pressing first: nothing covers their buttons there (at the bottom the recenter button did).
    e.alerts.append(e.camChip, e.tollChip, e.trafficCard, e.trafficChip, e.faster, e.rrCard, e.alertChip, e.restCard, e.pretrip);
    e.guide.append(e.alerts);
    e.foot.append(
      // The simulator bar sits in the same column as the arrival panel.
      h('div', { class: 'nav-stack' }, e.recChip, e.sim, h('div', { class: 'eta card' }, etaText, h('div', { class: 'eta-btns' }, find, e.dcBtn, e.mute, overview, end))),
      e.speed,
    );
    // Recenter: back to the car when the map was moved; when already following, steps the scale
    // (auto, 1 km, 500 m, 200 m, 100 m: what the scale bar stands for at the car). Pinch zoom or
    // the mouse wheel while following set it too, settling on 100, 150, 200, 300, 500, 700 m or 1 km.
    e.recenter.append(h('span', { class: 'rc-ico', html: ICON.recenter }), h('span', { class: 'rc-label' }), h('span', { class: 'rc-auto' }, 'Auto'));
    e.recenter.addEventListener('click', () => {
      if (this.map.isFollowing) {
        const cur = this.map.followScale;
        const i = SCALE_STEPS.findIndex((x) => x === cur);
        this.map.setFollowScale(SCALE_STEPS[(i + 1) % SCALE_STEPS.length]);
      } else {
        this.map.startFollowing();
      }
      const p = this.engine.progress;
      if (p) this.map.followNow(p.snapped, p.heading, this.followOpts(p));
      this.paintRecenter();
    });

    e.simPlay.addEventListener('click', () => {
      if (!this.sim) return;
      this.sim.paused = !this.sim.paused;
      e.simPlay.textContent = this.sim.paused ? 'Play' : 'Pause';
    });
    e.simSpeed.addEventListener('click', () => {
      if (!this.sim) return;
      const next = this.sim.factor >= 8 ? 1 : this.sim.factor * 2;
      this.sim.factor = next;
      this.settings.simSpeed = next;
      saveSettings(this.settings);
      e.simSpeed.textContent = `×${next}`;
    });
    const jump = h('button', { type: 'button' }, 'Next junction');
    jump.addEventListener('click', () => {
      if (!this.sim) return;
      const s = this.engine.progress?.s ?? 0;
      const nextJ = this.engine.junctions.find((j) => j.showFromS > s + 20 || (j.hideAtS > s && j.s - s > 150));
      if (!nextJ) return toast('No more junctions on this route');
      this.sim.jumpTo(Math.max(s, nextJ.showFromS + 5));
    });
    const laneLeft = h('button', { type: 'button', 'aria-label': 'Move simulated car one lane left' }, '◀');
    const laneRight = h('button', { type: 'button', 'aria-label': 'Move simulated car one lane right' }, '▶');
    const manualLane = (d: number) => {
      if (!this.sim) return;
      this.sim.autoLanes = false;
      this.sim.setLane(this.sim.lane + d);
      this.paintSimLane();
    };
    laneLeft.addEventListener('click', () => manualLane(-1));
    laneRight.addEventListener('click', () => manualLane(1));
    this.simAuto.addEventListener('click', () => {
      if (!this.sim) return;
      this.sim.autoLanes = !this.sim.autoLanes;
      this.paintSimLane();
    });
    this.simSpeeding.addEventListener('click', () => {
      if (!this.sim) return;
      this.sim.speeding = !this.sim.speeding;
      this.paintSimSpeeding();
    });
    e.sim.append(
      h('span', { class: 'sim-label' }, 'Sim'),
      e.simPlay,
      e.simSpeed,
      jump,
      h('span', { class: 'sim-lanes', role: 'group', 'aria-label': 'Simulated lane' }, laneLeft, this.simLaneLabel, laneRight, this.simAuto),
      this.simSpeeding,
      this.testCard.button,
      this.testCard.panel,
    );
    e.app.append(e.guide, e.foot, e.recenter);
  }

  /* ================================================================ Android app version */

  private modeHooks(): ModeHooks {
    return { idle: () => this.view !== 'nav', notify: (t) => toast(t, 4500) };
  }

  /** Switches the Android app between its built-in copy and the latest website build. */
  async setAppMode(mode: AppMode) {
    if (this.settings.appMode !== mode) {
      this.settings = { ...this.settings, appMode: mode };
      saveSettings(this.settings);
    }
    try {
      const m = await import('./native/appMode');
      await m.switchAppMode(mode, this.modeHooks());
    } catch (err) {
      toast(`${(err as Error).message} The built-in version keeps running for now; the app tries again each time it starts.`, 7000);
    }
  }

  /**
   * The Android back button: closes what is on top, one thing at a time. With nothing open it
   * sends the app to the background while navigating (guidance keeps going), else it exits.
   */
  handleBack(): 'handled' | 'minimize' | 'exit' {
    // The one on top: dialogs opened from a dialog come later in the page.
    const dlg = [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')].at(-1);
    if (dlg) {
      dlg.close('cancel');
      return 'handled';
    }
    if (this.preview?.isOpen) {
      this.preview.close();
      return 'handled';
    }
    const close = this.el.sheet.hidden ? null : this.el.sheet.querySelector<HTMLButtonElement>('.sheet-head button');
    if (close) {
      close.click();
      return 'handled';
    }
    return this.view === 'nav' ? 'minimize' : 'exit';
  }

  private toggleNavOverlay(o: NavOverlay) {
    this.navOverlay = this.navOverlay === o ? null : o;
    if (this.navOverlay !== 'search' && this.navOverlay !== 'place') this.map.setResultMarkers([], () => {});
    if (this.navOverlay === 'search') this.results = [];
    this.renderSheet();
  }

  private renderNavOverlay(s: HTMLElement) {
    const route = this.engine.route;
    const p = this.engine.progress;
    if (!route) return;
    if (this.navOverlay === 'steps') {
      s.append(this.sheetHead(this.tr('remaining'), () => this.toggleNavOverlay(null)));
      s.append(
        stepsList(route, {
          lang: this.L,
          units: this.settings.units,
          from: p?.next.index ?? 1,
          progressS: p?.s,
          junctions: this.junctionMap(route),
          onPreview: (cand) => this.openPreview(route, cand),
        }),
      );
    } else if (this.navOverlay === 'search') {
      s.append(this.sheetHead(this.tr('alongRoute'), () => this.toggleNavOverlay(null)));
      const chips = h('div', { class: 'chips in-sheet' });
      this.renderChips(chips, (c) => this.runAlongRoute(c), false);
      s.append(chips);
      if (this.resultsTitle && (this.results.length || this.resultsLoading)) {
        const box = h('div', {});
        this.renderResults(box, this.results, this.resultsTitle, () => {
          this.results = [];
          this.resultsTitle = '';
          this.map.setResultMarkers([], () => {});
          this.renderSheet();
        }, (pl) => {
          this.navPlace = pl;
          this.navOverlay = 'place';
          this.renderSheet();
        });
        s.append(box);
      }
    } else if (this.navOverlay === 'traffic') {
      this.renderTraffic(s, true);
    } else if (this.navOverlay === 'place' && this.navPlace) {
      const pl = this.navPlace;
      s.append(this.sheetHead(pl.name, () => {
        this.navOverlay = 'search';
        this.renderSheet();
      }, true));
      const sub = pl.info?.address ? pl.sub.replace(` · ${pl.info.address}`, '') : pl.sub;
      s.append(h('p', { class: 'place-sub' }, [sub, pl.note].filter(Boolean).join(' · ')));
      const details = this.placeDetails(pl.info);
      if (details) s.append(details);
      else void this.fillPlaceInfo(pl, () => this.navPlace === pl && this.navOverlay === 'place');
      const add = h('button', { class: 'btn btn-primary', type: 'button' }, this.tr('addAsStop'));
      add.addEventListener('click', () => this.addStopWhileDriving(pl));
      const go = h('button', { class: 'btn btn-ghost', type: 'button' }, this.tr('goHere'));
      go.addEventListener('click', () => this.goHereInstead(pl));
      s.append(h('div', { class: 'sheet-row' }, add, go));
    }
  }

  private async runAlongRoute(cat: Category) {
    const route = this.engine.route;
    if (!route) return;
    this.resultsTitle = `${this.tr(cat.label)} · ${this.tr('alongRoute')}`;
    this.results = [];
    this.resultsLoading = true;
    this.renderSheet();
    try {
      this.results = await this.cats.alongRoute(cat, route, this.engine.progress?.s ?? 0, this.L, this.settings.units);
    } catch (err) {
      toast((err as Error).message);
    }
    this.resultsLoading = false;
    if (this.navOverlay !== 'search') return;
    this.showResultMarkers(this.results, (pl) => {
      this.navPlace = pl;
      this.navOverlay = 'place';
      this.renderSheet();
    });
    this.renderSheet();
  }

  private remainingStops(): Place[] {
    return this.trip.stops.filter((p): p is Place => !!p).slice(this.stopsPassed);
  }

  private addStopWhileDriving(p: Place) {
    this.trip.stops = [p, ...this.remainingStops()];
    this.stopsPassed = 0;
    this.navOverlay = null;
    this.map.setResultMarkers([], () => {});
    this.renderSheet();
    const fix = this.lastFix;
    if (fix) this.reroute(fix, true);
  }

  private goHereInstead(p: Place) {
    this.trip.destination = p;
    this.trip.stops = [];
    this.stopsPassed = 0;
    this.navDest = p.lngLat;
    this.navOverlay = null;
    this.map.setResultMarkers([], () => {});
    this.renderSheet();
    const fix = this.lastFix;
    if (fix) this.reroute(fix, true);
  }

  private simLaneLabel = h('span', { class: 'sim-lane-label' }, 'Lane');
  private simAuto = h('button', { type: 'button', 'aria-pressed': 'true', title: 'Simulated driver follows lane advice' }, 'Auto') as HTMLButtonElement;
  /** The simulated driver drives to the speed limit and now and then a little over it. */
  private simSpeeding = h('button', { type: 'button', 'aria-pressed': 'false', title: 'Simulated driver drives to the speed limit and sometimes over it' }, 'Speeding') as HTMLButtonElement;

  private paintSimSpeeding() {
    this.simSpeeding.setAttribute('aria-pressed', String(!!this.sim?.speeding));
  }
  private simLaneStep = -1;
  private simLaneT0 = 0;
  private simLaneLast = 0;
  private simLaneWarnedAt = 0;

  private paintSimLane() {
    const sim = this.sim;
    if (!sim) return;
    this.simLaneLabel.textContent = `Lane ${sim.lane + 1}/${sim.laneCount}`;
    this.simAuto.setAttribute('aria-pressed', String(sim.autoLanes));
  }

  /**
   * The simulated driver starts each lane advice in the wrong lane. At every other maneuver it
   * is distracted and only moves over after the GPS lane warning, so both cases can be seen.
   */
  private driveSimLanes(p: Progress) {
    const sim = this.sim;
    if (!sim) return;
    const lane = p.lane;
    if (lane) sim.setLaneCount(lane.target.count);
    this.paintSimLane();
    if (!sim.autoLanes) return;
    if (!lane) {
      // Between decisions the car keeps to the middle of the road line.
      sim.setLaneCount(3);
      sim.setLane(1);
      return;
    }
    const t = lane.target;
    const now = performance.now();
    const inTarget = sim.lane >= t.from && sim.lane <= t.to;
    if (t.step.index !== this.simLaneStep) {
      this.simLaneStep = t.step.index;
      this.simLaneT0 = now;
      this.simLaneLast = now;
      this.simLaneWarnedAt = 0;
      if (inTarget) sim.setLane(t.side === 'left' ? t.count - 1 : t.side === 'right' ? 0 : t.from > 0 ? 0 : t.count - 1, true);
      return;
    }
    if (inTarget || sim.laneChanging) return;
    const f = Math.max(1, sim.factor);
    const distracted = t.step.index % 2 === 1 && this.engine.laneMode === 'gps';
    if (distracted) {
      // Waits for the warning (real seconds, as the engine times it), or gives up waiting.
      const heard = this.simLaneWarnedAt > 0 && now - this.simLaneWarnedAt > 2500;
      if (!heard && now - this.simLaneT0 < 30000 / f) return;
      if (now - this.simLaneLast < 3000 / f) return;
    } else if (now - this.simLaneT0 < 4500 / f || now - this.simLaneLast < 3000 / f) return;
    this.simLaneLast = now;
    sim.setLane(sim.lane + (sim.lane < t.from ? 1 : -1));
  }

  /** Spoken text for a prompt: maneuvers get a lane hint, lane prompts their own phrasing. */
  private promptText(pr: Prompt): string {
    const units = this.settings.units;
    switch (pr.kind) {
      case 'laneEarly': {
        // At a fork: which fork, and its lanes counted from the left.
        const fork = forkInfo(pr.lane!.target.step)?.lanes ? forkSpeech(pr.lane!.target.step, pr.lane!.dist, this.L, units) : null;
        return this.persona.maneuver(fork ?? lanePhrase('early', pr.lane!, this.L, units), pr.key, false);
      }
      case 'laneWrong':
        return this.persona.attention(lanePhrase('wrong', pr.lane!, this.L, units));
      case 'laneLate':
        return lanePhrase('late', pr.lane!, this.L, units);
      case 'tunnel':
        return this.persona.butler ? this.persona.tunnel(pr.tunnel!) : tunnelSpeech(pr.tunnel!, this.L, units);
      case 'toll':
      case 'tollMid':
      case 'tollNear': {
        const kind = pr.kind === 'toll' ? 'early' : pr.kind === 'tollMid' ? 'mid' : 'near';
        const pay = this.tollPay(pr.toll!.plaza);
        return this.persona.butler ? this.persona.toll(kind, pr.toll!, pay) : tollSpeech(kind, pr.toll!, pay, this.L, units);
      }
      case 'speed':
        return this.persona.butler ? this.persona.speed(pr.speed!, pr.key) : speedSpeech(pr.speed!, this.L, units);
      case 'arriveNear':
        return this.persona.butler ? this.persona.arrivalNear(pr.distance ?? 300, pr.side) : arrivalNearSpeech(pr.distance ?? 300, this.L, units, pr.side);
      case 'arrived':
        return this.persona.butler ? this.persona.arrived(pr.side) : arrivalSpeech(this.L, pr.side);
      default: {
        // The turn and how far: "In 500 metres, take the right fork toward Ipoh". A fork says which
        // one; the lanes are on the banner, not in the voice (unless lane speech is turned on).
        const laneVoice = this.engine.laneVoice;
        const fork = forkSpeech(pr.step, pr.distance, this.L, units, laneVoice);
        const base = fork ?? spokenInstruction(pr.step, pr.distance, this.L, units);
        if (pr.distance == null) return base;
        if (fork) return this.persona.maneuver(laneVoice && !forkInfo(pr.step)?.lanes && pr.side ? joinSpeech(fork, turnSidePhrase(pr.side, this.L), this.L) : fork, pr.key, false);
        let text = base;
        if (laneVoice && pr.lane && pr.lane.status !== 'ok') text = joinSpeech(base, lanePhrase('hint', pr.lane, this.L, units), this.L);
        else if (laneVoice && pr.side) text = joinSpeech(base, turnSidePhrase(pr.side, this.L), this.L);
        return this.persona.maneuver(text, pr.key, false);
      }
    }
  }

  /** A maneuver as said: a fork names which one (and its lanes ahead of it), the rest as the router has it. */
  private instruction(step: Step, distance: number | null): string {
    return forkSpeech(step, distance, this.L, this.settings.units, this.engine.laneVoice) ?? spokenInstruction(step, distance, this.L, this.settings.units);
  }

  /** What to have ready at a plaza: Touch 'n Go in Malaysia (and the demo), ETC in Japan. */
  private tollPay(plaza: TollPlaza): TollPay {
    return this.demo ? 'tng' : tollPayment(plaza.at);
  }

  private paintMute() {
    this.el.mute.innerHTML = this.settings.voice ? ICON.volume : ICON.mute;
    this.el.mute.setAttribute('aria-label', this.settings.voice ? 'Mute voice' : 'Unmute voice');
    this.voice.enabled = this.settings.voice;
    this.voice.choice = { gender: this.settings.voiceGender, id: this.settings.voiceId };
    this.voice.engine = this.settings.voiceEngine;
    this.voice.cloud = this.cloudTts;
    this.voice.gemini = this.geminiTts;
    this.voice.cloudName = this.settings.voiceEngine === 'gemini' ? this.settings.geminiVoice : this.settings.cloudVoice;
    this.voice.onCloudProblem ??= (p) => toast(`${cloudProblemText(p, this.voice.engine === 'gemini' ? 'gemini' : 'google')} The phone\u2019s voice speaks instead.`, 7000);
    this.syncPersona();
  }

  /**
   * Google's voice: fetches the "now" prompts of the next two turns and the arrival while there is
   * time, so they play the moment they are due.
   */
  private prefetchVoice(p: Progress) {
    if (!this.voice.usingCloud) return;
    const route = this.engine.route;
    if (!route) return;
    const i = route.steps.indexOf(p.next);
    const ahead = i < 0 ? [] : route.steps.slice(i, i + 2);
    const texts: string[] = [];
    for (const st of ahead) {
      if (this.cloudPrefetched.has(st)) continue;
      this.cloudPrefetched.add(st);
      if (st.type === 'arrive' && !st.waypoint) {
        const m = st.modifier ?? '';
        const side = m.includes('left') ? 'left' : m.includes('right') ? 'right' : undefined;
        texts.push(this.persona.butler ? this.persona.arrived(side) : arrivalSpeech(this.L, side));
      } else texts.push(this.instruction(st, null));
    }
    if (texts.length) this.voice.prefetch(texts.map((t) => speechText(t, this.L)), LANGS[this.L].speechLang);
  }

  private applyLang() {
    document.documentElement.lang = this.L;
    this.el.q.placeholder = this.tr('search');
    this.paintRecenter();
    this.el.reroute.textContent = this.tr('rerouting');
    this.renderChips(this.el.chips, (c) => this.runNearby(c), !ARTIFACT);
    if (this.view === 'directions') this.renderDirEditor();
    this.renderSheet();
  }

  /**
   * The recenter button: a "Re-centre" pill when the map has been moved away from the car, else the
   * scale the map is shown at (what the scale bar stands for at the car), marked Auto when automatic.
   */
  private paintRecenter() {
    const b = this.el.recenter;
    const label = b.querySelector<HTMLElement>('.rc-label');
    if (!label) return;
    const following = this.map.isFollowing;
    const sc = this.map.followScale;
    const auto = sc === 'auto';
    // Automatic: the round number the scale bar shows right now.
    const text = following ? this.scaleText(auto ? this.map.scaleShown || this.map.followSpan : sc, auto) : this.tr('recenter');
    if (label.textContent !== text) label.textContent = text;
    b.classList.toggle('is-free', !following);
    b.classList.toggle('is-auto', following && auto);
    const aria = following ? `Map scale ${text}${auto ? ', automatic' : ''}. Tap for ${this.nextScaleName()}` : this.tr('recenter');
    if (b.getAttribute('aria-label') !== aria) b.setAttribute('aria-label', aria);
  }

  private nextScaleName(): string {
    const i = SCALE_STEPS.findIndex((x) => x === this.map.followScale);
    const next = SCALE_STEPS[(i + 1) % SCALE_STEPS.length];
    return next === 'auto' ? 'automatic scale' : this.scaleText(next, false);
  }

  /** "1 km", "500 m", "150 m" (or feet and miles). */
  private scaleText(m: number, _auto: boolean): string {
    if (this.settings.units === 'imperial') return formatDistance(m, 'imperial');
    return m >= 995 ? `${Math.round(m / 100) / 10} km` : `${Math.round(m)} m`;
  }

  /** Day or night now (from the settings, the sun, or the viewer's theme in the preview). */
  private nightNow = false;

  private checkDayNight() {
    const night = isNight(this.settings);
    if (night !== this.nightNow) this.applyDayNight();
  }

  /** Switch everything to the current day or night look: page, maps, route line and junction views. */
  private applyDayNight() {
    const night = isNight(this.settings);
    this.nightNow = night;
    this.applyTheme();
    if (this.demo || ARTIFACT) {
      const st = demoStyle(buildDemo().geojson, night);
      this.map.setStyle(st);
    } else {
      this.refreshMapSource(true);
    }
    this.map.setTheme(themeFor(night));
    this.placesLayer?.setNight(night);
    this.communityLayer?.setNight(night);
    this.syncTrafficFlow();
    this.sceneCache.clear();
    const cand = this.engine.junctions.find((c) => c.id === this.activeJ);
    if (cand && this.panel.visible) this.showJunction(cand, true);
  }

  private applyTheme() {
    const root = document.documentElement;
    this.themeMutating = true;
    // The look (Lime on graphite, Emerald, Blue, Fuchsia, JunctionNav, Casual): the page's colours and type, and from here on the map's.
    setThemeId(this.settings.theme);
    // The route bar under the banner: the route's bright colour, which stands out on every banner.
    this.banner.bar.setColors(THEMES[this.settings.theme].night.route, themeFor(isNight(this.settings)).junction);
    root.dataset.skin = this.settings.theme;
    if (ARTIFACT && this.settings.appearance === 'auto') {
      // Leave the viewer's own theme alone; only undo an override this page set.
      if (this.themeSetByApp) delete root.dataset.theme;
      this.themeSetByApp = false;
    } else {
      root.dataset.theme = isNight(this.settings) ? 'dark' : 'light';
      this.themeSetByApp = true;
    }
    // The browser bar matches the instrument panel.
    const bar = THEMES[this.settings.theme]?.bar ?? THEMES.junction.bar;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', isNight(this.settings) ? bar.night : bar.day);
    this.themeMutating = false;
    this.syncSystemBars();
  }

  /**
   * The Android app's status and navigation bars: light icons over the purple banner and at night,
   * dark ones over the bright day map and the white bottom cards.
   */
  private syncSystemBars() {
    if (!NATIVE) return;
    // WebView 140 and newer draws the app under the bars (edge to edge); older ones leave the
    // bars on the app's dark plum window, which always wants light icons.
    const edgeToEdge = Number(navigator.userAgent.match(/Chrome\/(\d+)/)?.[1] ?? 0) >= 140;
    const night = isNight(this.settings) || !edgeToEdge;
    const lightTop = night || this.view === 'nav';
    void import('@capacitor/core')
      .then(async ({ SystemBars, SystemBarsStyle, SystemBarType }) => {
        await SystemBars.setStyle({ style: lightTop ? SystemBarsStyle.Dark : SystemBarsStyle.Light, bar: SystemBarType.StatusBar });
        await SystemBars.setStyle({ style: night ? SystemBarsStyle.Dark : SystemBarsStyle.Light, bar: SystemBarType.NavigationBar });
      })
      .catch(() => {});
  }

  /* ================================================================ navigation */

  private quickStart(p: Place) {
    this.trip = { origin: null, stops: [], destination: p };
    this.openDirections(null);
    const wait = window.setInterval(() => {
      if (this.view !== 'directions') return clearInterval(wait);
      if (!this.routesLoading && (this.routes.length || this.routeErr)) {
        clearInterval(wait);
        if (this.routes.length) this.startNav(false);
      }
    }, 80);
  }

  private startNav(simulate: boolean) {
    const route = this.routes[this.selected];
    if (!route) return;
    if (ARTIFACT && !simulate) {
      simulate = true;
      if (!this.simNoticeShown) toast('Simulated drive: GPS is not available in this preview.', 4000);
      this.simNoticeShown = true;
    }
    this.engine.setRoute(route, detectJunctions(route));
    this.engine.laneMode = this.settings.laneAlerts;
    this.engine.tunnelAlerts = this.settings.tunnelAlerts;
    this.engine.tollVoice = this.settings.tollVoice;
    this.syncSpeedSettings();
    this.syncAlertSettings();
    // The driving clock carries on from a drive that ended less than a break ago (real drives only).
    this.navSimulated = simulate;
    this.alertWatch.resume(simulate ? null : loadDriveClock(), Date.now());
    this.alertClock = 0;
    this.alertLastFix = 0;
    this.talkedThisDrive = false;
    this.restCache = null;
    this.el.alertChip.hidden = true;
    this.restGuide.reset();
    this.restGuideRoute = null;
    this.restFacilitiesAsked.clear();
    this.el.rrCard.hidden = true;
    this.tunnelCard.hide();
    this.tunnels.setRoute(route);
    this.tolls.setRoute(route);
    this.speedData.setRoute(route);
    this.simLaneStep = -1;
    this.prefetch(0);
    this.voice.unlock();
    this.wake.on();
    this.activeJ = null;
    this.jvDismissed = null;
    this.lastStepIdx = -1;
    this.arrivedAnnounced = false;
    this.endingNav = false;
    this.stillSince = 0;
    this.stopsPassed = 0;
    this.rest.reset();
    this.paintRest(null);
    this.resumeLine = { text: '', until: 0 };
    this.routeSaid = { text: '', at: null, time: 0 };
    this.navDest = route.geometry[route.geometry.length - 1];
    this.trip.stops = this.trip.stops.filter((p): p is Place => !!p);
    // The drive camera: asked, or recording, as Settings say (after the drive has started).
    window.setTimeout(() => void this.camCtl?.driveStarted(simulate), 600);
    // The other routes from planning are the first alternatives; they are refreshed on the way.
    this.traffic.setRoute(route, 0);
    this.setAlts(distinctAlternatives(route, this.routes.filter((_, i) => i !== this.selected)));
    this.altsAt = Date.now();
    this.altsFromS = 0;
    this.trafficWarned.clear();
    this.tv = newTrafficVoice();
    this.cardClosed.clear();
    this.closedAlert = {};
    this.fasterDeclined.clear();
    this.hideFaster();
    // The travel time with traffic from planning, while it is fresh.
    const planned = this.planTraffic.get(route);
    if (planned && Date.now() - planned.at < 5 * 60_000 && !simulate) this.traffic.seed({ travelTime: planned.travelTime, delay: planned.delay, fromS: 0, at: planned.at, base: routeTimeFrom(route, 0) });
    this.map.showRoutes([route], 0);
    this.paintJunctions();
    this.map.setDestination(this.navDest, this.trip.destination?.bearing ?? null);
    this.source?.stop();
    if (simulate) {
      this.sim = new Simulator(route, this.settings.simSpeed);
      this.sim.outages = this.outagesFor(this.tunnels.spans);
      // The demo's driver creeps over the limit now and then, so the speed alerts can be seen.
      this.sim.limitAt = (s) => limitAt(this.speedData.info.limits, s)?.kmh ?? null;
      this.sim.speeding = this.demo;
      this.paintSimSpeeding();
      this.source = this.sim;
      this.el.simPlay.textContent = 'Pause';
      this.el.simSpeed.textContent = `×${this.sim.factor}`;
    } else {
      this.sim = null;
      this.source = new GpsSource();
    }
    this.setView('nav');
    this.map.startFollowing();
    this.map.setPulsing(true);
    // Dead reckoning: keeps the position moving through tunnels when GPS fixes stop.
    window.clearInterval(this.drTimer);
    this.drTimer = window.setInterval(() => {
      if (this.view !== 'nav' || this.sim?.paused) return;
      const f = this.engine.deadReckon(Date.now(), { rate: this.sim?.factor ?? 1 });
      if (f) this.onFix(f);
    }, 300);
    // Said before the first position comes in, so traffic news and warnings follow the greeting.
    this.syncPersona();
    this.sayStart(route, simulate);
    this.source.start(
      (f) => this.onFix(f),
      (err) => toast(err.message),
    );
  }

  /** The persona as Settings and the account have it. */
  private syncPersona() {
    const pz = this.persona;
    pz.style = this.settings.voiceStyle;
    pz.addressAs = this.settings.addressAs;
    pz.name = this.firstName();
    pz.lang = this.L;
    pz.units = this.settings.units;
  }

  /** The signed-in driver's first name ('' without an account name). */
  private firstName(): string {
    return (this.user?.name ?? '').trim().split(/\s+/)[0] ?? '';
  }

  /** The trip as the greeting and the check before a long drive describe it. */
  private tripInfo(route: Route): TripInfo {
    // The same time as the arrival on screen: live traffic once it is in, else as planned.
    const p = this.engine.route === route ? this.engine.progress : null;
    const live = p ? this.trafficNow(p) : null;
    const planned = this.planTraffic.get(route);
    const duration = live ? live.time : p ? p.remainingTime : planned && Date.now() - planned.at < 15 * 60_000 ? planned.travelTime : route.duration;
    const dest = this.trip.destination;
    const name = dest && !parseCoordinates(dest.name) && dest.name !== this.tr('droppedPin') ? dest.name : null;
    const end = route.geometry[route.geometry.length - 1];
    return {
      dest: name,
      duration,
      arrival: this.clock(new Date(Date.now() + duration * 1000)),
      tolls: route.hasToll || (this.engine.route === route && this.engine.tolls.length > 0),
      pay: this.demo ? 'tng' : tollPayment(end),
    };
  }

  /**
   * As guidance starts: the greeting (butler), the check before a drive of more than 30 minutes
   * (toll card on toll routes, fuel, the car), and the first instruction.
   */
  private sayStart(route: Route, simulate: boolean) {
    const first = route.steps[1];
    const instruction = first ? this.instruction(first, first.s > 300 ? first.s : null) : '';
    const trip = this.tripInfo(route);
    const parts: string[] = [];
    if (this.persona.butler) parts.push(this.persona.greeting(trip, new Date().getHours()));
    const long = this.settings.pretripCheck && trip.duration > PRETRIP_MIN;
    // A new start: anything left from the one before goes.
    this.dropPredrive();
    this.el.pretrip.hidden = true;
    if (long) {
      parts.push(this.persona.pretrip(trip));
      // The check before a long drive is heard to the end before guidance starts.
      if (this.settings.voice) return this.predriveCheck(parts, trip);
      this.showPretrip(trip);
    }
    // Already on the move with the first turn close: the turn first.
    const soon = first && first.s < 400 && (this.myPos == null || simulate);
    if (instruction) soon ? parts.unshift(instruction) : parts.push(instruction);
    // One after another (Google's voice fetches them together; each plays as soon as it can),
    // after cutting off anything left from before.
    if (parts.length) this.voice.stop();
    parts.forEach((t) => this.say(t, false));
  }

  /** While the check before a long drive is being said (its number; 0 when it is not). */
  private predrive = 0;
  private predriveSeq = 0;
  /** The simulator was held for it (and goes again after). */
  private predriveHeldSim = false;

  /**
   * The check before a long drive (the greeting, then the toll card, fuel and the car), heard to
   * the end before navigation starts: the simulated drive waits, other prompts wait, and the
   * first instruction follows it. "Start now" on the card ends it at once, and so does the car
   * moving off towards a turn close by.
   */
  private predriveCheck(parts: string[], trip: TripInfo) {
    const token = ++this.predriveSeq;
    this.predrive = token;
    if (this.sim && !this.sim.paused) {
      this.sim.paused = true;
      this.predriveHeldSim = true;
      this.el.simPlay.textContent = 'Play';
    }
    this.showPretrip(trip, () => this.endPredrive(token, true));
    this.voice.stop();
    const lang = LANGS[this.L].speechLang;
    void Promise.all(parts.map((t) => this.voice.speakDone(speechText(t, this.L), lang))).then(() => this.endPredrive(token));
  }

  /** Forget a check still running (a new start replaces it); the drive goes on. */
  private dropPredrive() {
    if (!this.predrive) return;
    this.predrive = 0;
    if (this.sim && this.predriveHeldSim) {
      this.sim.paused = false;
      this.el.simPlay.textContent = 'Pause';
    }
    this.predriveHeldSim = false;
  }

  /** The check is over (said to the end, or cut short): navigation starts with the first instruction. */
  private endPredrive(token: number, cut = false) {
    if (!token || this.predrive !== token) return;
    this.predrive = 0;
    if (cut) this.voice.stop();
    if (this.sim && this.predriveHeldSim) {
      this.sim.paused = false;
      this.el.simPlay.textContent = 'Pause';
    }
    this.predriveHeldSim = false;
    this.el.pretrip.querySelector('.pretrip-start')?.remove();
    this.el.pretrip.querySelector('.pretrip-wait')?.remove();
    // The card stays a while longer for the checks themselves.
    if (!this.el.pretrip.hidden) this.el.pretrip.dataset.shownAt = String(Date.now());
    const route = this.engine.route;
    if (!route || this.view !== 'nav') return;
    const p = this.engine.progress;
    const next = p?.next ?? route.steps[1];
    if (!next) return;
    const dist = p ? p.distToNext : next.s;
    this.say(this.instruction(next, dist > 300 ? dist : null), false);
  }

  /** "Before you go": the toll card (on toll routes), the fuel and the car, until the car is on its way. */
  private showPretrip(trip: TripInfo, start?: () => void) {
    const card = this.el.pretrip;
    const w = pretripWords(this.L, trip.pay);
    const items: [string, string][] = [];
    if (trip.tolls && trip.pay !== 'none') items.push([ICON.card, w.card]);
    items.push([ICON.fuel, w.fuel], [ICON.car, w.car]);
    const close = h('button', { type: 'button', class: 'mini', html: ICON.close, 'aria-label': this.tr('close') });
    // Closing the card while the check is said means "go": guidance starts.
    close.addEventListener('click', () => {
      card.hidden = true;
      start?.();
    });
    card.replaceChildren(
      h('div', { class: 'pretrip-head' }, h('strong', {}, w.title), close),
      h('ul', { class: 'pretrip-list' }, ...items.map(([icon, text]) => h('li', {}, h('span', { class: 'pretrip-ico', html: icon }), h('span', {}, text)))),
    );
    if (start) {
      const go = h('button', { type: 'button', class: 'btn btn-primary pretrip-start', id: 'pretrip-start' }, w.start);
      go.addEventListener('click', start);
      card.append(h('p', { class: 'pretrip-wait' }, w.listening), go);
    }
    card.hidden = false;
    card.dataset.shownAt = String(Date.now());
  }

  /* ================================================================ rest stops */

  /** Rest stops (src/nav/rest.ts): guidance pauses while the car stands at a petrol station, rest area, car park or building. */
  private rest = new RestWatch();
  private restFinder = new RestPlaceFinder({
    map: (p) => this.map.featuresAt(p),
    places: (p) => this.restFromPlaces(p),
    overpass: (q, signal) => this.overpassJson(q, signal),
  });
  /** Said before the first instruction of a route found just after a rest stop, instead of "New route ready". */
  private resumeLine = { text: '', until: 0 };
  /** The turn the last new route started with: the same turn is not said again soon after. */
  private routeSaid: { text: string; at: LngLat | null; time: number } = { text: '', at: null, time: 0 };

  private restInput(p: Progress, fix: Fix): RestInput {
    return {
      time: fix.time,
      lngLat: fix.lngLat,
      speed: p.speed,
      accuracy: fix.accuracy,
      offset: p.offset,
      nearDestination: p.nearDestination || this.arrivedAnnounced,
      place: this.restFinder.at(fix.lngLat),
    };
  }

  /** Each fix: a look at where the car stands or pulls in, and the rest stop starting. */
  private restTick(p: Progress, fix: Fix): RestEvent {
    if (fix.dr) return null;
    const since = this.rest.standingSince;
    const standing = since != null && fix.time - since > 2500;
    if (standing || (p.speed < PULL_SPEED && p.offset >= 15)) void this.restFinder.lookAt(fix.lngLat, Date.now()).catch(() => null);
    const ev = this.rest.update(this.restInput(p, fix));
    if (ev?.kind === 'start') this.onRestStart(ev.rest);
    return ev;
  }

  private onRestStart(rest: Resting) {
    this.paintRest(rest);
    this.camCtl?.restStarted();
    this.el.pretrip.hidden = true;
    if (this.settings.voice) this.say(this.persona.restStart(rest.place?.kind ?? null), false, true);
  }

  /**
   * Driving off after a rest stop: after a longer one, "Welcome back" and the next instruction
   * (or the way back, if the car is off the route: it comes with the new route).
   */
  private onRestEnd(duration: number, p: Progress, prompts: Prompt[]) {
    this.paintRest(null);
    this.camCtl?.restEnded();
    if (duration < 45_000) return;
    const hello = this.persona.resume();
    if (!p.onRoute) {
      this.resumeLine = { text: hello, until: Date.now() + PULL_OUT_MS + 30_000 };
      return;
    }
    if (prompts.some((x) => x.kind !== 'speed')) {
      this.say(hello, false);
      return;
    }
    this.say(`${hello} ${this.instruction(p.next, p.distToNext > 300 ? p.distToNext : null)}`.trim(), false);
  }

  /** "Resume now" on the card: guidance carries on at once (from here, if the car is off the route). */
  private resumeFromRest() {
    const fix = this.lastFix;
    const ev = this.rest.resumeNow(fix?.time ?? Date.now());
    const p = this.engine.progress;
    if (ev?.kind !== 'end' || !p) return;
    this.onRestEnd(Infinity, p, []);
    if (!p.onRoute && fix && !this.sim && !this.demo && !p.nearDestination) void this.reroute(fix, true);
  }

  private paintRest(rest: Resting | null) {
    const card = this.el.restCard;
    if (!rest) {
      card.hidden = true;
      card.replaceChildren();
      return;
    }
    const w = restWords(this.L);
    const kind: RestKind | undefined = rest.place?.kind;
    const icon = kind === 'fuel' ? ICON.fuel : kind === 'rest' ? ICON.coffee : kind === 'parking' ? ICON.parking : kind === 'building' ? ICON.building : ICON.pause;
    const go = h('button', { type: 'button', class: 'btn btn-primary pretrip-start', id: 'rest-resume' }, w.resume);
    go.addEventListener('click', () => this.resumeFromRest());
    card.dataset.kind = kind ?? 'stopped';
    // × puts the card away; the rest stop goes on (guidance carries on when the car drives off).
    const close = h('button', { type: 'button', class: 'mini', id: 'rest-close', html: ICON.close, 'aria-label': this.tr('close'), title: this.tr('close') });
    close.addEventListener('click', () => (card.hidden = true));
    card.replaceChildren(
      h('div', { class: 'pretrip-head' }, h('strong', {}, w.title), close),
      h(
        'ul',
        { class: 'pretrip-list' },
        h('li', {}, h('span', { class: 'pretrip-ico', html: icon }), h('span', { class: 'rest-where' }, h('span', {}, kind ? w[kind] : w.stopped), rest.place?.name ? h('small', {}, rest.place.name) : null)),
      ),
      h('p', { class: 'pretrip-wait' }, w.hint),
      go,
    );
    card.hidden = false;
  }

  /**
   * The kind of road the car is on: from the map's own roads where they are loaded, else from the
   * route (an expressway, or a main or minor road by how fast the router expects it).
   */
  private roadTierAt(p: Progress): RoadTier {
    const roads = (this.mapOnTomTom ? this.ttAligner : this.osmAligner).roads;
    const t = this.demo || ARTIFACT ? null : tierAt(roads.near(p.snapped, 25), p.snapped, p.heading);
    if (t) return t;
    if (this.engine.speed.highwayAt?.(p.s)) return 'highway';
    const cur = this.engine.route?.steps[p.next.index - 1];
    const v = cur && cur.duration > 0 ? cur.distance / cur.duration : 0;
    return v > 19 ? 'highway' : v > 9 ? 'major' : 'minor';
  }

  /** Petrol stations, charging points, rest areas and car parks from the downloaded places, right by p. */
  private async restFromPlaces(p: LngLat): Promise<RestPlace | null> {
    const svc = this.placesSvc;
    if (!svc.available || !svc.covers(p)) return null;
    const cats: [PlaceCategory, RestKind, number][] = [
      ['fuel', 'fuel', 50],
      ['ev', 'fuel', 40],
      ['rest', 'rest', 150],
      ['parking', 'parking', 50],
    ];
    const hits = await Promise.all(
      cats.map(([cat, kind, r]) =>
        svc.client
          .near([p], r, cat, 2)
          .then((hs): RestPlace | null => (hs[0] ? { kind, ...(hs[0].name ? { name: hs[0].name } : {}) } : null))
          .catch(() => null),
      ),
    );
    return bestRestPlace(hits);
  }

  /** An Overpass answer, trying each server in turn. */
  private async overpassJson(query: string, signal: AbortSignal): Promise<{ elements?: { tags?: Record<string, string> }[] }> {
    if (this.demo) return {};
    let last: unknown;
    for (const url of overpassList(this.settings)) {
      try {
        const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'data=' + encodeURIComponent(query), signal });
        if (!res.ok) throw new Error(`Overpass ${res.status}`);
        return (await res.json()) as { elements?: { tags?: Record<string, string> }[] };
      } catch (e) {
        if ((e as Error).name === 'AbortError') throw e;
        last = e;
      }
    }
    throw last instanceof Error ? last : new Error('Overpass unavailable');
  }

  /** The check card goes once the car is on its way (or after a minute). */
  private syncPretrip(p: Progress) {
    const card = this.el.pretrip;
    if (card.hidden || this.predrive) return;
    const shown = Number(card.dataset.shownAt) || 0;
    if (p.speed > 8.3) card.dataset.moving = String((Number(card.dataset.moving) || 0) + 1);
    if (Date.now() - shown > 60_000 || Number(card.dataset.moving) > 8) {
      card.hidden = true;
      card.dataset.moving = '0';
    }
  }

  /** The drive camera's recordings, to play beside the map, save or delete. */
  private async openRecordings() {
    const c = this.camCtl;
    if (!c) return;
    const m = await import('./ui/driveReplay');
    await m.openRecordings({ api: c.api, style: () => this.map.map.getStyle(), units: () => this.settings.units });
  }

  /** The drive camera, where the app has one (Android), or the browser checks' stand-in. */
  private async setUpDriveCam() {
    const api = await driveCam().catch(() => null);
    if (!api) return;
    this.camCtl = new DriveCamController(api, {
      mode: () => this.settings.driveCam,
      quality: () => this.settings.driveCamQuality,
      ask: (q) => this.askDriveCam(q),
      note: (text, ms) => toast(text, ms ?? 5000),
      paint: () => this.paintRec(),
    });
    this.paintRec();
  }

  /** The camera button (shown while driving with the drive camera on), and the REC chip while it records. */
  private paintRec(_s?: DriveCamState) {
    const e = this.el;
    const c = this.camCtl;
    const st = c?.state;
    const on = !!st?.recording;
    e.dcBtn.hidden = !c || this.settings.driveCam === 'off';
    e.dcBtn.classList.toggle('is-recording', on);
    e.dcBtn.setAttribute('aria-label', on ? 'Stop the drive camera' : 'Start the drive camera');
    e.recChip.hidden = !on;
    window.clearInterval(this.recTimer);
    if (!on) {
      this.recArmed = 0;
      return;
    }
    const paint = () => {
      const ms = st?.startedAt ? Date.now() - st.startedAt : (st?.elapsedMs ?? 0);
      e.recChip.replaceChildren(h('span', { class: 'rec-dot', 'aria-hidden': 'true' }), this.recArmed ? 'Tap again to stop' : `REC ${formatClock(ms)}`);
      e.recChip.classList.toggle('is-armed', !!this.recArmed);
      e.recChip.setAttribute('aria-label', this.recArmed ? 'Tap again to stop recording' : `Drive camera recording, ${formatClock(ms)}`);
    };
    paint();
    this.recTimer = window.setInterval(paint, 1000);
  }

  /** The drive camera's question, while the car stands; unanswered in time counts as no. */
  private askDriveCam(q: { title: string; text: string; yes: string; no: string; timeoutMs: number }): Promise<boolean | null> {
    return new Promise((resolve) => {
      let answer: boolean | null = null;
      const yes = h('button', { value: 'yes', class: 'btn btn-primary', type: 'submit' }, q.yes);
      const no = h('button', { value: 'no', class: 'btn btn-ghost', type: 'submit' }, q.no);
      const form = h('form', { method: 'dialog' }, h('h2', {}, q.title), h('p', { class: 'hint' }, q.text), h('menu', {}, no, yes));
      const dlg = h('dialog', { class: 'settings dc-ask', 'aria-label': q.title }, form) as HTMLDialogElement;
      document.body.append(dlg);
      const timer = window.setTimeout(() => dlg.close(), q.timeoutMs);
      dlg.addEventListener('close', () => {
        window.clearTimeout(timer);
        answer = dlg.returnValue === 'yes' ? true : dlg.returnValue === 'no' ? false : null;
        dlg.remove();
        resolve(answer);
      });
      dlg.showModal();
    });
  }

  private endNav() {
    this.pendingSwap = null;
    this.camCtl?.driveEnded();
    this.predrive = 0;
    this.predriveHeldSim = false;
    this.rest.reset();
    this.restFinder.reset();
    this.paintRest(null);
    this.resumeLine = { text: '', until: 0 };
    this.routeSaid = { text: '', at: null, time: 0 };
    this.map.setPulsing(false);
    // Website mode: a newer build that arrived during the drive opens now.
    if (NATIVE) void import('./native/appMode').then((m) => m.applyPending(this.modeHooks()));
    const run = this.testRun;
    this.stopTest();
    if (run) window.setTimeout(() => showTestResult(run, () => void this.runTestDrive(run.drive)), 400);
    this.source?.stop();
    this.source = null;
    this.sim = null;
    window.clearInterval(this.drTimer);
    this.tunnels.stop();
    this.tunnelCard.hide();
    this.tolls.stop();
    this.map.setTolls([]);
    this.el.tollChip.hidden = true;
    this.speedData.stop();
    this.map.setCameras([]);
    this.el.camChip.hidden = true;
    this.el.alertChip.hidden = true;
    this.el.rrCard.hidden = true;
    this.el.pretrip.hidden = true;
    if (!this.navSimulated && !this.demo) this.saveClockAtEnd();
    this.talkUntil = 0;
    this.wake.off();
    this.voice.stop();
    this.engine.route = null;
    this.traffic.setRoute(null);
    this.setAlts([]);
    this.hideFaster();
    this.el.trafficChip.hidden = true;
    this.hideTrafficCard();
    this.panel.hide();
    this.activeJ = null;
    this.lastFix = null;
    if (ARTIFACT && this.demo) this.myPos = buildDemo().start;
    if (this.myPos && (!this.demo || ARTIFACT)) this.map.setPuck(this.myPos, 0);
    this.map.setManeuver(null, null);
    this.showSteps = false;
    if (navigator.onLine) this.refreshMapSource();
    this.setView('directions');
    this.renderDirEditor();
    if (this.routes.length) {
      this.map.showRoutes(this.routes, this.selected);
      this.map.fit(routeBounds(this.routes), this.overviewPadding());
    }
    this.computeRoutes();
  }

  private say(text: string, urgent = true, duringRest = false) {
    // The check before a long drive is heard to the end: anything else waits (or is dropped).
    if (this.predrive) return;
    // Nothing about the road while the car stands at a rest stop.
    if (this.rest.resting && !duringRest) return;
    // Guidance does not wait for a joke to finish: it cuts in.
    if (!urgent && Date.now() < this.talkUntil) urgent = true;
    this.talkUntil = 0;
    this.lastSayAt = Date.now();
    this.voice.speak(speechText(text, this.L), LANGS[this.L].speechLang, urgent);
  }

  /* ================================================================ staying alert */

  private syncAlertSettings() {
    this.alertWatch.config = {
      focusMin: this.settings.focusLimit,
      talk: this.settings.talkMode,
      detect: this.settings.drowsyDetect,
      refreshMin: this.settings.refreshMelody,
      highwayOnly: this.settings.focusRoads === 'highway',
    };
  }

  /**
   * The driving clock as the drive ends, and whether it ended at a petrol station, R&R, car park or
   * restaurant (5 minutes there is a break before the next drive). Not known yet: a look now.
   */
  private saveClockAtEnd() {
    const fix = this.lastFix;
    const known = this.rest.resting?.place ?? (fix && !fix.dr ? this.restFinder.at(fix.lngLat) : null);
    const snap = this.alertWatch.snapshot(Date.now(), !!known);
    saveDriveClock(snap);
    if (known !== undefined || !fix || fix.dr) return;
    void this.restFinder
      .lookAt(fix.lngLat, Date.now())
      .then((place) => {
        const cur = loadDriveClock();
        if (place && cur && cur.at === snap.at) saveDriveClock({ ...cur, atPlace: true });
      })
      .catch(() => null);
  }

  /** The refresh melody on long highway stretches, a different one each time. */
  private playMelody() {
    if (this.view !== 'nav' || this.rest.resting || this.predrive) return;
    this.voice.melody(this.melodyN++);
  }

  /** The refresh melody from Settings, to hear it (even with the voice muted). */
  private sampleMelody() {
    this.voice.unlock();
    const was = this.voice.enabled;
    this.voice.enabled = true;
    this.voice.melody(this.melodyN++);
    this.voice.enabled = was;
  }

  /** The jokes, facts and riddles, loaded the first time they are needed. */
  private deck(): Promise<TalkDeck> {
    this.deckLoad ??= Promise.all([import('./talk/en'), import('./talk/ms'), import('./talk/ja')]).then(([en, ms, ja]) => new TalkDeck({ en: en.EN_TALK, ms: ms.MS_TALK, ja: ja.JA_TALK }));
    return this.deckLoad;
  }

  /**
   * Each fix: the driving clock, the driving read for signs of tiredness, and the reminders and
   * talk that are due, at quiet moments between the guidance.
   */
  private alertTick(p: Progress, fix: Fix, prompted: boolean) {
    const route = this.engine.route;
    if (!route || this.view !== 'nav') return;
    // The simulator's clock runs as fast as its drive.
    const rate = this.sim?.factor ?? 1;
    if (this.alertLastFix && fix.time > this.alertLastFix) this.alertClock += (fix.time - this.alertLastFix) * rate;
    this.alertLastFix = fix.time;
    const now = Date.now();
    const d = new Date();
    const brg = route.line.bearingAt(p.s, 20);
    const side = p.offset > 0.05 ? Math.sign(angleDiff(brg, bearing(p.snapped, fix.lngLat))) : 0;
    const traffic = this.traffic.onRoute.some((i) => i.s - p.s < 1200 && i.endS > p.s - 200);
    const steady =
      p.onRoute && !fix.dr && fix.accuracy <= 20 && p.speed >= 16.7 && p.distToNext >= 400 && !p.junction && !p.tunnel && !(p.toll && p.toll.dist < 700) && !traffic && !p.nearDestination && !this.arrivedAnnounced;
    const quiet =
      !prompted &&
      p.onRoute &&
      p.distToNext > 1200 &&
      p.timeToNext > 45 &&
      !this.panel.visible &&
      !(p.toll && p.toll.dist < 2200) &&
      !p.speedo.camera &&
      now - this.lastSayAt > 8000 &&
      now - this.tv.lastAt > 8000 &&
      p.remaining > 3000 &&
      !this.arrivedAnnounced;
    // On an expressway: from the route's road classes, or a limit of 100 km/h or more here.
    const lim = p.speedo.limit;
    const highway = !!this.engine.speed.highwayAt?.(p.s) || (!!lim && this.engine.speed.isHighway(lim, p.s));
    const events = this.alertWatch.update({
      now: this.alertClock,
      hour: d.getHours() + d.getMinutes() / 60,
      speed: p.speed,
      steady,
      lateral: steady ? p.offset * side : null,
      headingDev: steady && fix.heading != null ? angleDiff(brg, fix.heading) : null,
      quiet,
      highway,
      // A rest stop at a petrol station, R&R, car park or restaurant: 5 minutes there is a break.
      restingAtPlace: this.rest.resting?.place && fix.time >= this.rest.resting.since ? (fix.time - this.rest.resting.since) * rate : null,
    });
    for (const ev of events) {
      if (ev.kind === 'rested') toast(restedText(this.L), 4000);
      else if (ev.kind === 'talk') void this.sayTalk(ev.reason);
      else if (ev.kind === 'refresh') this.playMelody();
      else void this.sayAlertEvent(ev, p.s);
    }
    this.paintAlertChip();
  }

  /** The next rest area along the route (R&R, services), from the category search, kept for a few minutes. */
  private async restAhead(s: number): Promise<RestAhead | null> {
    const route = this.engine.route;
    if (!route || this.demo) return null;
    const c = this.restCache;
    if (c && Date.now() - c.at < 5 * 60_000 && s - c.s < 1500) return c.rest && c.rest.dist - (s - c.s) > 300 ? { ...c.rest, dist: c.rest.dist - (s - c.s) } : null;
    const cat = CATEGORIES.find((x) => x.id === 'rest');
    if (!cat) return null;
    const found = await Promise.race([
      this.cats.alongRoute(cat, route, s, this.L, this.settings.units).catch(() => [] as CategoryPlace[]),
      new Promise<CategoryPlace[]>((r) => window.setTimeout(() => r([]), 5000)),
    ]);
    const next = found.filter((x) => x.alongS != null && x.alongS > s + 300).sort((a, b) => a.alongS! - b.alongS!)[0];
    const rest = next ? { name: next.name, dist: next.alongS! - s } : null;
    this.restCache = { at: Date.now(), s, rest };
    return rest;
  }

  /** A break reminder or a tiredness warning: its sound, then the words. */
  private async sayAlertEvent(ev: Exclude<AlertEvent, { kind: 'talk' } | { kind: 'rested' } | { kind: 'refresh' }>, s: number) {
    const rest = await this.restAhead(s);
    if (this.view !== 'nav') return;
    const units = this.settings.units;
    const L = this.L;
    const text =
      ev.kind === 'limit' ? limitSpeech(ev.driven, rest, L, units) : ev.kind === 'remind' ? remindSpeech(ev.driven, ev.level, rest, L, units) : drowsySpeech(ev.signs, L, rest, units);
    const drowsy = ev.kind === 'drowsy';
    this.voice.alert(drowsy || (ev.kind === 'remind' && ev.level === 3) ? 'wake' : 'camera');
    window.setTimeout(() => {
      if (this.view !== 'nav') return;
      this.say(this.persona.attention(text), drowsy);
      this.alertWatch.said(this.alertClock);
    }, drowsy ? 1200 : 520);
    // On the screen, the first two sentences (the chip says the rest).
    toast(text.split(/(?<=[.。])\s*/).slice(0, 2).join(' '), 6000);
  }

  /** A joke, a fact or a riddle (its answer a few seconds later). */
  private async sayTalk(reason: 'tired' | 'drowsy' | 'often') {
    const deck = await this.deck();
    const topics = (this.settings.talkTopics ?? []) as TalkTopic[];
    const pick = deck.next(this.L, topics);
    if (!pick || this.view !== 'nav' || !this.voice.enabled) return;
    const L = this.L;
    const q = typeof pick.item === 'string' ? pick.item : pick.item[0];
    const intro = this.talkedThisDrive ? '' : `${this.persona.attention(talkIntro(reason, L))} `;
    this.talkedThisDrive = true;
    const text = `${intro}${talkLead(pick.topic, L, pick.n)} ${q}`;
    // Each one is said twice, so it is not missed while driving.
    const again = sayAgain(q, L);
    this.say(text, false);
    this.say(again, false);
    const perChar = L === 'ja' ? 140 : 70;
    const both = text.length + again.length;
    this.talkUntil = Date.now() + both * perChar + 900;
    if (typeof pick.item !== 'string') {
      // The answer a few seconds after the question, at a moment the guidance is not speaking.
      const answer = `${answerLead(L)} ${pick.item[1]}`;
      const answerAgain = sayAgain(pick.item[1], L);
      const sayAnswer = (tries: number) => {
        if (this.view !== 'nav') return;
        // A quiet moment first; on a busy stretch a shorter one, and in the end after what is playing.
        if (tries > 0 && Date.now() - this.lastSayAt < (tries > 5 ? 2500 : 1200)) {
          window.setTimeout(() => sayAnswer(tries - 1), 3000);
          return;
        }
        this.say(answer, false);
        this.say(answerAgain, false);
        this.talkUntil = Date.now() + (answer.length + answerAgain.length) * perChar + 700;
      };
      window.setTimeout(() => sayAnswer(10), both * perChar + 7000);
    }
  }

  /** One joke, fact or riddle, from Settings, to hear what the talk sounds like. */
  private async sampleTalk(topics: TalkTopic[], lang: LangCode) {
    this.voice.unlock();
    const pick = (await this.deck()).next(lang, topics);
    if (!pick) return toast(topics.length && !isHand(lang) ? 'Jokes, riddles and facts are in English, Malay and Japanese for now.' : 'Choose at least one topic.', 4000);
    const speech = LANGS[lang].speechLang;
    const q = typeof pick.item === 'string' ? pick.item : pick.item[0];
    const text = `${talkLead(pick.topic, lang, pick.n)} ${q}`;
    const was = this.voice.enabled;
    this.voice.enabled = true;
    this.voice.speak(text, speech, true);
    this.voice.speak(sayAgain(q, lang), speech, false);
    if (typeof pick.item !== 'string') {
      this.voice.speak(`${answerLead(lang)} ${pick.item[1]}`, speech, false);
      this.voice.speak(sayAgain(pick.item[1], lang), speech, false);
    }
    this.voice.enabled = was;
    toast(typeof pick.item === 'string' ? q : `${q} ${pick.item[1]}`, 6000);
  }

  /** "Time for a break · 2 h 05" (or the signs of tiredness), with a button for the rest areas ahead. */
  private paintAlertChip() {
    const chip = this.el.alertChip;
    const d = new Date();
    const st = this.alertWatch.state(this.alertClock, d.getHours() + d.getMinutes() / 60);
    if (!st.due && !st.drowsy) {
      delete this.closedAlert.alert;
      if (!chip.hidden) chip.hidden = true;
      return;
    }
    const w = chipWords(this.L);
    const time = drivenWords(st.driven, this.L);
    const state = st.drowsy ? 'drowsy' : 'due';
    // Closed: until the break has been taken, or signs of tiredness come up after a closed reminder.
    if (this.closedAlert.alert === state) {
      if (!chip.hidden) chip.hidden = true;
      return;
    }
    const key = `${state}|${time}|${this.L}`;
    if (chip.dataset.key !== key) {
      chip.dataset.key = key;
      chip.dataset.state = state;
      const find = h('button', { type: 'button', class: 'alert-find' }, w.find);
      find.addEventListener('click', () => this.findRestAreas());
      chip.replaceChildren(
        h('span', { class: 'alert-ico', html: ICON.coffee }),
        h('span', { class: 'alert-line' }, h('span', { class: 'alert-title' }, st.drowsy ? w.drowsy : w.due), h('span', { class: 'alert-time' }, h('span', { class: 'alert-driving' }, `${w.driving} `), time)),
        find,
        this.alertClose('alert', state, chip),
      );
      chip.setAttribute('aria-label', `${st.drowsy ? w.drowsy : w.due}, ${w.driving} ${time}`);
    }
    if (chip.hidden) chip.hidden = false;
  }

  /** The rest areas along the route ahead, from the break chip. */
  private findRestAreas() {
    const cat = CATEGORIES.find((x) => x.id === 'rest');
    if (!cat || this.view !== 'nav') return;
    this.navOverlay = 'search';
    this.results = [];
    void this.runAlongRoute(cat);
  }

  /**
   * The R&R guide: the next R&R on the route once it is within 2 km (see src/nav/restGuide.ts), on
   * a card with how far, which side and what it has. The voice says only "In 2 kilometres, there
   * is an R&R." and again about 1 km before it, each in a gap between the turn-by-turn prompts.
   * Stop here makes it the next stop, so the route turns off into it and the exit's guidance brings
   * the car in.
   */
  private paintRestGuide(p: Progress, busy: boolean) {
    const card = this.el.rrCard;
    const route = this.engine.route;
    if (!route || !this.settings.restGuide || this.view !== 'nav') {
      if (!card.hidden) card.hidden = true;
      return;
    }
    if (!this.restGuideLoading && (this.restGuideRoute !== route || (p.s > this.restGuideTo - 10_000 && this.restGuideTo < route.line.length)))
      void this.loadRestAreas(route, p.s);
    for (const a of this.restGuide.within(p.s, 5000)) void this.restFacilities(a);
    const call = this.restGuide.at(p.s);
    if (!call) {
      if (!card.hidden) card.hidden = true;
      return;
    }
    const a = call.area;
    const side = a.off <= 45 ? 'over' : a.side;
    const gap = !busy && !this.rest.resting && Date.now() - this.lastSayAt > 2500;
    // Not just before the next maneuver's own prompt (the first call goes ahead once it is late).
    const soon = this.guidanceSoon(p);
    if (call.say && gap && (!soon || call.dist < REST_GUIDE_LATE)) {
      this.restGuide.markSaid(a.id, call.dist);
      this.say(restGuideSpeech(call.dist, this.L, this.settings.units), false);
    } else if (call.near && gap && !soon) {
      this.restGuide.markNear(a.id);
      this.say(restGuideSpeech(call.dist, this.L, this.settings.units), false);
    }
    const w = restGuideWords(this.L);
    // Too close to change lanes for its exit: the card stays, without the button.
    const canStop = call.dist > 250;
    const key = `${a.id}|${a.facilities.join(',')}|${canStop}|${side}|${this.L}`;
    if (card.dataset.key !== key) {
      card.dataset.key = key;
      const go = h('button', { type: 'button', class: 'rr-go' }, w.stop);
      go.addEventListener('click', () => this.stopAtRest(a, side));
      const close = h('button', { type: 'button', class: 'mini chip-close', html: ICON.close, 'aria-label': this.tr('close'), title: this.tr('close') });
      close.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.restGuide.close(a.id);
        card.hidden = true;
      });
      const facs = a.facilities.map((f) => h('span', { class: `rr-fac is-${f}`, title: w.facilities[f], 'aria-label': w.facilities[f], html: FACILITY_ICON[f] }));
      card.replaceChildren(
        h('span', { class: 'rr-ico', html: ICON.coffee }),
        h(
          'span',
          { class: 'rr-line' },
          h('span', { class: 'rr-top' }, h('span', { class: 'rr-name' }, a.name || this.tr('cat_rest')), h('span', { class: 'rr-dist' })),
          h('span', { class: 'rr-sub' }, h('span', { class: 'rr-side' }, w.side[side]), ...facs),
        ),
        canStop ? go : '',
        close,
      );
    }
    const dist = formatDistance(call.dist, this.settings.units);
    const distEl = card.querySelector<HTMLElement>('.rr-dist');
    if (distEl && distEl.textContent !== dist) distEl.textContent = dist;
    card.setAttribute('aria-label', `${a.name || this.tr('cat_rest')}, ${dist}, ${w.side[side]}`);
    if (card.hidden) card.hidden = false;
  }

  /** The next maneuver's guidance is about to speak (the R&R guide waits for a gap). */
  private guidanceSoon(p: Progress): boolean {
    return guidanceSoon(p.distToNext, p.speed);
  }

  /** The rest areas along the route ahead, for the R&R guide; looked for again further on, or after a failed try. */
  private async loadRestAreas(route: Route, fromS: number) {
    const cat = CATEGORIES.find((x) => x.id === 'rest');
    if (!cat) return;
    this.restGuideLoading = true;
    this.restGuideRoute = route;
    let failed = false;
    try {
      const raw = await Promise.race([
        this.cats.rawAlongRoute(cat, route, fromS).catch(() => {
          failed = true;
          return [] as RawPoi[];
        }),
        new Promise<RawPoi[]>((r) =>
          window.setTimeout(() => {
            failed = true;
            r([]);
          }, 10_000),
        ),
      ]);
      // Looked for 60 km on; after a failed try, again 5 km on.
      this.restGuideTo = fromS + (failed ? 15_000 : 60_000);
      if (this.engine.route !== route) return;
      const skip = [...this.remainingStops().map((x) => x.lngLat), ...(this.trip.destination ? [this.trip.destination.lngLat] : [])];
      if (!failed || raw.length) this.restGuide.setAreas(restAreasAlong(route, raw, fromS, skip));
    } finally {
      this.restGuideLoading = false;
    }
  }

  /** What is around a rest area: a petrol station, a charger, food (once, a few km before it). */
  private async restFacilities(a: RestArea) {
    if (this.restFacilitiesAsked.has(a.id)) return;
    this.restFacilitiesAsked.add(a.id);
    const found: Facility[] = [];
    await Promise.all(
      (['fuel', 'ev', 'food'] as const).map(async (id) => {
        const cat = CATEGORIES.find((x) => x.id === id);
        if (!cat) return;
        const raw = await this.cats.provider.query(cat, [a.lngLat], 300).catch(() => [] as RawPoi[]);
        if (raw.some((r) => haversine(r.lngLat, a.lngLat) <= 300)) found.push(id);
      }),
    );
    this.restGuide.addFacilities(a.id, found);
  }

  /** Stop here: the R&R becomes the next stop and the route turns off into it. */
  private stopAtRest(a: RestArea, side: 'left' | 'right' | 'over') {
    this.restGuide.choose(a.id);
    this.el.rrCard.hidden = true;
    this.say(restGoingSpeech(a.name, side, this.L), true);
    this.addStopWhileDriving({ name: a.name || this.tr('cat_rest'), sub: this.tr('cat_rest'), lngLat: a.lngLat, kind: 'rest' });
  }

  /** Toll plazas found on the active route: the voice reminder and the icons on the map. */
  private onTolls(plazas: TollPlaza[]) {
    this.engine.setTolls(plazas);
    this.map.setTolls(this.settings.tollAlerts ? plazas.map((p) => p.at) : []);
  }

  /** Speed alerts as Settings has them: how warnings come, the margin, and the camera warnings. */
  private syncSpeedSettings() {
    const w = this.engine.speed;
    w.mode = this.settings.speedAlerts;
    w.margin = this.settings.speedMargin;
    w.cameras = this.settings.speedCams;
    w.highway = this.settings.speedHighway;
    w.town = this.settings.speedTown;
  }

  /** New speed data for the active route: the engine's warnings and the cameras on the map. */
  private onSpeedInfo(info: SpeedInfo) {
    this.engine.setSpeedInfo(info);
    this.map.setCameras(this.settings.speedCams ? info.cameras.map((c) => c.at) : []);
  }

  /** The speed, the limit and how they stand, in the look's own instrument. */
  private paintMeter(p: Progress) {
    this.meter.update({
      kmh: p.speed * 3.6,
      units: this.settings.units,
      state: this.settings.speedAlerts === 'off' ? null : p.speedo,
      theme: this.settings.theme,
      margin: this.settings.speedMargin,
      label: { limit: speedWords(this.L).limit },
    });
  }

  /** A speed warning: its sound, then the words (unless Settings wants the sound only). */
  private sayAlert(pr: Prompt, text: string) {
    const k = pr.speed!.kind;
    this.voice.alert(k === 'speedOver' || k === 'cameraOver' ? 'over' : k === 'speedNear' ? 'near' : 'camera');
    if (this.settings.speedAlerts === 'tone' && (k === 'speedNear' || k === 'speedOver')) return;
    window.setTimeout(() => this.say(text, k === 'speedOver' || k === 'cameraOver'), k === 'speedOver' || k === 'cameraOver' ? 520 : 420);
  }

  /**
   * The speed camera or average speed check coming up, as a slim line at the top with the other alerts:
   * "Speed camera · 600 m · 110", or inside an average speed check "Average speed 104 · 3.2 km · 110".
   */
  private paintCamChip(p: Progress) {
    const chip = this.el.camChip;
    const sp = p.speedo;
    const words = speedWords(this.L);
    const units = this.settings.units;
    let key = '';
    let id = '';
    let parts: (string | HTMLElement)[] = [];
    let label = '';
    let state = 'ok';
    if (this.settings.speedCams && sp.check && (sp.check.inside || sp.check.dist < 800)) {
      const c = sp.check;
      const lim = c.check.limit ?? sp.limit?.kmh ?? null;
      const avg = c.average != null ? speedIn(c.average, units) : null;
      const dist = formatDistance(c.dist, units);
      state = avg != null && lim != null && c.average! > lim ? 'over' : 'ok';
      id = `chk|${c.check.id}`;
      key = `chk|${c.check.id}|${c.inside}|${dist}|${avg}|${state}`;
      // Before it: "Average speed check · 400 m". Inside: "Average speed 104 · 3.2 km" (what is left of it).
      parts = c.inside
        ? [h('span', { class: 'cam-title' }, avg != null ? words.average : words.check), avg != null ? h('span', { class: 'cam-dist' }, String(avg)) : '', h('span', { class: 'cam-ends' }, dist)]
        : [h('span', { class: 'cam-title' }, words.check), h('span', { class: 'cam-dist' }, dist)];
      if (lim != null) parts.push(h('span', { class: 'cam-limit' }, String(speedIn(lim, units))));
      label = `${words.check}, ${c.inside && avg != null ? `${words.average} ${avg}, ` : ''}${dist}${lim != null ? `, ${words.limit} ${speedIn(lim, units)}` : ''}`;
    } else if (this.settings.speedCams && sp.camera) {
      const c = sp.camera;
      const lim = c.cam.limit ?? sp.limit?.kmh ?? null;
      const dist = formatDistance(c.dist, units);
      state = sp.speeding === 'over' ? 'over' : 'ok';
      id = `cam|${c.cam.id}`;
      key = `cam|${c.cam.id}|${dist}|${lim}|${state}`;
      parts = [h('span', { class: 'cam-title' }, words.camera), h('span', { class: 'cam-dist' }, dist)];
      if (lim != null) parts.push(h('span', { class: 'cam-limit' }, String(speedIn(lim, units))));
      label = `${words.camera}, ${dist}${lim != null ? `, ${words.limit} ${speedIn(lim, units)}` : ''}`;
    }
    if (!key || this.closedAlert.cam === id) {
      if (!key) delete this.closedAlert.cam;
      if (!chip.hidden) chip.hidden = true;
      return;
    }
    if (chip.dataset.key !== key) {
      chip.dataset.key = key;
      chip.dataset.state = state;
      chip.replaceChildren(h('span', { class: 'cam-ico-wrap', html: cameraSvg() }), h('span', { class: 'cam-line' }, ...parts), this.alertClose('cam', id, chip));
      chip.setAttribute('aria-label', label);
    }
    if (chip.hidden) chip.hidden = false;
  }

  /**
   * The toll plaza coming up, as a slim line at the top with the other alerts: "Plaza Tol Sungai Besi ·
   * 800 m · Touch 'n Go", from where the reminder starts until the plaza is passed.
   */
  private paintTollChip(p: Progress) {
    const chip = this.el.tollChip;
    const t = this.settings.tollAlerts ? p.toll : null;
    if (!t || this.closedAlert.toll === t.plaza.id) {
      if (!t) delete this.closedAlert.toll;
      if (!chip.hidden) chip.hidden = true;
      return;
    }
    const pay = tollPayLabel(this.tollPay(t.plaza));
    const title = tollTitle(t.plaza.name, this.L);
    const dist = formatDistance(t.dist, this.settings.units);
    const key = `${t.plaza.id}|${title}|${dist}|${pay}`;
    if (chip.dataset.key !== key) {
      chip.dataset.key = key;
      chip.replaceChildren(
        h('span', { class: 'toll-ico-wrap', html: tollSvg() }),
        h('span', { class: 'toll-line' }, h('span', { class: 'toll-title' }, title), h('span', { class: 'toll-dist' }, dist), pay ? h('span', { class: 'toll-pay' }, pay) : ''),
        this.alertClose('toll', t.plaza.id, chip),
      );
      chip.setAttribute('aria-label', `${title}, ${dist}${pay ? `, ${pay}` : ''}`);
    }
    if (chip.hidden) chip.hidden = false;
  }

  /** New tunnel detail for the active route: engine, map and the simulator's GPS gaps. */
  private onTunnels(spans: TunnelSpan[]) {
    this.engine.setTunnels(spans);
    this.map.setTunnels(spans);
    if (this.sim) this.sim.outages = this.outagesFor(spans);
  }

  /** How the map follows the car: speed, the next turn, the panels, and a close-up at a split. */
  private followOpts(p: Progress): FollowOptions {
    return { speed: p.speed, distToNext: p.distToNext, padding: this.followPadding(), close: this.closeWeightFor(p) };
  }

  /** Along-route positions of the splits and turns the map zooms in on, for one route. */
  private closeFor: { route: Route; junctions: JunctionCandidate[]; s: number[] } | null = null;

  private closeTargets(route: Route): number[] {
    const js = this.engine.junctions;
    if (this.closeFor?.route === route && this.closeFor.junctions === js) return this.closeFor.s;
    const at = new Set<number>(js.map((c) => c.s));
    for (const st of route.steps) {
      const bends = !!st.modifier && st.modifier !== 'straight';
      if (CLOSE_UP_AT.has(st.type) || ((st.type === 'continue' || st.type === 'new name') && bends)) at.add(st.s);
    }
    const list = [...at].sort((a, b) => a - b);
    this.closeFor = { route, junctions: js, s: list };
    return list;
  }

  /**
   * The close-up at dividers, ramps, exits, entrances, junctions and turns: the map zooms in to
   * 20 m as one comes up and back out once it is behind (0 = normal, 1 = all the way in).
   */
  private closeWeightFor(p: Progress): number {
    const route = this.engine.route;
    if (!route || !this.settings.closeUp || !p.onRoute || p.arrived) return 0;
    let w = 0;
    for (const at of this.closeTargets(route)) {
      const d = at - p.s;
      if (d > 600) break;
      if (d < -200) continue;
      w = Math.max(w, closeWeight(d, p.speed));
    }
    return w;
  }

  /** The other roads at the split coming up, for the map: per junction, once its OSM detail is in. */
  private forkKey = '';
  private forkCache = new Map<string, ForkLine[]>();

  private syncForks(p: Progress) {
    const route = this.engine.route;
    const cand = route && this.settings.closeUp && p.onRoute ? this.engine.junctions.find((c) => p.s >= c.s - 600 && p.s <= c.s + 90) : undefined;
    const osm = cand ? this.osmReady.get(JunctionDataCache.key(cand.location)) ?? null : null;
    const key = cand ? `${cand.id}|${cand.location[0].toFixed(5)},${cand.location[1].toFixed(5)}|${osm ? 'osm' : '-'}` : '';
    if (key === this.forkKey) return;
    this.forkKey = key;
    if (!route || !cand || !osm) {
      this.map.setForks([]);
      return;
    }
    let lines = this.forkCache.get(key);
    if (!lines) {
      try {
        lines = buildScene(route, cand, osm, { lang: this.L }).forks ?? [];
      } catch (err) {
        console.warn('[junction] no fork lines', err);
        lines = [];
      }
      if (this.forkCache.size > 24) this.forkCache.clear();
      this.forkCache.set(key, lines);
    }
    this.map.setForks(lines);
  }

  private outagesFor(spans: TunnelSpan[]): [number, number][] {
    return spans.filter(isMajor).map((t) => [t.fromS + 15, t.toS - 10]);
  }

  private lastFix: Fix | null = null;

  private onFix(fix: Fix) {
    if (this.pendingSwap) this.trySwap();
    const p = this.engine.update(fix);
    const route = this.engine.route;
    if (!p || !route) return;
    this.lastFix = fix;
    this.myPos = fix.lngLat;
    if (!this.sim && !fix.dr && Math.random() < 0.05) rememberPosition(fix.lngLat);
    const units = this.settings.units;

    this.map.setPuck(p.snapped, p.heading);
    this.map.setProgress(p.s);
    if (p.next.index !== this.lastStepIdx) {
      this.lastStepIdx = p.next.index;
      this.map.setManeuver(route, p.next);
      if (this.navOverlay === 'steps') this.renderSheet();
    }
    this.map.follow(p.snapped, p.heading, this.followOpts(p));
    // In a close-up the route is drawn to the width of the road the car is on.
    this.map.setRoadTier(this.roadTierAt(p));
    this.keepCarInView(p);
    this.syncForks(p);
    this.paintRecenter();

    this.driveSimLanes(p);
    // The time to the next maneuver, slowed by the traffic ahead as the arrival time is.
    const tr = this.trafficNow(p);
    const slower = tr && p.remainingTime > 0 ? Math.max(1, tr.time / p.remainingTime) : 1;
    this.banner.update(p.next, p.after, p.distToNext, this.L, units, true, p.lane, p.timeToNext * slower);
    this.syncRouteBar(p.s);
    this.paintEta(p, tr);
    this.tunnelCard.update(this.settings.tunnelAlerts ? p.tunnel : null, { lang: this.L, units, theme: this.themeFor(route), dr: p.dr });
    this.paintMeter(p);

    // Nothing is announced while the check before a long drive is being said, so nothing is
    // missed: the prompts come once it is over. Moving off towards a turn close by ends it.
    if (this.predrive && p.speed > 5 && p.distToNext < 300) this.endPredrive(this.predrive, true);
    // At a rest stop nothing about the road is said (no turn repeated while the car stands).
    const restEv = this.restTick(p, fix);
    const prompts = this.predrive || this.rest.resting ? [] : this.engine.prompts(p);
    if (restEv?.kind === 'end') this.onRestEnd(restEv.duration, p, prompts);
    for (const pr of prompts) {
      const text = this.promptText(pr);
      if (pr.kind === 'speed') {
        this.sayAlert(pr, text);
      } else if (pr.kind === 'laneWrong') {
        if (!this.simLaneWarnedAt) this.simLaneWarnedAt = performance.now();
        this.voice.chime();
        window.setTimeout(() => this.say(text), 420);
      } else {
        // "Now" prompts and lane warnings interrupt; advance notices queue behind what is playing.
        this.say(text, pr.kind === 'laneLate' || pr.kind === 'arrived' || (pr.kind === 'maneuver' && pr.distance == null));
      }
    }
    this.testRun?.progress(p, prompts, this.settings.tunnelAlerts);
    // Live traffic: what is due to be asked, warnings for what is ahead, a faster route on offer.
    this.traffic.tick(p.s);
    if (!prompts.length && !this.rest.resting) this.trafficVoice(p);
    this.paintTrafficChip(p);
    this.paintTollChip(p);
    this.paintCamChip(p);
    this.alertTick(p, fix, prompts.length > 0 || !!this.rest.resting);
    this.paintRestGuide(p, prompts.length > 0);
    this.syncPretrip(p);
    this.prefetchVoice(p);
    if (Date.now() - this.fasterCheckedAt > 3000 && !this.rest.resting) this.checkFaster();
    if (p.stopsPassed > this.stopsPassed) {
      this.stopsPassed = p.stopsPassed;
      toast(describeStep(route.steps.find((st) => st.waypoint === p.stopsPassed) ?? p.next, this.L).action);
    }
    try {
      this.handleJunction(p);
    } catch (err) {
      console.error('[junction] view failed', err);
    }

    // Arrival: "your destination is 300 metres ahead" as the car comes near (a prompt above), and
    // "we have arrived" at the destination itself; navigation ends a few seconds after, or once
    // the car has been parked for half a minute in the last 300 m (saying how far it still is).
    if (prompts.some((x) => x.kind === 'arrived')) {
      this.arrivedAnnounced = true;
      toast(this.promptText(prompts.find((x) => x.kind === 'arrived')!), 5000);
    }
    if (p.nearDestination || this.arrivedAnnounced) {
      this.stillSince = p.speed < 1.5 ? this.stillSince || Date.now() : 0;
      const parked = this.stillSince > 0 && Date.now() - this.stillSince > 30_000;
      if ((this.arrivedAnnounced || parked) && !this.endingNav) {
        this.endingNav = true;
        if (!this.arrivedAnnounced) {
          const msg = this.persona.butler ? this.persona.stoppedNear(p.remaining) : stoppedNearSpeech(p.remaining, this.L, this.settings.units);
          this.say(msg);
          toast(msg, 5000);
        }
        window.setTimeout(() => this.view === 'nav' && this.endNav(), this.arrivedAnnounced ? 6000 : 4000);
      }
    }

    // Inside the arrival zone (car parks, side streets) leaving the route is expected. So it is at a
    // rest stop, standing still (GPS wanders), and pulling in to or slowly out of a petrol station,
    // rest area or car park; and off the route at low speed, a new route at most every 20 s.
    const holdReroute = this.rest.holdReroute(this.restInput(p, fix)) || (p.speed < PULL_SPEED && Date.now() - this.lastReroute < 20_000);
    if (p.offRoute && !this.sim && !this.demo && !p.nearDestination && !this.arrivedAnnounced && !holdReroute) {
      if (!this.rerouting && !this.switchToAlternative(fix)) this.reroute(fix);
    } else if (!this.rerouting) this.el.reroute.hidden = true;
    if (!this.sim && !this.demo && !this.rest.resting) this.refreshAlternatives(p, fix);

    if (Date.now() - this.lastPrefetch > 15000) this.prefetch(p.s);
  }

  /** Fetch OSM detail for upcoming junctions (a few queries per route). */
  private prefetch(s: number) {
    this.lastPrefetch = Date.now();
    this.tunnels.ensure(s);
    this.tolls.ensure(s);
    this.speedData.ensure(s);
    // Surroundings are heavier: only the next junctions within a few kilometres.
    for (const j of this.engine.junctions.filter((c) => c.s >= s - 50 && c.s - s <= 4000).slice(0, 3)) {
      const redraw = () => {
        if (this.activeJ === j.id) this.showJunction(j, true);
      };
      this.loadSurround(j, redraw);
      this.loadTerrain(j, redraw);
      this.loadGroundMap(j, redraw);
    }
    const upcoming = this.engine.junctions.filter((j) => j.s >= s - 50 && j.s <= s + 12000).slice(0, 12);
    const todo = upcoming.filter((j) => !this.osmReady.has(JunctionDataCache.key(j.location)));
    if (!todo.length) return;
    this.jdata.prefetch(todo.map((j) => j.location));
    for (const j of todo) {
      this.loadDetail(j, () => {
        if (this.activeJ === j.id) this.showJunction(j, true);
      });
    }
  }

  private showJunction(cand: JunctionCandidate, force = false) {
    const route = this.engine.route;
    if (!route || (this.jvDismissed === cand.id && !force)) return;
    this.layoutJv();
    const scene = this.sceneFor(route, cand);
    this.testRun?.junctionShown(cand, scene);
    this.panel.show(scene, this.themeFor(route), {
      night: isNight(this.settings),
      lang: this.L,
      units: this.settings.units,
      total: cand.s - cand.showFromS,
      elevation: this.settings.jvElevation,
    });
  }

  private handleJunction(p: Progress) {
    if (p.junction) {
      const cand = p.junction.cand;
      if (this.activeJ !== cand.id) {
        this.activeJ = cand.id;
        if (
          !this.osmReady.has(JunctionDataCache.key(cand.location)) ||
          !this.surroundReady.has(SurroundCache.key(cand.location)) ||
          !this.terrainReady.has(TerrainCache.key(cand.location))
        )
          this.prefetch(p.s);
        this.showJunction(cand);
      }
      if (this.panel.visible) this.panel.setDistance(p.junction.dist);
    } else if (this.activeJ) {
      this.activeJ = null;
      this.panel.hide();
    }
  }

  /**
   * The route through each junction: orange from where its junction view comes up, then dark
   * orange for the 100 m either side of the split, so the junction itself stands out.
   */
  private paintJunctions() {
    const zones: RouteZone[] = [];
    for (const c of this.engine.junctions) {
      const coreFrom = Math.max(c.showFromS, c.s - JUNCTION_CORE);
      if (coreFrom > c.showFromS) zones.push([c.showFromS, coreFrom, 'approach']);
      zones.push([coreFrom, c.s + JUNCTION_CORE, 'core']);
    }
    this.map.setJunctionZones(zones);
  }

  /** Drives on `r` from `startS` metres along it: guidance, map, junctions, tunnels and the next prompt. */
  private applyRoute(r: Route, startS: number) {
    this.trip.stops = this.remainingStops();
    this.stopsPassed = 0;
    this.routes = [r];
    this.selected = 0;
    this.engine.setRoute(r, detectJunctions(r), startS);
    this.engine.laneMode = this.settings.laneAlerts;
    this.engine.tunnelAlerts = this.settings.tunnelAlerts;
    this.engine.tollVoice = this.settings.tollVoice;
    this.syncSpeedSettings();
    this.tunnels.setRoute(r);
    this.tolls.setRoute(r);
    this.speedData.setRoute(r);
    this.traffic.setRoute(r, startS);
    this.pendingSwap = null;
    this.finishAlignment([r]);
    this.hideFaster();
    if (this.sim) {
      this.sim.route = r;
      this.sim.jumpTo(startS);
    }
    this.map.showRoutes([r], 0);
    this.paintJunctions();
    this.map.setProgress(startS);
    if (this.navDest) this.map.setDestination(this.navDest, this.trip.destination?.bearing ?? null);
    this.activeJ = null;
    this.lastStepIdx = -1;
    this.prefetch(startS);
    const next = r.steps.find((st) => st.s > startS + 5 && st.type !== 'depart');
    if (!next) return;
    const back = this.resumeLine.until > Date.now() ? this.resumeLine.text : '';
    this.resumeLine = { text: '', until: 0 };
    // The same turn as the last new route began with, a moment ago (rerouting again on the way out
    // of a car park, or GPS wandering): not said again.
    const turn = this.instruction(next, null);
    const last = this.routeSaid;
    const again = !back && turn === last.text && !!last.at && haversine(last.at, next.location) < 60 && Date.now() - last.time < 120_000;
    this.routeSaid = { text: turn, at: next.location, time: Date.now() };
    if (again) return;
    this.say(`${back || this.persona.newRoute()} ${this.instruction(next, next.s - startS > 200 ? next.s - startS : null)}`.trim());
  }

  /**
   * Off the route, onto one of the alternatives kept ready: switch to it at once, with no wait
   * for the router (and no connection needed). The old route becomes an alternative in turn.
   */
  private switchToAlternative(fix: Fix): boolean {
    if (!this.alts.length || this.remainingStops().length) return false;
    const m = matchAlternative(this.alts, fix.lngLat, fix.heading ?? null, Math.max(35, Math.min(80, fix.accuracy * 1.5)));
    if (!m) return false;
    this.takeAlternative(m.route, m.s);
    const p = this.engine.update(fix);
    const eta = p?.eta.toLocaleTimeString(localeOf(this.L), { hour: '2-digit', minute: '2-digit' });
    toast(`On an alternative route${eta ? `, arriving ${eta}` : ''}.`, 4000);
    // Fresh alternatives from here soon.
    this.altsAt = Date.now() - 100_000;
    return true;
  }

  /** Drive on one of the alternatives from `s` along it; the route left behind becomes an alternative. */
  private takeAlternative(r: Route, s: number) {
    const old = this.engine.route;
    this.setAlts([...this.alts.filter((x) => x !== r), ...(old ? [old] : [])].slice(0, 3));
    this.lastReroute = Date.now();
    this.applyRoute(r, s);
  }

  private setAlts(list: Route[]) {
    this.alts = list;
    this.traffic.setAlternatives(list);
    this.finishAlignment(list);
  }

  /** Routes lined up with the map only as far as its road tiles came in time: the rest follows. */
  private finishAlignment(routes: Route[]) {
    for (const r of routes) {
      const al = this.alignerOf(r);
      if (!al) continue;
      void al.complete(r).then((full) => full && this.alignedRoute(r, full));
    }
  }

  /** A route now lined up all the way takes the place of the partly lined-up one, wherever it is. */
  private alignedRoute(from: Route, to: Route) {
    const pt = this.planTraffic.get(from);
    if (pt) this.planTraffic.set(to, pt);
    if (this.view !== 'nav') {
      const i = this.routes.indexOf(from);
      if (i < 0) return;
      this.routes[i] = to;
      if (this.view === 'directions') {
        this.map.showRoutes(this.routes, this.selected);
        this.drawTraffic();
      }
      return;
    }
    if (this.alts.includes(from)) this.setAlts(this.alts.map((a) => (a === from ? to : a)));
    if (this.engine.route === from) {
      this.pendingSwap = { from, to };
      this.trySwap();
    }
  }

  /**
   * Drives on the fully lined-up route from here. It is the same route (only its far end moved
   * onto the map's roads), so guidance carries on as it was: no new prompt, same alternatives.
   * Not in the middle of a junction view; it waits for the next position after it.
   */
  private trySwap() {
    const sw = this.pendingSwap;
    if (!sw) return;
    if (this.view !== 'nav' || this.engine.route !== sw.from) {
      this.pendingSwap = null;
      return;
    }
    if (this.activeJ || this.rerouting) return;
    this.pendingSwap = null;
    const r = sw.to;
    const p = this.engine.progress;
    const at = p ? r.line.project(p.snapped, Math.max(0, p.s - 300), p.s + 300) : null;
    const s = at && at.dist < 30 ? at.s : (p?.s ?? 0);
    this.engine.replaceRoute(r, detectJunctions(r), s);
    this.tunnels.setRoute(r);
    this.tolls.setRoute(r);
    this.speedData.setRoute(r);
    const eta = this.traffic.eta;
    this.traffic.setRoute(r, s);
    if (eta) this.traffic.seed(eta);
    if (this.sim) this.sim.route = r;
    this.routes = [r];
    this.selected = 0;
    this.map.showRoutes([r], 0);
    this.paintJunctions();
    this.map.setProgress(s);
    // The turn arrow is drawn again from the new line at the next position.
    this.lastStepIdx = -1;
    this.prefetch(s);
  }

  /**
   * Keeps up to three alternatives ready from where the car is: every two minutes or 3 km while
   * on the route (single-destination trips; the router only gives alternatives between two points).
   */
  private refreshAlternatives(p: Progress, fix: Fix) {
    const route = this.engine.route;
    if (this.altsBusy || !route || !this.navDest || this.remainingStops().length || !p.onRoute || p.remaining < 1500) return;
    if (Date.now() - this.altsAt < 120_000 && Math.abs(p.s - this.altsFromS) < 3000) return;
    this.altsBusy = true;
    this.altsAt = Date.now();
    this.altsFromS = p.s;
    this.router
      .route({ origin: fix.lngLat, destination: this.navDest, bearing: fix.heading, destinationBearing: this.trip.destination?.bearing ?? null, alternatives: true, avoid: this.settings.avoid })
      .then((res) => {
        if (this.engine.route === route) this.setAlts(distinctAlternatives(route, res.routes));
      })
      .catch(() => {
        /* no connection: keep the ones we have */
      })
      .finally(() => (this.altsBusy = false));
  }

  /** The part of the map not covered by the guidance panels, the alerts and the bottom cards (insets in CSS px). */
  private visibleMapArea() {
    const H = window.innerHeight;
    const g = this.el.guide.getBoundingClientRect();
    let bottom = H - 70;
    for (const el of [this.el.foot.querySelector('.eta'), this.el.sim, this.el.recChip]) {
      if (!el || (el as HTMLElement).hidden) continue;
      const r = el.getBoundingClientRect();
      if (r.height > 0) bottom = Math.min(bottom, r.top);
    }
    if (this.landscape()) return { top: 0, bottom: H - bottom, left: g.width, right: 0 };
    // The alerts hang under the guide (outside its box, so the map does not jump when one comes).
    let top = this.el.guide.hidden ? 0 : g.bottom;
    for (const el of this.el.alerts.children) {
      const r = (el as HTMLElement).hidden ? null : el.getBoundingClientRect();
      if (r && r.height > 0) top = Math.max(top, r.bottom);
    }
    return { top, bottom: H - bottom, left: 0, right: 0 };
  }

  /**
   * While the map is moved away from the car: when the car icon comes close to the edge of the
   * visible map (or leaves it), or after 25 s of driving without touching the map, go back to
   * following it, centred and turned to the direction of travel. A finger on the map within the
   * last 4 s means the user is looking around, so it waits.
   */
  private keepCarInView(p: Progress) {
    if (this.map.isFollowing || this.map.sinceGesture < 4000) return;
    const area = this.visibleMapArea();
    const w = window.innerWidth - area.left - area.right;
    const h = window.innerHeight - area.top - area.bottom;
    const margin = Math.max(36, Math.min(80, Math.min(w, h) * 0.12));
    const where = this.map.puckPlacement(area, margin);
    if (where === 'edge' || where === 'out' || (p.speed > 3 && this.map.sinceGesture > 25_000)) {
      this.map.startFollowing();
      this.map.followNow(p.snapped, p.heading, this.followOpts(p));
      this.paintRecenter();
    }
  }

  private async reroute(fix: Fix, force = false) {
    if (this.rerouting || (!force && Date.now() - this.lastReroute < 8000) || !this.navDest) return;
    this.rerouting = true;
    this.lastReroute = Date.now();
    this.el.reroute.hidden = false;
    try {
      const res = await this.router.route({
        origin: fix.lngLat,
        destination: this.navDest,
        via: this.remainingStops().map((p) => p.lngLat),
        viaBearings: this.remainingStops().map((p) => p.bearing ?? null),
        bearing: fix.heading,
        destinationBearing: this.trip.destination?.bearing ?? null,
        avoid: this.settings.avoid,
      });
      const r = res.routes[0];
      if (res.warnings.length) toast(res.warnings[0], 5000);
      this.applyRoute(r, 0);
      // The other routes from here are the new alternatives.
      this.setAlts(distinctAlternatives(r, res.routes.slice(1)));
      this.altsAt = Date.now();
      this.altsFromS = 0;
    } catch (err) {
      toast(`Reroute failed: ${(err as Error).message}`);
    } finally {
      this.rerouting = false;
      this.el.reroute.hidden = true;
    }
  }

  /* ================================================================ live traffic */

  private locale(): string {
    return localeOf(this.L);
  }

  private clock(d: Date): string {
    return d.toLocaleTimeString(this.locale(), { hour: '2-digit', minute: '2-digit' });
  }

  /**
   * Live traffic on the map, when it is on (not in the demo or the preview): while driving or
   * choosing a route only that route's own (its slow or closed stretches and their icons),
   * otherwise the congestion colours on every road and the incidents in view as well.
   */
  private syncTrafficFlow() {
    const on = !ARTIFACT && !this.demo && this.traffic.live;
    const routeOnly = this.view === 'nav' || this.view === 'directions';
    this.trafficLayer.setFlow(on ? this.traffic.tomtom.flowTiles(this.flowVariant, isNight(this.settings)) : null);
    this.trafficLayer.setRouteOnly(routeOnly);
    // The congestion colours show through the route line (route only, there are none under it).
    this.map.setRouteSeeThrough(on && !routeOnly);
    this.drawTraffic();
  }

  /**
   * The incidents on the map: while driving, those on the route (live, ahead of the car); on the
   * route screen, those along the route chosen (what TomTom counted when it planned it, and the
   * live incidents known around it); and all of them in view, for the rest.
   */
  private drawTraffic() {
    if (ARTIFACT || this.demo || !this.traffic.live) return this.trafficLayer.setIncidents([], [], null);
    if (this.view === 'nav') {
      const route = this.engine.route;
      return this.trafficLayer.setIncidents(this.traffic.incidents, route ? this.traffic.onRoute : [], route);
    }
    const chosen = (this.view === 'directions' && this.routes[this.selected]) || null;
    this.trafficLayer.setIncidents(this.traffic.incidents, chosen ? this.chosenRouteTraffic(chosen) : [], chosen);
  }

  /**
   * The route bar under the banner: the route being driven (a new one, after a reroute, brings
   * its traffic again) and the car's place on it.
   */
  private syncRouteBar(s: number) {
    const bar = this.banner.bar;
    if (bar.setRoute(this.engine.route, this.engine.junctions)) this.paintRouteBarTraffic();
    bar.setProgress(s);
  }

  /**
   * The traffic on the route bar: the same as on the map while driving (none without live
   * traffic), with the road conditions above it, and the news naming its roads (with traffic news on).
   */
  private paintRouteBarTraffic() {
    const route = this.engine.route;
    const bar = this.banner.bar;
    if (bar.badge !== incidentIconUrl) bar.badge = incidentIconUrl;
    const news = route && this.settings.trafficNews && !this.demo && !ARTIFACT ? this.traffic.routeNews : [];
    const live = route && !ARTIFACT && !this.demo && this.traffic.live;
    bar.setTraffic(live ? barTraffic(route, this.traffic.onRoute, this.traffic.liveToS) : []);
    bar.setEvents(route ? barEvents(route, live ? this.traffic.onRoute : [], live ? this.traffic.liveToS : Infinity, news, this.engine.progress?.s ?? 0) : []);
  }

  /** The last route screen traffic worked out, kept while neither the route nor the incidents change. */
  private chosenTraffic: { route: Route; incidents: Incident[]; along: RouteIncident[] } | null = null;

  private chosenRouteTraffic(route: Route): RouteIncident[] {
    const c = this.chosenTraffic;
    if (c && c.route === route && c.incidents === this.traffic.incidents) return c.along;
    const along = plannedTraffic(route, this.traffic.incidents);
    this.chosenTraffic = { route, incidents: this.traffic.incidents, along };
    return along;
  }

  /** Browsing the map: the incidents in view. */
  private browseTraffic() {
    if (this.view === 'nav' || ARTIFACT || this.demo) return;
    const b = this.map.map.getBounds();
    this.traffic.browse([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], this.map.map.getZoom());
  }

  /** New traffic (incidents, travel times, news): map, arrival time, traffic chip, faster route, lists. */
  private onTraffic() {
    const route = this.view === 'nav' ? this.engine.route : null;
    this.drawTraffic();
    if (route) this.paintRouteBarTraffic();
    const p = this.engine.progress;
    if (route && p) {
      this.paintEta(p);
      this.paintTrafficChip(p);
      this.checkFaster();
    }
    if ((this.view === 'nav' && this.navOverlay === 'traffic') || this.view === 'traffic') {
      const top = this.el.sheet.scrollTop;
      this.renderSheet();
      this.el.sheet.scrollTop = top;
    }
  }

  /**
   * Time to go and the traffic delay from where the car is (and to the next stop), with live
   * traffic: TomTom's travel time for the route when it is fresh, else the delays the incidents
   * ahead report. Null without fresh traffic.
   */
  private trafficNow(p: Progress): { time: number; delay: number; stopTime: number | null } | null {
    if (!this.traffic.live) return null;
    const now = Date.now();
    const stopBase = p.nextStop ? Math.max(0, (p.nextStop.eta.getTime() - now) / 1000) : null;
    const eta = this.traffic.eta;
    if (eta && now - eta.at <= TRAFFIC_FRESH && eta.fromS <= p.s + 100) {
      const r = trafficRemaining(eta, p.remainingTime);
      return { ...r, stopTime: stopBase == null ? null : trafficRemaining(eta, stopBase).time };
    }
    const route = this.engine.route;
    if (route?.trafficAware) {
      // TomTom's own route times already count the traffic: the incidents are not added on top.
      const delay = (route.trafficDelay ?? 0) * (route.duration > 0 ? Math.min(1, p.remainingTime / route.duration) : 0);
      return delay >= 60 ? { time: p.remainingTime, delay, stopTime: stopBase } : null;
    }
    if (now - this.traffic.incidentsAt <= TRAFFIC_FRESH) {
      const delay = incidentDelayAhead(this.traffic.onRoute, p.s);
      if (delay >= 60) {
        const stopDelay = p.nextStop ? incidentDelayAhead(this.traffic.onRoute, p.s, p.s + p.nextStop.dist) : 0;
        return { time: p.remainingTime + delay, delay, stopTime: stopBase == null ? null : stopBase + stopDelay };
      }
    }
    return null;
  }

  /**
   * The arrival panel: the time left and the arrival time side by side, both large; the time
   * left in the traffic's colour (green with live traffic and a clear road, then amber, red, dark
   * red as the delay grows; plain with no live traffic to go by). Under the time left the distance
   * and the delay, under the clock "arrival"; the next stop, if any, on a small line below.
   */
  private paintEta(p: Progress, tr = this.trafficNow(p)) {
    const units = this.settings.units;
    const left = tr?.time ?? p.remainingTime;
    const now = Date.now();
    const known =
      this.traffic.live && (now - this.traffic.incidentsAt <= TRAFFIC_FRESH || (!!this.traffic.eta && now - this.traffic.eta.at <= TRAFFIC_FRESH) || !!this.engine.route?.trafficAware);
    const delay = tr && tr.delay >= 60 ? tr.delay : 0;
    const share = delay / Math.max(60, tr?.time ?? left);
    const level = delay ? (share >= 0.25 ? 'major' : share >= 0.1 ? 'moderate' : 'minor') : known ? 'clear' : 'none';
    const arrive = this.clock(new Date(now + left * 1000));
    const dist = formatDistance(p.remaining, units);
    const stop = p.nextStop
      ? `${this.tr('stop')} ${p.nextStop.number}: ${this.clock(tr?.stopTime != null ? new Date(now + tr.stopTime * 1000) : p.nextStop.eta)} · ${formatDistance(p.nextStop.dist, units)}`
      : '';
    const key = [formatDuration(left), arrive, dist, level, delay ? minutes(delay) : 0, stop, this.L].join('|');
    if (key === this.etaKey) return;
    this.etaKey = key;
    // Numbers large, their units and any AM/PM small.
    const parts = (text: string, re: RegExp) =>
      text
        .split(re)
        .filter((x) => x.trim())
        .map((x) => (/\d/.test(x) ? x.trim() : h('small', { class: x.trim() === 'min' ? 'u-min' : '' }, x.trim())));
    const dur = formatDuration(left);
    const cap = h('span', { class: `eta-cap${delay ? ' has-delay' : ''}` }, h('span', { class: 'eta-dist' }, dist));
    if (delay) cap.append(h('span', { class: `eta-traffic is-${level}`, title: tt(this.L, 'trafficDelay', { m: minutes(delay) }) }, `+${formatDuration(delay)}`));
    this.el.etaMain.replaceChildren(
      h('span', { class: `eta-stat eta-left is-${level}` }, h('span', { class: `eta-val${/\dh/.test(dur.replace(/ /g, '')) ? ' has-h' : ''}` }, ...parts(dur, /(\d+)/)), cap),
      h('span', { class: 'eta-stat eta-arr' }, h('span', { class: 'eta-val' }, ...parts(arrive, /([\d:.]+)/)), h('span', { class: 'eta-cap' }, this.tr('arrival'))),
    );
    this.el.etaSub.textContent = stop;
    this.el.etaSub.hidden = !stop;
  }
  private etaKey = '';

  /**
   * The traffic voice guide, one thing at a time and never over a turn prompt:
   *  - a warning for trouble on the route 3 km ahead at speed (1.5 km in town), with the delay,
   *    and a short reminder at 500 m;
   *  - "Traffic is clearing" once through a slow stretch;
   *  - at the start, what traffic adds and when you arrive; later, the new arrival time when
   *    fresh traffic moves it by 5 minutes or more;
   *  - news naming a road on the route (the faster route offer speaks for itself, see checkFaster).
   */
  private trafficVoice(p: Progress) {
    if (this.predrive) return;
    if (!this.settings.trafficAlerts || !p.onRoute || p.arrived || p.nearDestination || this.arrivedAnnounced) return;
    const tv = this.tv;
    const now = Date.now();
    const L = this.L;
    const units = this.settings.units;
    const live = this.traffic.live;
    // The slow stretches the car is driving through, to say when they are behind it.
    if (live) for (const i of this.traffic.onRoute) if (p.s >= i.s && p.s < i.endS && clearsAfter(i)) tv.inside.set(i.id, i.endS);
    for (const [id, endS] of tv.inside) {
      if (p.s <= endS + 30) continue;
      tv.inside.delete(id);
      const more = this.traffic.onRoute.some((i) => i.endS > p.s && i.s - p.s < 300 && clearsAfter(i));
      if (!tv.inside.size && !more) tv.clearPending = true;
    }
    if (now - tv.lastAt < 6000) return;
    const say = (raw: string, chime = false) => {
      tv.lastAt = now;
      const text = this.persona.attention(raw);
      if (!chime) return this.say(text, false);
      this.voice.chime();
      window.setTimeout(() => this.say(text, false), 420);
    };
    // Trouble ahead.
    if (live) {
      const reach = p.speed > 16 ? 3000 : 1500;
      for (const i of this.traffic.onRoute) {
        const d = i.s - p.s;
        if (d > reach) break;
        if (d < 150 || !worthWarning(i)) continue;
        if (d <= TRAFFIC_CARD_WITHIN) {
          if (tv.near.has(i.id)) continue;
          tv.near.add(i.id);
          const first = !this.trafficWarned.has(i.id);
          this.trafficWarned.add(i.id);
          return say(first ? warningSpeech(i, d, L, units) : nearSpeech(i.kind, d, L, units), true);
        }
        if (this.trafficWarned.has(i.id)) continue;
        this.trafficWarned.add(i.id);
        return say(warningSpeech(i, d, L, units), true);
      }
    }
    // The rest waits while a turn is coming up.
    if (p.distToNext < 400) return;
    if (tv.clearPending) {
      tv.clearPending = false;
      return say(clearSpeech(L));
    }
    const tr = this.trafficNow(p);
    if (tr && p.remaining > 2000) {
      const arrival = now + tr.time * 1000;
      const answered = Math.max(this.traffic.eta?.at ?? 0, Number.isFinite(this.traffic.incidentsAt) ? this.traffic.incidentsAt : 0);
      if (tv.arrival == null) {
        tv.arrival = arrival;
        tv.answered = answered;
        tv.updateAt = now;
        if (now - tv.startedAt < 3 * 60_000) return say(summarySpeech(tr.delay, this.clock(new Date(arrival)), L));
      } else if (answered > tv.answered) {
        // Only right after new traffic came in, so a change is the traffic's doing.
        tv.answered = answered;
        const change = (arrival - tv.arrival) / 1000;
        if (Math.abs(change) >= 300 && now - tv.updateAt > 5 * 60_000) {
          tv.arrival = arrival;
          tv.updateAt = now;
          return say(etaChangeSpeech(change, this.clock(new Date(arrival)), L));
        }
      }
    }
    // News naming a road on the route (after the summary, or a minute in without live traffic).
    if (this.settings.trafficNews && now - tv.newsAt > 10 * 60_000 && (tv.arrival != null || !live || now - tv.startedAt > 60_000)) {
      const fresh = this.traffic.routeNews.find((n) => !tv.news.has(n.link) && now - Date.parse(n.published) < 2 * 3600_000);
      if (fresh) {
        for (const n of this.traffic.routeNews) tv.news.add(n.link);
        tv.newsAt = now;
        const road = fresh.roads.find((r) => this.traffic.roads.includes(r)) ?? fresh.roads[0];
        return say(newsSpeech(fresh.title, road ? roadName(road) : '', L));
      }
    }
  }

  /**
   * Above the arrival time: the next incident on the route, or news naming its roads. Within
   * 500 m of an incident (and while driving through it) the chip opens into a card with the details.
   */
  private paintTrafficChip(p: Progress) {
    const chip = this.el.trafficChip;
    const L = this.L;
    const live = this.traffic.live;
    const ahead = live ? this.traffic.onRoute.filter((i) => i.endS > p.s) : [];
    const near = ahead.find((i) => i.s - p.s <= TRAFFIC_CARD_WITHIN && !this.cardClosed.has(i.id));
    if (near) {
      this.paintTrafficCard(near, p);
      chip.hidden = true;
      chip.dataset.key = '';
      return;
    }
    this.hideTrafficCard();
    const next = ahead[0];
    const news = this.traffic.routeNews.length;
    const id = next ? `i|${next.id}` : news ? 'news' : '';
    if (!id) delete this.closedAlert.traffic;
    let key = '';
    // The chip opens the traffic list; its × closes it until the next incident.
    const fill = (...inner: HTMLElement[]) => {
      chip.innerHTML = '';
      chip.append(h('button', { type: 'button', class: 'tc-open' }, ...inner), this.alertClose('traffic', id, chip));
    };
    if (id && this.closedAlert.traffic === id) {
      key = '';
    } else if (next) {
      const d = next.s - p.s;
      const where = d <= 30 ? tt(L, 'now') : tt(L, 'inDist', { d: formatDistance(d, this.settings.units) });
      const delay = next.delay >= 60 ? ` · ${tt(L, 'delay', { m: minutes(next.delay) })}` : '';
      const text = `${kindName(L, next.kind)} · ${where}${delay}`;
      key = `i|${next.id}|${text}`;
      if (chip.dataset.key !== key) {
        chip.style.setProperty('--tc', incidentColor(next));
        fill(h('img', { class: 'tc-icon', src: incidentIconUrl(next.kind), alt: '' }), h('span', { class: 'tc-text' }, text));
      }
    } else if (news) {
      key = `n|${news}|${L}`;
      if (chip.dataset.key !== key) {
        chip.style.removeProperty('--tc');
        fill(h('span', { class: 'tc-ico', html: ICON.news }), h('span', { class: 'tc-text' }, `${tt(L, 'newsRoute')} (${news})`));
      }
    }
    chip.dataset.key = key;
    chip.hidden = !key;
  }

  /** The popup card for an incident within 500 m: what it is, how far (or how much is left), the delay, where. */
  private paintTrafficCard(i: RouteIncident, p: Progress) {
    const card = this.el.trafficCard;
    const L = this.L;
    const units = this.settings.units;
    if (this.cardId !== `${i.id}|${L}`) {
      this.cardId = `${i.id}|${L}`;
      card.innerHTML = '';
      card.style.setProperty('--tc', incidentColor(i));
      const close = h('button', { class: 'mini tcard-close', type: 'button', html: ICON.close, 'aria-label': this.tr('close') });
      close.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.cardClosed.add(i.id);
        this.hideTrafficCard();
        if (this.engine.progress) this.paintTrafficChip(this.engine.progress);
      });
      // One slim line: what, how far, the delay. The rest is a tap away in the traffic list.
      card.append(
        h('img', { class: 'tcard-icon', src: incidentIconUrl(i.kind), alt: '' }),
        h(
          'span',
          { class: 'tcard-line' },
          h('strong', { class: 'tcard-title' }, kindName(L, i.kind)),
          h('b', { class: 'tcard-dist' }),
          i.delay >= 60 ? h('span', { class: 'tcard-facts' }, tt(L, 'delay', { m: minutes(i.delay) })) : null,
        ),
        close,
      );
      card.title = [i.description, i.from && i.to ? tt(L, 'from', { a: i.from, b: i.to }) : ''].filter(Boolean).join(' · ');
      card.hidden = false;
      // Pops open from the chip.
      card.classList.remove('is-in');
      void card.offsetWidth;
      card.classList.add('is-in');
    }
    const d = i.s - p.s;
    const dist = card.querySelector('.tcard-dist');
    const text = d > 15 ? tt(L, 'ahead', { d: formatDistance(d, units) }) : tt(L, 'left', { d: formatDistance(Math.max(0, i.endS - p.s), units) });
    if (dist && dist.textContent !== text) dist.textContent = text;
  }

  private hideTrafficCard() {
    if (!this.cardId && this.el.trafficCard.hidden) return;
    this.cardId = '';
    this.el.trafficCard.hidden = true;
  }

  /** Offers one of the prepared alternatives when live traffic makes it clearly faster. */
  private checkFaster() {
    this.fasterCheckedAt = Date.now();
    const p = this.engine.progress;
    if (!p || !this.engine.route || !this.traffic.live || this.remainingStops().length || !p.onRoute) return this.hideFaster();
    const best = fasterAlternative(this.traffic.altEtas, p.snapped, Date.now());
    if (!best) return this.hideFaster();
    const declined = this.fasterDeclined.get(best.route);
    if (declined != null && best.save < declined + 300) return this.hideFaster();
    const isNew = this.faster?.route !== best.route;
    const text = tt(this.L, 'fasterShort', { via: best.route.summary || '…', m: minutes(best.save) });
    // A new offer starts its countdown (Settings: 10, 15 or 30 s, or none); the same one keeps counting.
    const total = Math.max(0, this.settings.fasterSwitch || 0);
    this.faster = isNew || !this.faster ? { route: best.route, s: best.s, save: best.save, left: total, total } : { ...this.faster, s: best.s, save: best.save };
    const el = this.el.faster;
    // Same offer as on screen: leave the buttons alone (a tap may be under way).
    if (!isNew && !el.hidden && el.dataset.text === text) return;
    el.dataset.text = text;
    const take = h('button', { class: `btn btn-primary fa-take${total ? ' is-counting' : ''}`, type: 'button' }, tt(this.L, 'switch'));
    if (total) take.append(h('span', { class: 'fa-count' }));
    take.addEventListener('click', () => this.takeFaster(false));
    const stay = total
      ? h('button', { class: 'btn btn-ghost fa-stay', type: 'button', 'aria-label': tt(this.L, 'stayLong'), title: tt(this.L, 'stayLong') }, tt(this.L, 'stay'))
      : h('button', { class: 'mini fa-keep', type: 'button', html: ICON.close, 'aria-label': tt(this.L, 'keep'), title: tt(this.L, 'keep') });
    stay.addEventListener('click', () => {
      if (this.faster) this.fasterDeclined.set(this.faster.route, this.faster.save);
      this.hideFaster();
    });
    el.innerHTML = '';
    el.title = tt(this.L, 'faster', { via: best.route.summary || '…', m: minutes(best.save) });
    el.append(h('span', { class: 'fa-ico', html: ICON.bolt }), h('span', { class: 'fa-text' }, text), take, stay);
    el.hidden = false;
    if (total) this.startFasterCountdown();
    if (isNew && this.settings.trafficAlerts) {
      this.tv.lastAt = Date.now();
      this.voice.chime();
      window.setTimeout(() => this.say(this.persona.attention(fasterSpeech(best.save, this.L, total)), false), 420);
    }
  }

  /** Takes the faster route on offer (tapped, or the countdown ran out). */
  private takeFaster(byItself: boolean) {
    const f = this.faster;
    if (!f || this.view !== 'nav') return;
    const pr = f.route.line.project(this.engine.progress?.snapped ?? f.route.line.pointAt(f.s), Math.max(0, f.s - 200));
    this.hideFaster();
    this.takeAlternative(f.route, pr.s);
    toast(tt(this.L, 'switched'), 3500);
    if (byItself && this.settings.trafficAlerts) this.say(this.persona.attention(tt(this.L, 'switched')), false);
  }

  private startFasterCountdown() {
    this.paintFasterCountdown();
    if (this.fasterTimer) return;
    this.fasterTickAt = Date.now();
    this.fasterTimer = window.setInterval(() => this.tickFaster(), 250);
  }

  private stopFasterCountdown() {
    clearInterval(this.fasterTimer);
    this.fasterTimer = 0;
  }

  /** A quarter second of the countdown; it waits while a sheet covers the offer. */
  private tickFaster() {
    const f = this.faster;
    const now = Date.now();
    const dt = (now - this.fasterTickAt) / 1000;
    this.fasterTickAt = now;
    if (!f || !f.total || this.view !== 'nav') return this.stopFasterCountdown();
    if (this.navOverlay || this.el.faster.hidden) return;
    f.left -= dt;
    if (f.left <= 0) return this.takeFaster(true);
    this.paintFasterCountdown();
  }

  private paintFasterCountdown() {
    const f = this.faster;
    const take = this.el.faster.querySelector<HTMLElement>('.fa-take');
    if (!f || !f.total || !take) return;
    const secs = Math.max(1, Math.ceil(f.left));
    const count = take.querySelector('.fa-count');
    if (count && count.textContent !== String(secs)) count.textContent = String(secs);
    take.style.setProperty('--left', String(Math.max(0, Math.min(1, f.left / f.total))));
    take.title = tt(this.L, 'switchIn', { s: String(secs) });
  }

  private hideFaster() {
    this.stopFasterCountdown();
    this.faster = null;
    this.el.faster.hidden = true;
  }

  /** Browsing the map: the traffic sheet (incidents around here and the news). */
  private openTraffic() {
    this.place = null;
    this.setView('traffic');
    this.browseTraffic();
    void this.traffic.refreshNews();
  }

  /** The traffic list: incidents on the route (driving) or in view (browsing), then the news. */
  private renderTraffic(s: HTMLElement, nav: boolean) {
    const L = this.L;
    const close = () => (nav ? this.toggleNavOverlay(null) : this.setView('browse'));
    s.append(this.sheetHead(tt(L, 'traffic'), close));
    const tr = this.traffic;
    const p = nav ? this.engine.progress : null;
    const list = h('div', { class: 'traffic-list' });
    if (!tr.live) {
      list.append(h('p', { class: 'muted' }, tomtomKey(this.settings) ? tt(L, 'liveOff') : tt(L, 'needKey')));
      if (!tomtomKey(this.settings)) {
        const open = h('button', { class: 'btn btn-ghost', type: 'button' }, this.tr('settings'));
        open.addEventListener('click', () => void this.editSettings());
        list.append(h('div', { class: 'sheet-row' }, open));
      }
    } else {
      if (tr.error) list.append(h('p', { class: 'warn' }, tr.error));
      if (nav && p) {
        const now = this.trafficNow(p);
        if (now) {
          list.append(
            h(
              'p',
              { class: 'tl-eta' },
              tt(L, 'arrival', { t: this.clock(new Date(Date.now() + now.time * 1000)) }),
              ' · ',
              now.delay >= 60 ? h('strong', {}, tt(L, 'trafficDelay', { m: minutes(now.delay) })) : tt(L, 'noDelays'),
            ),
          );
        }
        list.append(h('h3', {}, tt(L, 'onRoute')));
        const ahead = tr.onRoute.filter((i) => i.endS > p.s);
        if (!ahead.length) list.append(h('p', { class: 'muted' }, tt(L, 'noIncidents')));
        for (const i of ahead) list.append(this.incidentRow(i, i.s - p.s, true));
      } else {
        list.append(h('h3', {}, tt(L, 'inArea')));
        if (this.map.map.getZoom() < 10) list.append(h('p', { class: 'muted' }, tt(L, 'zoomIn')));
        else {
          const c = this.map.map.getCenter().toArray() as LngLat;
          const near = tr.incidents
            .map((i) => ({ i, d: Math.min(...i.geometry.filter((_, k, a) => k % Math.ceil(a.length / 8) === 0).map((q) => haversine(c, q))) }))
            .sort((a, b) => a.d - b.d)
            .slice(0, 15);
          if (!near.length) list.append(h('p', { class: 'muted' }, tt(L, 'noIncidentsArea')));
          for (const { i, d } of near) list.append(this.incidentRow(i, d, false));
        }
      }
      list.append(h('p', { class: 'tl-source', html: `${TRAFFIC_ATTRIBUTION} · ${tt(L, 'source')}` }));
    }
    if (this.settings.trafficNews && TRAFFIC_NEWS_URL) {
      const onRoute = nav ? tr.routeNews : [];
      if (onRoute.length) {
        list.append(h('h3', {}, tt(L, 'newsRoute')));
        for (const n of onRoute) list.append(this.newsRow(n, true));
      }
      list.append(h('h3', {}, tt(L, 'news')));
      const rest = tr.news.filter((n) => !onRoute.includes(n)).slice(0, 15);
      if (!rest.length && !onRoute.length) list.append(h('p', { class: 'muted' }, tt(L, 'noNews')));
      for (const n of rest) list.append(this.newsRow(n, false));
      if (tr.newsUpdated) list.append(h('p', { class: 'tl-source' }, tt(L, 'updated', { t: this.clock(new Date(tr.newsUpdated)) })));
    }
    s.append(list);
  }

  private incidentRow(i: Incident, dist: number, ahead: boolean): HTMLElement {
    const L = this.L;
    const where = ahead ? (dist <= 30 ? tt(L, 'now') : tt(L, 'inDist', { d: formatDistance(dist, this.settings.units) })) : formatDistance(dist, this.settings.units);
    const head = [kindName(L, i.kind), i.delay >= 60 ? tt(L, 'delay', { m: minutes(i.delay) }) : ''].filter(Boolean).join(' · ');
    const road = i.from && i.to ? tt(L, 'from', { a: i.from, b: i.to }) : i.from || i.to || '';
    const desc = i.description && i.description.toLowerCase() !== kindName('en', i.kind).toLowerCase() ? i.description : '';
    const b = h(
      'button',
      { class: 'tl-row', type: 'button', style: `--tc:${incidentColor(i)}` },
      h('img', { class: 'tc-icon', src: incidentIconUrl(i.kind), alt: '' }),
      h('span', { class: 'tl-body' }, h('strong', {}, head), h('span', { class: 'tl-meta' }, [where, road].filter(Boolean).join(' · ')), desc ? h('span', { class: 'tl-desc' }, desc) : null),
    );
    // Show it on the map (while driving, the map comes back to the car on its own after a while).
    b.addEventListener('click', () => {
      const at = ahead && this.engine.route && 's' in i ? this.engine.route.line.pointAt((i as RouteIncident).s) : i.geometry[0];
      if (this.view === 'nav') this.toggleNavOverlay(null);
      this.map.showPoint(at, this.map.map.getBearing(), 15.5);
    });
    return b;
  }

  private newsRow(n: NewsItem, onRoute: boolean): HTMLElement {
    const L = this.L;
    const mins = Math.max(1, Math.round((Date.now() - Date.parse(n.published)) / 60_000));
    const age = mins < 60 ? `${mins} min` : `${Math.round(mins / 60)} h`;
    return h(
      'a',
      { class: `tl-news${onRoute ? ' is-route' : ''}${n.official ? ' is-official' : ''}`, href: n.link, target: '_blank', rel: 'noopener noreferrer' },
      h('strong', {}, n.official ? h('span', { class: 'tl-official' }, 'LLM') : null, n.title),
      h(
        'span',
        { class: 'tl-meta' },
        [newsKindName(L, n.kind), n.source, tt(L, 'ago', { t: age })].join(' · '),
        ...n.roads.slice(0, 3).map((r) => h('span', { class: 'tl-road' }, roadName(r))),
      ),
    );
  }

  /** What an incident on the map is, when its icon is tapped. */
  private incidentPopup(i: Incident): HTMLElement {
    const L = this.L;
    const road = i.from && i.to ? tt(L, 'from', { a: i.from, b: i.to }) : i.from || i.to || '';
    return h(
      'div',
      { class: 'tp', style: `--tc:${incidentColor(i)}` },
      h('strong', {}, h('img', { class: 'tc-icon', src: incidentIconUrl(i.kind), alt: '' }), [kindName(L, i.kind), i.delay >= 60 ? tt(L, 'delay', { m: minutes(i.delay) }) : ''].filter(Boolean).join(' · ')),
      i.description ? h('span', {}, i.description) : null,
      road ? h('span', { class: 'tl-meta' }, road) : null,
      i.length > 0 ? h('span', { class: 'tl-meta' }, formatDistance(i.length, this.settings.units)) : null,
    );
  }

  /** Travel times with traffic for the routes on offer before a drive. */
  private async loadPlanTraffic(routes: Route[], signal?: AbortSignal) {
    if (this.demo) return;
    const at = Date.now();
    // TomTom's routes already count today's traffic: their own times, no extra requests.
    for (const r of routes) if (r.trafficAware) this.planTraffic.set(r, { travelTime: r.duration, delay: r.trafficDelay ?? 0, at });
    const others = routes.filter((r) => !r.trafficAware);
    if (others.length && this.traffic.live) {
      const times = await this.traffic.planTimes(others, signal);
      if (this.routes !== routes) return;
      times.forEach((t, i) => t && this.planTraffic.set(others[i], { ...t, at: Date.now() }));
    }
    if (this.view === 'directions' && !this.showSteps) this.renderSheet();
  }

  /** A quiet line under the route options: who planned them, or why not TomTom. */
  private routeSourceText(): string {
    if (this.routeNote) return this.routeNote;
    const provider = this.routes[0]?.provider;
    if (provider === 'TomTom') return 'Routes by TomTom, with live traffic in the times.';
    if (provider !== 'OSRM' || this.demo || this.settings.services !== 'tomtom') return '';
    const st = this.ttGate.status;
    if (st === 'nokey') return 'Routes by OpenStreetMap. Add a free TomTom key in Settings for routes with live traffic.';
    if (st !== 'ready') return `Routes by OpenStreetMap for now: ${this.ttGate.reason || 'TomTom is not answering'}.`;
    return '';
  }

  /* ================================================================ layout helpers */

  private wide() {
    return window.matchMedia('(min-width: 900px)').matches;
  }

  private landscape() {
    return window.matchMedia('(min-aspect-ratio: 5/4) and (min-width: 700px)').matches;
  }

  /**
   * Junction view height, kept at 1:3 with the main map: stacked under the banner it gets a
   * quarter of the space below the banner (the map the other three quarters); docked beside
   * the map it is a third of the map's height.
   */
  /** Height of what hangs under the junction view: the tunnel card and the alerts. */
  private underView(): number {
    let h = 0;
    const t = this.tunnelCard.el;
    if (!t.hidden) {
      const r = t.getBoundingClientRect();
      if (r.height > 0) h += r.height + (parseFloat(getComputedStyle(t).marginTop) || 0);
    }
    const shown = [...this.el.alerts.children].some((c) => !(c as HTMLElement).hidden);
    if (shown) h += this.el.alerts.getBoundingClientRect().height;
    return h;
  }

  /** The top of the highest thing at the bottom: the recenter button, the REC pill, the simulator bar, the arrival panel. */
  private bottomObstacle(): number {
    const e = this.el;
    let bottom = window.innerHeight;
    if (e.foot.hidden) return bottom;
    for (const el of [e.recenter, e.recChip, e.sim, e.foot.querySelector('.eta')]) {
      if (!el || (el as HTMLElement).hidden) continue;
      const r = el.getBoundingClientRect();
      if (r.height > 0) bottom = Math.min(bottom, r.top);
    }
    return bottom;
  }

  /**
   * Junction view height for the chosen size. 1:3: view and map share the space under the banner
   * 1 to 3 (docked beside the map: a third of its height); 2:3: 2 to 3 (two thirds); full: the view
   * takes everything down to the ETA card while it is up, over the map. The alerts under it (and
   * the tunnel card) always keep their room, clear of the buttons at the bottom: on a short screen,
   * or at full size, the view gives up that much height while they are up.
   */
  private layoutJv() {
    const e = this.el;
    const H = window.innerHeight;
    const size = this.settings.jvSize;
    this.panel.setSize(size);
    e.guide.dataset.jvSize = size;
    let top = 0;
    for (const el of [this.banner.el, this.banner.then, e.reroute]) {
      if (el.hidden || !el.isConnected) continue;
      const r = el.getBoundingClientRect();
      if (r.height > 0) top = Math.max(top, r.bottom);
    }
    const under = this.underView();
    let jvH: number;
    if (size === 'full' && this.landscape()) {
      // Docked beside the map the screen is short: the whole width and height under the banner
      // (the ETA card and simulator bar step aside while it is up).
      jvH = H - top - under;
    } else if (size === 'full') {
      // Down to whatever sits at the bottom: the ETA card, the speed, the simulator bar.
      let bottom = H;
      for (const el of [e.foot.querySelector('.eta'), e.speed, e.sim]) {
        if (!el || (el as HTMLElement).hidden || e.foot.hidden) continue;
        const r = el.getBoundingClientRect();
        if (r.height > 0) bottom = Math.min(bottom, r.top - 8);
      }
      jvH = bottom - top - under;
    } else if (this.landscape()) {
      jvH = size === '2:3' ? (H * 2) / 3 : H / 3;
    } else {
      jvH = size === '2:3' ? ((H - top) * 2) / 5 : (H - top) / 4;
      // The alerts under it stay clear of the recenter button and the arrival panel.
      if (under > 0) jvH = Math.min(jvH, this.bottomObstacle() - 8 - top - under);
    }
    jvH = Math.round(Math.max(110, jvH));
    if (e.guide.style.getPropertyValue('--jv-h') !== `${jvH}px`) e.guide.style.setProperty('--jv-h', `${jvH}px`);
    const compact = String(jvH < 240);
    if (this.panel.el.dataset.compact !== compact) this.panel.el.dataset.compact = compact;
  }

  /** The layout changed (view size, phone turned): put the car where the new padding wants it, also when stopped. */
  private refollowFrame = 0;
  private refollow() {
    if (this.refollowFrame) return;
    this.refollowFrame = requestAnimationFrame(() => {
      this.refollowFrame = 0;
      const p = this.engine.progress;
      if (p && this.map.isFollowing) this.map.followNow(p.snapped, p.heading, this.followOpts(p));
    });
  }

  private followPadding() {
    const H = window.innerHeight;
    const g = this.el.guide.getBoundingClientRect();
    // Keep the car above whatever sits at the bottom: the ETA card, and the simulator bar.
    let obstacle = H - 70;
    for (const el of [this.el.foot.querySelector('.eta'), this.el.sim]) {
      if (!el || (el as HTMLElement).hidden) continue;
      const r = el.getBoundingClientRect();
      if (r.height > 0) obstacle = Math.min(obstacle, r.top);
    }
    const below = (top: number) => Math.min(Math.max(70, H - obstacle + 12), H - top - 40);
    if (this.landscape()) {
      const top = H * 0.38;
      return { top, bottom: below(top), left: g.width, right: 10 };
    }
    const top = Math.min(H - 160, g.bottom + (H - g.bottom) * 0.32);
    return { top, bottom: below(top), left: 0, right: 0 };
  }

  private overviewPadding() {
    const tb = this.el.topbar.getBoundingClientRect();
    const sheet = this.el.sheet.hidden ? null : this.el.sheet.getBoundingClientRect();
    if (this.wide()) return { top: 50, bottom: 50, left: Math.max(tb.right, sheet?.right ?? 0) + 40, right: 60 };
    return { top: Math.max(80, tb.bottom + 20), bottom: Math.max(60, (sheet?.height ?? 0) + 40), left: 40, right: 40 };
  }

  private async editSettings() {
    const u = this.user;
    const next = await openSettings(this.settings, {
      preview: ARTIFACT,
      voices: {
        list: () => this.voice.voices(),
        test: async (lang, choice, how) => {
          this.voice.unlock();
          const was = this.voice.enabled;
          const pz = new Persona();
          Object.assign(pz, { style: how.style, addressAs: how.addressAs, name: this.firstName(), lang, units: this.settings.units });
          const text = speechText(pz.sample(voiceSample(lang), new Date().getHours()), lang);
          const speechLang = LANGS[lang].speechLang;
          this.voice.enabled = true;
          try {
            if (how.engine === 'google' || how.engine === 'gemini') {
              const keep = { name: this.voice.cloudName, engine: this.voice.engine };
              this.voice.cloudName = how.cloudName;
              this.voice.engine = how.engine;
              if (how.engine === 'gemini') this.geminiKeyTry = how.geminiKey;
              const r = await this.voice.testCloud(text, speechLang, choice).finally(() => {
                this.voice.cloudName = keep.name;
                this.voice.engine = keep.engine;
                this.geminiKeyTry = null;
                this.voice.resetCloud();
              });
              if (how.engine === 'gemini') return r.voice ? `Gemini voice: ${geminiLabel(r.voice)}.` : `${cloudProblemText(r.problem ?? 'network', 'gemini')} The phone\u2019s voice spoke instead.`;
              return r.voice ? `Google voice: ${cloudLabel(r.voice)}.` : `${cloudProblemText(r.problem ?? 'network')} The phone\u2019s voice spoke instead.`;
            }
            const engine = this.voice.engine;
            this.voice.engine = 'phone';
            this.voice.speak(text, speechLang, true, choice);
            this.voice.engine = engine;
            return '';
          } finally {
            this.voice.enabled = was;
          }
        },
        cloud: async (lang) => {
          const speechLang = LANGS[lang].speechLang;
          const list = cloudVoicesFor(await this.cloudTts.voices(speechLang), speechLang);
          return list.map((v, index) => ({
            id: v.name,
            label: cloudLabel(v.name),
            lang: v.languageCodes[0] ?? speechLang,
            gender: v.ssmlGender === 'MALE' ? 'male' : v.ssmlGender === 'FEMALE' ? 'female' : null,
            index,
            local: false,
          }));
        },
        install: () => this.voice.installVoices(),
        name: this.firstName() || undefined,
      },
      pack: ARTIFACT ? undefined : this.offline,
      packAt: this.myPos ?? (this.map.map.getCenter().toArray() as LngLat),
      places: ARTIFACT ? undefined : this.placesSvc,
      pins: { count: this.pins.pins.length, clear: () => this.pins.clear() },
      talk: { sample: (topics, lang) => void this.sampleTalk(topics, lang) },
      melody: { play: () => this.sampleMelody() },
      driveCam: this.camCtl
        ? {
            space: (q) => this.camCtl!.api.space({ quality: q }),
            recordings: () => void this.openRecordings(),
          }
        : undefined,
      mapsLinks: NATIVE
        ? {
            state: () => import('./native/links').then((m) => m.mapsLinksState()),
            open: (app) => void import('./native/links').then((m) => m.openLinkSettings(app)).catch((e) => toast((e as Error).message, 4000)),
          }
        : undefined,
      myPlaces: ARTIFACT
        ? undefined
        : {
            count: this.myPlaces.list().length,
            status: this.myPlaces.canShare
              ? this.myPlaces.pending
                ? `${this.myPlaces.pending} change${this.myPlaces.pending === 1 ? '' : 's'} still to upload${this.myPlaces.lastError ? ` (${this.myPlaces.lastError})` : ''}.`
                : 'Kept with your account on every device.'
              : this.placesApi
                ? 'Kept in this browser. Sign in to keep them on every device and share public places.'
                : 'Kept in this browser with your account.',
          },
      account: u
        ? {
            name: u.name,
            email: u.email,
            kind: this.auth.kind,
            onSignOut: () => void this.signOut(),
            onRemove: this.auth.kind === 'local' ? () => void this.signOut(true) : undefined,
          }
        : this.signedIn
          ? null
          : undefined,
      onSignIn: () => void this.signOut(),
    });
    if (!next) return;
    this.engine.laneMode = next.laneAlerts;
    this.engine.tunnelAlerts = next.tunnelAlerts;
    this.engine.tollVoice = next.tollVoice;
    if (this.view === 'nav') this.map.setTolls(next.tollAlerts ? this.tolls.plazas.map((p) => p.at) : []);
    const prev = this.settings;
    this.settings = next;
    this.paintRec();
    saveSettings(next);
    this.syncSpeedSettings();
    this.syncAlertSettings();
    if (this.view === 'nav') {
      this.onSpeedInfo(this.speedData.info);
      // The speed instrument in the new look and units at once, not at the next GPS fix.
      if (this.engine.progress) this.paintMeter(this.engine.progress);
    }
    if (prev.placesOnMap !== next.placesOnMap) this.placesLayer.refresh(0);
    if (!prev.offlineAuto && next.offlineAuto) void this.autoOffline();
    if (prev.placesRadius !== next.placesRadius || prev.placesUpdate !== next.placesUpdate || prev.placesWifiOnly !== next.placesWifiOnly) this.placesSvc.check();
    this.map.setUnits(next.units);
    this.applyLang();
    if (
      prev.voiceEngine !== next.voiceEngine ||
      prev.cloudVoice !== next.cloudVoice ||
      prev.geminiVoice !== next.geminiVoice ||
      prev.geminiKey !== next.geminiKey ||
      googleKey(prev) !== googleKey(next)
    )
      this.voice.resetCloud();
    this.paintMute();
    if (NATIVE && prev.appMode !== next.appMode) void this.setAppMode(next.appMode);
    if (prev.jvSize !== next.jvSize) {
      this.layoutJv();
      this.refollow();
    }
    // The height strip or the hills turned on or off: the junction view on screen redraws now.
    if (prev.jvElevation !== next.jvElevation || prev.jvHills !== next.jvHills) {
      const cand = this.engine.junctions.find((c) => c.id === this.activeJ);
      if (cand && this.panel.visible) {
        if (next.jvHills) this.loadTerrain(cand, () => this.activeJ === cand.id && this.showJunction(cand, true));
        this.showJunction(cand, true);
      }
    }
    if (prev.appearance !== next.appearance || prev.theme !== next.theme) this.applyDayNight();
    else this.applyTheme();
    // TomTom first or not, or a new key: ask TomTom again at once, and plan again with it.
    if (tomtomKey(prev) !== tomtomKey(next) || prev.services !== next.services || prev.mapStyle !== next.mapStyle) this.ttMap.reset();
    if (tomtomKey(prev) !== tomtomKey(next) || prev.services !== next.services) {
      resetFamilies();
      this.ttGate.reset();
      if (this.view === 'directions' && this.trip.destination) this.computeRoutes();
    }
    // Live traffic: a new key or traffic turned on or off starts it over.
    if (tomtomKey(prev) !== tomtomKey(next) || prev.trafficMap !== next.trafficMap) {
      this.flowVariant = 'classic';
      this.traffic.clear();
      this.planTraffic.clear();
      this.syncTrafficFlow();
      this.browseTraffic();
      if (this.view === 'directions') void this.loadPlanTraffic(this.routes);
    }
    if (prev.trafficNews !== next.trafficNews) {
      if (next.trafficNews) void this.traffic.refreshNews(true);
      else this.traffic.clearNews();
    }
    if (!next.trafficMap) this.hideFaster();
    if (this.view === 'traffic' || this.navOverlay === 'traffic') this.renderSheet();
    if (!this.demo) {
      if (prev.routerUrl !== next.routerUrl || prev.overpassUrls !== next.overpassUrls || prev.offlineUse !== next.offlineUse) this.realProviders();
      const changed = (a: string | StyleSpecification, b: string | StyleSpecification) => (typeof a === 'string' || typeof b === 'string' ? a !== b : JSON.stringify(a) !== JSON.stringify(b));
      if (changed(this.baseStyle(next), this.baseStyle(prev))) this.refreshMapSource(true);
    }
    this.sceneCache.clear();
  }
}

const app = new App();
app.init();
void app.boot();

// The Android app: the back button closes things inside the app before leaving it.
if (NATIVE)
  void import('@capacitor/app').then(({ App }) => {
    void App.addListener('backButton', () => {
      const r = app.handleBack();
      if (r === 'minimize') void App.minimizeApp();
      else if (r === 'exit') void App.exitApp();
    });
    // Signing in with Google or Apple comes back by the app's link.
    void App.addListener('appUrlOpen', (e) => void app.onAppUrl(e.url));
    void App.getLaunchUrl()
      .then((r) => {
        if (r?.url) void app.onAppUrl(r.url);
      })
      .catch(() => {});
  });

// Keep the app itself on the device so it opens without internet (the map pack is stored separately).
if (import.meta.env.PROD && !ARTIFACT && !NATIVE && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(new URL('sw.js', document.baseURI).href).catch((e) => console.warn('[sw]', e));
  });
}
