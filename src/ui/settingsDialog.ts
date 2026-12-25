import { SIGN_THEMES } from '../junction/signs';
import { STYLES } from '../map/styles';
import { TomTomMap } from '../map/tomtomMap';
import type { OfflineStore } from '../offline/store';
import { DRIVE_CAM_MODES, formatBytes, formatSpan, needBytes, QUALITY_LABEL, type DriveCamSpace } from '../drivecam/types';
import { BUILT_IN_GOOGLE_KEY, BUILT_IN_TOMTOM_KEY, BUILT_IN_TRIPADVISOR_KEY, DEFAULTS, REFRESH_MINUTES, type Settings } from '../state/settings';
import { TomTomTraffic } from '../traffic/tomtom';
import { TomTomRouter } from '../tomtom/routing';
import { TomTomPlaceSearch } from '../tomtom/search';
import { resetFamilies } from '../tomtom/http';
import { runningCopy } from '../native/appMode';
import type { MapsLinksState } from '../native/links';
import { mapsLinksGroup } from './mapsLinks';
import { APK_URL, APP_VERSION, NATIVE, TRAFFIC_NEWS_URL } from '../platform';
import { DEVELOPER, INSTITUTION } from '../credit';
import { h } from './dom';
import { voicesFor, type VoiceChoice, type VoiceInfo } from '../nav/sources';
import { GEMINI_VOICES } from '../voice/gemini';
import { closeTips, foldHints } from './tips';
import { LANGUAGES, isLang } from '../i18n/langs';
import { LANGS } from '../routing/instructions';
import { offlinePanel } from './offlinePanel';
import type { PlacesService } from '../places/service';
import type { PlacesUpdate } from '../places/schedule';
import { placesPanel } from './placesPanel';
import { THEMES, type ThemeId } from '../theme/palette';
import { TALK_TOPICS, type TalkTopic } from '../talk/types';

function select(id: string, value: string, options: [string, string][]) {
  const s = h('select', { id, name: id }) as HTMLSelectElement;
  for (const [v, t] of options) s.append(h('option', { value: v }, t));
  s.value = value;
  return s;
}

function grp(label: string, control: HTMLElement, hint?: string) {
  const id = control.id;
  return h('div', { class: 'grp' }, h('label', { for: id }, label), control, hint ? h('div', { class: 'hint' }, hint) : null);
}

export interface AccountOptions {
  name: string;
  email: string;
  /** 'local' accounts live in this browser and can be removed here. */
  kind: 'local' | 'supabase';
  onSignOut: () => void;
  onRemove?: () => void;
}

/** Opens the settings dialog; resolves with new settings, or null if cancelled. */
export interface SettingsOptions {
  /** The self-contained preview: no servers or map styles to choose. */
  preview?: boolean;
  account?: AccountOptions | null;
  onSignIn?: () => void;
  /** Offline maps storage, when this build offers them. */
  pack?: OfflineStore;
  /** Where the map is, so Offline maps opens the countries there first. */
  packAt?: [number, number] | null;
  /** The places around you, when this build has them. */
  places?: PlacesService;
  /** The tab to open on (else the one last open). */
  tab?: 'map' | 'voice' | 'guidance' | 'alerts' | 'camera' | 'traffic' | 'places' | 'offline' | 'app';
  /** Your pins on the map: how many, and removing them all. */
  pins?: { count: number; clear: () => void };
  /** Places you registered: how many, and where they are kept. */
  myPlaces?: { count: number; status: string };
  /** The stay-alert talk: say one now, to hear what it sounds like. */
  talk?: { sample: (topics: TalkTopic[], lang: Settings['lang']) => void };
  /** Plays the refresh melody, to hear it. */
  melody?: { play: () => void };
  /** Android: whether Google Maps links open in this app, and Android's pages to choose that. */
  mapsLinks?: { state: () => Promise<MapsLinksState>; open: (app: 'self' | 'googleMaps') => void };
  /** The drive camera, in the Android app: the space three hours take, and the recordings. */
  driveCam?: { space: (q: Settings['driveCamQuality']) => Promise<DriveCamSpace>; recordings: () => void };
  /** The voices this phone or browser can speak with, and a sample in one of them. */
  voices?: {
    list: () => Promise<VoiceInfo[]>;
    /** Says the sample as chosen in the dialog; resolves to a note on what spoke (or why Google's voice did not). */
    test: (lang: Settings['lang'], choice: VoiceChoice, how: VoiceHow) => Promise<string>;
    /** Google's natural voices for a language, with the Google key in use. */
    cloud?: (lang: Settings['lang']) => Promise<VoiceInfo[]>;
    /** Android: opens the phone's speech settings to add the more natural voices. */
    install?: () => Promise<boolean>;
    /** The first name the butler would use, if the account has one. */
    name?: string;
  };
}

/** How Test voice should speak: the engine, Google or Gemini voice and speaking style picked in the dialog. */
export interface VoiceHow {
  engine: Settings['voiceEngine'];
  cloudName: string;
  /** The Gemini key typed in the dialog (not saved yet). */
  geminiKey: string;
  style: Settings['voiceStyle'];
  addressAs: Settings['addressAs'];
}


/** The settings tab last open, to come back to. */
const TAB_KEY = 'junctionnav.settings.tab';

export function openSettings(current: Settings, opts: SettingsOptions = {}): Promise<Settings | null> {
  return new Promise((resolve) => {
    const style = select('mapStyle', current.mapStyle, STYLES.map((s) => [s.id, s.label]));
    const customStyleUrl = h('input', { id: 'customStyleUrl', type: 'url', value: current.customStyleUrl, placeholder: 'https://…/style.json' }) as HTMLInputElement;
    const maptilerKey = h('input', { id: 'maptilerKey', type: 'text', value: current.maptilerKey, placeholder: 'Only for MapTiler styles', autocomplete: 'off' }) as HTMLInputElement;
    const appearance = select('appearance', current.appearance, [
      ['auto', 'Automatic (sunrise and sunset)'],
      ['day', 'Always bright'],
      ['night', 'Always dark'],
    ]);
    // The look: a card for each, with its day and night colours; picking one shows it at once
    // (Cancel puts the old one back).
    const root = document.documentElement;
    const skinBefore = root.dataset.skin;
    let themeValue: ThemeId = current.theme;
    const themeCards = h('div', { class: 'theme-pick', role: 'radiogroup', 'aria-label': 'Theme' });
    const THEME_NOTES: Record<ThemeId, string> = {
      lime: 'Graphite panels and a lime route, glowing bright at night',
      emerald: 'Calm greens: an emerald route by day, mint by night',
      blue: 'The familiar navigation blue, royal by day, sky blue by night',
      junction: 'Purple and white by day, deep purple by night',
      fuchsia: 'A bright fuchsia route on plain grey roads, by day and by night: the easiest to see',
      casual: 'Warm cream and coral by day, cosy navy by night, rounded and friendly',
    };
    for (const id of Object.keys(THEMES) as ThemeId[]) {
      const t = THEMES[id];
      const sw = (th: typeof t.day) => h('span', { class: 'tp-sw', style: `--a:${th.map.land};--b:${th.route};--c:${th.map.highway};--d:${th.junction}` });
      const card = h(
        'button',
        { type: 'button', class: 'theme-card', role: 'radio', 'aria-checked': String(id === themeValue), 'data-theme-id': id, id: `theme-${id}` },
        h('span', { class: 'tc-swatches', 'aria-hidden': 'true' }, sw(t.day), sw(t.night)),
        h('span', { class: 'tc-name' }, t.label),
        h('span', { class: 'tc-note' }, THEME_NOTES[id]),
      ) as HTMLButtonElement;
      card.addEventListener('click', () => {
        themeValue = id;
        root.dataset.skin = id;
        for (const c of themeCards.children) c.setAttribute('aria-checked', String((c as HTMLElement).dataset.themeId === id));
      });
      themeCards.append(card);
    }
    const signTheme = select('signTheme', current.signTheme, [['auto', 'Auto (by location)'], ...Object.values(SIGN_THEMES).map((t) => [t.id, t.label] as [string, string])]);
    const lang = select(
      'lang',
      current.lang,
      LANGUAGES.map((l) => [l.code, l.name === l.english ? l.name : `${l.name} · ${l.english}`] as [string, string]),
    );
    const units = select('units', current.units, [
      ['metric', 'Kilometres'],
      ['imperial', 'Miles'],
    ]);
    const jvSize = select('jvSize', current.jvSize, [
      ['1:3', '1:3 (a quarter of the screen)'],
      ['2:3', '2:3 (two fifths)'],
      ['full', 'Full screen while it is up'],
    ]);
    const closeUp = h('input', { id: 'closeUp', type: 'checkbox' }) as HTMLInputElement;
    closeUp.checked = current.closeUp;
    const voice = h('input', { id: 'voice', type: 'checkbox' }) as HTMLInputElement;
    voice.checked = current.voice;
    const voiceGender = select('voiceGender', current.voiceGender, [
      ['female', 'Female voice'],
      ['male', 'Male voice'],
    ]);
    const voiceId = select('voiceId', current.voiceId, [['', 'Best for the language']]);
    const voiceStyle = select('voiceStyle', current.voiceStyle, [
      ['butler', 'Polite assistant: speaks to you like a personal butler'],
      ['plain', 'Short and plain prompts'],
    ]);
    const addressAs = select('addressAs', current.addressAs, [
      ['sir', 'Sir (tuan, 旦那様)'],
      ['maam', 'Ma\u2019am (puan, 奥様)'],
      ['name', opts.voices?.name ? `My first name (${opts.voices.name})` : 'My first name (when signed in)'],
      ['none', 'Nothing, just speak'],
    ]);
    const voiceEngine = select('voiceEngine', current.voiceEngine, [
      ['phone', 'The phone\u2019s own voices (work offline)'],
      ['google', 'Google natural voices (Google key, internet)'],
      ['gemini', 'Google Gemini voices (Gemini key, internet)'],
    ]);
    const geminiVoice = select('geminiVoice', current.geminiVoice, [['', '']]);
    const geminiKey = h('input', {
      id: 'geminiKey',
      type: 'password',
      value: current.geminiKey ?? '',
      placeholder: 'Your Gemini API key (Google AI Studio)',
      autocomplete: 'off',
      spellcheck: 'false',
    }) as HTMLInputElement;
    /** The Gemini voices of the gender chosen, the warm and clear ones first. */
    const fillGemini = () => {
      const keep = geminiVoice.value || current.geminiVoice;
      const list = GEMINI_VOICES.filter((v) => v.gender === voiceGender.value);
      geminiVoice.replaceChildren(
        h('option', { value: '' }, `Best for directions: ${list[0].name} (${list[0].trait})`),
        ...list.map((v) => h('option', { value: v.name }, `${v.name} (${v.trait})`)),
      );
      geminiVoice.value = list.some((v) => v.name === keep) ? keep : '';
      voiceNote.textContent = geminiKey.value.trim() ? '' : 'Paste a Gemini API key below to use these voices; the phone’s voice speaks until then.';
    };
    geminiKey.addEventListener('input', () => {
      if (voiceEngine.value === 'gemini') fillGemini();
    });
    const cloudVoice = select('cloudVoice', current.cloudVoice, [['', 'Most natural for the language']]);
    const voiceInstall = h('button', { type: 'button', class: 'btn btn-ghost' }, 'Get more natural voices') as HTMLButtonElement;
    voiceInstall.addEventListener('click', () => void opts.voices?.install?.());
    let cloudList: VoiceInfo[] = [];
    let cloudLang = '';
    let cloudNote = '';
    /** Google's voices for the language, once Google voices are chosen. */
    const fillCloud = () => {
      const want = lang.value;
      if (voiceEngine.value !== 'google' || !opts.voices?.cloud) return;
      const show = () => {
        const keep = cloudVoice.value || current.cloudVoice;
        const g = voiceGender.value;
        const list = cloudList.filter((v) => !v.gender || v.gender === g);
        cloudVoice.replaceChildren(
          h('option', { value: '' }, 'Most natural for the language'),
          ...list.map((v) => h('option', { value: v.id }, v.label)),
        );
        cloudVoice.value = list.some((v) => v.id === keep) ? keep : '';
        voiceNote.textContent = cloudNote;
      };
      if (cloudLang === want) return show();
      cloudLang = want;
      cloudNote = 'Asking Google for its voices\u2026';
      show();
      opts.voices.cloud(want as Settings['lang']).then(
        (list) => {
          if (cloudLang !== want) return;
          cloudList = list;
          cloudNote = list.length ? '' : 'Google lists no voices for this language.';
          show();
        },
        () => {
          if (cloudLang !== want) return;
          cloudList = [];
          cloudLang = '';
          cloudNote = 'Google\u2019s voices could not be listed with this key. Test voice tells why; the phone\u2019s voice speaks meanwhile.';
          show();
        },
      );
    };
    const syncVoiceRows = () => {
      const engine = voiceEngine.value;
      phoneRows.hidden = engine !== 'phone';
      cloudRows.hidden = engine !== 'google';
      geminiRows.hidden = engine !== 'gemini';
      addressAs.disabled = voiceStyle.value !== 'butler';
      if (engine === 'google') fillCloud();
      else if (engine === 'gemini') fillGemini();
      else fillVoices();
    };
    const voiceNote = h('div', { class: 'hint', role: 'status' });
    const voiceTest = h('button', { type: 'button', class: 'btn btn-ghost' }, 'Test voice') as HTMLButtonElement;
    let allVoices: VoiceInfo[] = [];
    const speechLang = () => (isLang(lang.value) ? LANGS[lang.value].speechLang : 'en-GB');
    /** The voices for the language chosen, named so they can be told apart, and what the choice will sound like. */
    const fillVoices = () => {
      const keep = voiceId.value || current.voiceId;
      const list = voicesFor(allVoices, speechLang());
      const short = (v: VoiceInfo) => v.id.match(/-x-([a-z0-9]+)/i)?.[1] ?? '';
      voiceId.replaceChildren(
        h('option', { value: '' }, 'Best for the language'),
        ...list.map((v) => {
          const bits = [v.gender === 'male' ? 'male' : v.gender === 'female' ? 'female' : '', v.local ? '' : 'needs internet'].filter(Boolean);
          const code = short(v);
          return h('option', { value: v.id }, `${v.label}${code ? ` ${code}` : ''}${bits.length ? ` (${bits.join(', ')})` : ''}`);
        }),
      );
      voiceId.value = list.some((v) => v.id === keep) ? keep : '';
      const wanted = voiceGender.value;
      if (!opts.voices) voiceNote.textContent = '';
      else if (!list.length)
        voiceNote.textContent = NATIVE
          ? 'This phone has no voice for this language yet. Add one in Android Settings → Text-to-speech output → Speech Services by Google → Install voice data, or choose Google natural voices above.'
          : 'This browser has no voice for this language. Choose Google natural voices above, or another language for the voice guidance.';
      else if (wanted === 'male' && !list.some((v) => v.gender === 'male') && !voiceId.value)
        voiceNote.textContent = NATIVE
          ? 'No male voice for this language is known on this phone, so the usual voice speaks a little lower. Pick another voice below and test it, or add voices in Android Settings → Text-to-speech output → Speech Services by Google → Install voice data.'
          : 'No male voice for this language is known in this browser, so the usual voice speaks a little lower. Pick another voice below and test it.';
      else voiceNote.textContent = '';
    };
    if (opts.voices)
      void opts.voices.list().then((v) => {
        allVoices = v;
        if (voiceEngine.value === 'phone') fillVoices();
      });
    lang.addEventListener('change', syncVoiceRows);
    voiceGender.addEventListener('change', () => {
      voiceId.value = '';
      cloudVoice.value = '';
      geminiVoice.value = '';
      syncVoiceRows();
    });
    voiceId.addEventListener('change', fillVoices);
    voiceEngine.addEventListener('change', syncVoiceRows);
    voiceStyle.addEventListener('change', syncVoiceRows);
    voiceTest.addEventListener('click', () => {
      if (!opts.voices) return;
      voiceTest.disabled = true;
      void opts.voices
        .test(
          lang.value as Settings['lang'],
          { gender: voiceGender.value as VoiceChoice['gender'], id: voiceId.value },
          {
            engine: voiceEngine.value as VoiceHow['engine'],
            cloudName: voiceEngine.value === 'gemini' ? geminiVoice.value : cloudVoice.value,
            geminiKey: geminiKey.value.trim(),
            style: voiceStyle.value as VoiceHow['style'],
            addressAs: addressAs.value as VoiceHow['addressAs'],
          },
        )
        .then((note) => {
          if (note) voiceNote.textContent = note;
        })
        .finally(() => (voiceTest.disabled = false));
    });
    const laneAlerts = select('laneAlerts', current.laneAlerts, [
      ['gps', 'Lanes to be in + GPS lane check'],
      ['advice', 'Lanes to be in only'],
      ['off', 'Off'],
    ]);
    const tunnels = h('input', { id: 'tunnelAlerts', type: 'checkbox' }) as HTMLInputElement;
    tunnels.checked = current.tunnelAlerts;
    const tolls = h('input', { id: 'tollAlerts', type: 'checkbox' }) as HTMLInputElement;
    tolls.checked = current.tollAlerts;
    const speedAlerts = select('speedAlerts', current.speedAlerts, [
      ['voice', 'Tone and voice'],
      ['tone', 'Tone only'],
      ['sign', 'Show the limit only'],
      ['off', 'Off'],
    ]);
    const imperial = current.units === 'imperial';
    const speedMargin = select(
      'speedMargin',
      String(current.speedMargin),
      [3, 5, 10].map((v) => [String(v), imperial ? `${Math.round(v / 1.609) || 1} mph before the limit` : `${v} km/h before the limit`] as [string, string]),
    );
    const speedCams = h('input', { id: 'speedCams', type: 'checkbox' }) as HTMLInputElement;
    speedCams.checked = current.speedCams;
    const speedHighway = h('input', { id: 'speedHighway', type: 'checkbox' }) as HTMLInputElement;
    speedHighway.checked = current.speedHighway;
    const speedTown = h('input', { id: 'speedTown', type: 'checkbox' }) as HTMLInputElement;
    speedTown.checked = current.speedTown;
    const tollVoice = select('tollVoice', current.tollVoice, [
      ['full', 'About 2 km before, and again at 600 m'],
      ['short', 'About 1 km before, and just before'],
      ['off', 'Off'],
    ]);
    // Staying alert on long drives.
    const focusLimit = select('focusLimit', String(current.focusLimit), [
      ['60', 'After 1 hour'],
      ['90', 'After 1 hour 30 minutes'],
      ['120', 'After 2 hours (recommended)'],
      ['150', 'After 2 hours 30 minutes'],
      ['180', 'After 3 hours'],
      ['0', 'Off'],
    ]);
    const focusRoads = select('focusRoads', current.focusRoads, [
      ['highway', 'Highways only'],
      ['all', 'All roads'],
    ]);
    const syncFocusRoads = () => (focusRoads.disabled = focusLimit.value === '0');
    focusLimit.addEventListener('change', syncFocusRoads);
    syncFocusRoads();
    const talkMode = select('talkMode', current.talkMode, [
      ['tired', 'When a break is due or you seem tired'],
      ['often', 'Also every 20 minutes on long drives'],
      ['off', 'Off'],
    ]);
    const drowsyDetect = h('input', { id: 'drowsyDetect', type: 'checkbox' }) as HTMLInputElement;
    drowsyDetect.checked = current.drowsyDetect;
    const refreshMelody = select(
      'refreshMelody',
      String(current.refreshMelody),
      REFRESH_MINUTES.map((m) => [String(m), m === 0 ? 'Off' : m === 60 ? 'Every hour' : `Every ${m} minutes`] as [string, string]),
    );
    const melodyTest = h('button', { type: 'button', class: 'btn btn-ghost' }, 'Play it') as HTMLButtonElement;
    melodyTest.addEventListener('click', () => opts.melody?.play());
    const pretripCheck = h('input', { id: 'pretripCheck', type: 'checkbox' }) as HTMLInputElement;
    pretripCheck.checked = current.pretripCheck;
    const restGuide = h('input', { id: 'restGuide', type: 'checkbox' }) as HTMLInputElement;
    restGuide.checked = current.restGuide;
    const offlineRoutes = h('input', { id: 'offlineRoutes', type: 'checkbox' }) as HTMLInputElement;
    offlineRoutes.checked = current.offlineRoutes;
    const offlineAuto = h('input', { id: 'offlineAuto', type: 'checkbox' }) as HTMLInputElement;
    offlineAuto.checked = current.offlineAuto;
    const TOPIC_LABEL: Record<TalkTopic, string> = {
      jokes: 'Jokes',
      riddles: 'Riddles and quizzes',
      malaysia: 'Malaysia',
      world: 'Places around the world',
      cars: 'Cars and driving',
      animals: 'Animals',
      lifehacks: 'Lifehacks',
      science: 'Science and space',
    };
    const topicBoxes = TALK_TOPICS.map((t) => {
      const box = h('input', { type: 'checkbox', id: `talk-${t}`, value: t }) as HTMLInputElement;
      box.checked = current.talkTopics.includes(t);
      return box;
    });
    const chosenTopics = () => topicBoxes.filter((b) => b.checked).map((b) => b.value as TalkTopic);
    const talkTest = h('button', { type: 'button', class: 'btn btn-ghost' }, 'Say one now') as HTMLButtonElement;
    talkTest.addEventListener('click', () => opts.talk?.sample(chosenTopics(), lang.value as Settings['lang']));
    const surround = h('input', { id: 'jvSurround', type: 'checkbox' }) as HTMLInputElement;
    surround.checked = current.jvSurround;
    const mapGround = h('input', { id: 'jvMapGround', type: 'checkbox' }) as HTMLInputElement;
    mapGround.checked = current.jvMapGround;
    const elevation = h('input', { id: 'jvElevation', type: 'checkbox' }) as HTMLInputElement;
    elevation.checked = current.jvElevation;
    const hills = h('input', { id: 'jvHills', type: 'checkbox' }) as HTMLInputElement;
    hills.checked = current.jvHills;
    const offlineUse = select('offlineUse', current.offlineUse, [
      ['auto', 'Use them when there is no internet'],
      ['always', 'Always use them (saves mobile data)'],
      ['local', 'Phone only, with TomTom and Google'],
    ]);
    const pack = opts.pack ? offlinePanel(opts.pack, offlineUse, { lang: current.lang, at: opts.packAt }) : null;
    const places = opts.places ? placesPanel(opts.places, current) : null;
    // In the Android app: the built-in copy, or the latest website build downloaded into the app.
    const appMode = select('appMode', current.appMode, [
      ['built-in', 'Built into the app'],
      ['web', 'Latest from the website'],
    ]);
    const run = runningCopy();
    const runText =
      run.kind === 'built-in'
        ? `Now running the built-in version ${APP_VERSION}.`
        : `Now running the website version${run.built ? ` of ${new Date(run.built).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}.`;
    const appVersion = NATIVE
      ? h(
          'div',
          { class: 'grp' },
          h('label', { for: 'appMode' }, 'App version'),
          appMode,
          h('div', { class: 'app-running' }, runText),
          h(
            'div',
            { class: 'hint' },
            'Built into the app: opens with no internet from the very first start and changes only when you install a newer installer. Latest from the website: the app downloads the newest version from the website (about 2 MB) and updates itself when online, keeping a copy so it still opens with no signal. Both use the same account, saved places and offline maps.',
          ),
        )
      : null;
    // In the Android app: Google Maps links tapped anywhere open here, once Android is told so.
    const mapsLinksGrp = opts.mapsLinks ? mapsLinksGroup(opts.mapsLinks) : null;
    // On the website: the same app as an Android app, built by .github/workflows/android.yml.
    const androidApp =
      APK_URL && !opts.preview
        ? h(
            'div',
            { class: 'grp' },
            h('label', {}, 'Android app'),
            h('a', { class: 'btn btn-ghost apk-link', href: APK_URL, rel: 'noopener' }, 'Download the Android installer (APK)'),
            h(
              'div',
              { class: 'hint' },
              'The same app installed on your phone: it opens without internet from the first start, speaks with Android’s own voices and keeps the screen on while you drive. Open the downloaded file and allow your browser to install apps when Android asks.',
            ),
          )
        : null;
    // Live traffic (TomTom, the user's own free key) and traffic news (no key).
    const tomtomKey = h('input', {
      id: 'tomtomKey',
      type: 'text',
      value: current.tomtomKey,
      placeholder: BUILT_IN_TOMTOM_KEY ? 'Built-in key in use; paste your own to use it instead' : 'Paste your free TomTom API key',
      autocomplete: 'off',
      spellcheck: 'false',
    }) as HTMLInputElement;
    const trafficMap = h('input', { id: 'trafficMap', type: 'checkbox' }) as HTMLInputElement;
    trafficMap.checked = current.trafficMap;
    const fasterSwitch = select('fasterSwitch', String(current.fasterSwitch), [
      ['10', 'Switch by itself after 10 seconds'],
      ['15', 'Switch by itself after 15 seconds'],
      ['30', 'Switch by itself after 30 seconds'],
      ['0', 'Only offer it'],
    ]);
    const trafficAlerts = h('input', { id: 'trafficAlerts', type: 'checkbox' }) as HTMLInputElement;
    trafficAlerts.checked = current.trafficAlerts;
    const trafficNews = h('input', { id: 'trafficNews', type: 'checkbox' }) as HTMLInputElement;
    trafficNews.checked = current.trafficNews;
    const keyState = h('div', { class: 'key-state', role: 'status' });
    const testKey = h('button', { type: 'button', class: 'btn btn-ghost' }, 'Test key') as HTMLButtonElement;
    testKey.addEventListener('click', async () => {
      const key = tomtomKey.value.trim() || BUILT_IN_TOMTOM_KEY;
      if (!key) {
        keyState.dataset.ok = 'false';
        keyState.textContent = 'Paste a key first.';
        return;
      }
      testKey.disabled = true;
      keyState.dataset.ok = '';
      keyState.textContent = 'Checking the map, routing, search and traffic…';
      resetFamilies();
      const k = () => key;
      // Small requests around central Kuala Lumpur: a map tile, a short route, a search, the incidents.
      const map = new TomTomMap(k, () => true, { storage: null });
      const [tile, route, search, incidents] = await Promise.allSettled([
        map.check().then(() => {
          if (!map.tiles) throw new Error(map.reason);
          return map.family === 'orbis' ? 'Orbis map' : 'classic map';
        }),
        new TomTomRouter(k).route({ origin: [101.6869, 3.139], destination: [101.7119, 3.1578] }),
        new TomTomPlaceSearch(k).search('KLCC', [101.7, 3.15], 'en'),
        new TomTomTraffic(k).incidents([101.66, 3.12, 101.73, 3.18]),
      ]);
      const why = (r: PromiseRejectedResult) => ((r.reason as Error)?.message === 'Failed to fetch' ? 'TomTom could not be reached' : (r.reason as Error)?.message ?? 'failed');
      const line = (label: string, r: PromiseSettledResult<unknown>, ok: string) => (r.status === 'fulfilled' ? `${label}: works (${ok}).` : `${label}: ${why(r)}`);
      const lines = [
        line('Map', tile, tile.status === 'fulfilled' ? tile.value : ''),
        line('Routing', route, route.status === 'fulfilled' ? `${Math.round(route.value.routes[0].duration / 60)} min KL Sentral to KLCC with traffic` : ''),
        line('Search', search, search.status === 'fulfilled' ? `${search.value.length} places for KLCC` : ''),
        line('Traffic', incidents, incidents.status === 'fulfilled' ? `${incidents.value.length} incident${incidents.value.length === 1 ? '' : 's'} in central KL` : ''),
      ];
      const good = [tile, route, search, incidents].filter((r) => r.status === 'fulfilled').length;
      keyState.dataset.ok = good === 4 ? 'true' : good === 0 ? 'false' : '';
      keyState.textContent = '';
      for (const l of lines) keyState.append(h('div', {}, l));
      testKey.disabled = false;
    });
    // Which services draw the map, plan routes and find places.
    const services = select('services', current.services, [
      ['tomtom', 'TomTom first, OpenStreetMap when TomTom cannot answer'],
      ['open', 'OpenStreetMap only (OpenFreeMap, OSRM, Photon, Overpass)'],
    ]);
    const trafficKeyGrp = opts.preview
      ? null
      : h(
          'div',
          { class: 'grp' },
          h('label', { for: 'tomtomKey' }, 'TomTom key'),
          h('div', { class: 'key-row' }, tomtomKey, testKey),
          keyState,
          h('label', { for: 'services', class: 'sub-label' }, 'Map, routing and places'),
          services,
          h(
            'div',
            { class: 'hint' },
            'TomTom needs a free key (no card): sign up at ',
            h('a', { href: 'https://developer.tomtom.com/user/register', target: '_blank', rel: 'noopener' }, 'developer.tomtom.com'),
            ', open your dashboard and copy the API key here. The free allowance covers hours of driving every day.',
          ),
          h(
            'div',
            { class: 'hint' },
            'TomTom first: the map, routes and alternatives with live traffic, rerouting, place search and the category buttons come from TomTom whenever the key works. When TomTom cannot answer (no key, key refused, the day\u2019s allowance used up), OpenStreetMap takes over on its own, and the offline maps when there is no internet. The junction views\u2019 road detail always comes from OpenStreetMap.',
          ),
        );
    const trafficGrp = opts.preview
      ? null
      : h(
          'div',
          { class: 'grp' },
          h('label', { for: 'trafficMap' }, 'Live traffic'),
          h('label', { class: 'toggle' }, trafficMap, 'Show live traffic on the map and your route'),
          h('label', { class: 'toggle' }, trafficAlerts, 'Voice guide for traffic: warnings ahead, clearing traffic, arrival time changes, faster routes and news'),
          TRAFFIC_NEWS_URL ? h('label', { class: 'toggle' }, trafficNews, 'Traffic news from Malaysian news sites') : null,
          h('label', { for: 'fasterSwitch', class: 'sub-label' }, 'When a faster route opens up'),
          fasterSwitch,
          h('div', { class: 'hint' }, 'The offer counts down on its Switch button and takes the faster route when it runs out, unless you tap Stay. Tap Switch to take it straight away.'),
          h(
            'div',
            { class: 'hint' },
            'Live traffic colours slow roads on the map, marks accidents, closures, roadworks and floods, warns you before the ones on your route, gives arrival times with traffic and offers a faster route when one opens up.' +
              (TRAFFIC_NEWS_URL ? ' Traffic news needs no key: headlines are collected every 20 minutes, and the ones naming roads on your route are flagged.' : ''),
          ),
        );
    const routerUrl = h('input', { id: 'routerUrl', type: 'url', value: current.routerUrl }) as HTMLInputElement;
    const overpassUrls = h('input', { id: 'overpassUrls', type: 'text', value: current.overpassUrls.replace(/\n/g, ', ') }) as HTMLInputElement;
    const photonUrl = h('input', { id: 'photonUrl', type: 'url', value: current.photonUrl }) as HTMLInputElement;

    const reset = h('button', { type: 'button', class: 'btn btn-ghost' }, 'Reset servers');
    reset.addEventListener('click', () => {
      routerUrl.value = DEFAULTS.routerUrl;
      overpassUrls.value = DEFAULTS.overpassUrls.replace(/\n/g, ', ');
      photonUrl.value = DEFAULTS.photonUrl;
    });

    let accountEl: HTMLElement | null = null;
    const acc = opts.account;
    if (acc) {
      const initials = acc.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?';
      const signOut = h('button', { type: 'button', class: 'btn btn-ghost' }, 'Sign out');
      signOut.addEventListener('click', () => {
        dlg.close('cancel');
        acc.onSignOut();
      });
      const remove = acc.onRemove ? h('button', { type: 'button', class: 'btn btn-ghost acct-remove' }, 'Remove account') : null;
      remove?.addEventListener('click', () => {
        if (!window.confirm(`Remove the account for ${acc.email} and its saved places from this browser?`)) return;
        dlg.close('cancel');
        acc.onRemove!();
      });
      accountEl = h(
        'div',
        { class: 'acct' },
        h('span', { class: 'acct-avatar', 'aria-hidden': 'true' }, initials),
        h('div', { class: 'acct-who' }, h('strong', {}, acc.name), h('span', {}, acc.email), h('small', {}, acc.kind === 'local' ? 'Account saved in this browser' : 'Account synced online')),
        h('div', { class: 'acct-actions' }, signOut, remove),
      );
    } else if (opts.account === null) {
      const signIn = h('button', { type: 'button', class: 'btn btn-ghost' }, 'Sign in');
      signIn.addEventListener('click', () => {
        dlg.close('cancel');
        opts.onSignIn?.();
      });
      accountEl = h(
        'div',
        { class: 'acct' },
        h('span', { class: 'acct-avatar', 'aria-hidden': 'true' }, '?'),
        h('div', { class: 'acct-who' }, h('strong', {}, 'Not signed in'), h('small', {}, 'Saved places stay in this browser')),
        h('div', { class: 'acct-actions' }, signIn),
      );
    }

    // The groups, gathered into tabs: the map, driving, traffic, downloads and the app itself.
    const closeUpGrp = h(
      'div',
      { class: 'grp' },
      h('label', { for: 'closeUp' }, 'Close-up at splits'),
      h('label', { class: 'toggle' }, closeUp, 'Zoom in to 20 m at turns and junctions'),
      h('div', { class: 'hint' }, 'At turns, forks, dividers, ramps, exits, entrances and junctions. The route line gets thinner so the road shows. Through every junction the route is orange from 300 m before the split (as in the junction view) and dark orange for the 100 m either side of the split itself; the other roads at the split are grey, so only the orange line is your way. Works at every map scale; between turns the automatic scale shows 100 m.'),
    );
    const phoneRows = h(
      'div',
      { class: 'voice-rows' },
      h('label', { for: 'voiceId', class: 'sub-label' }, 'Which voice'),
      voiceId,
      NATIVE && opts.voices?.install ? h('div', { class: 'off-actions' }, voiceInstall) : null,
      h(
        'div',
        { class: 'hint' },
        NATIVE
          ? 'The most natural sounding voice is picked first. For more human voices, tap Get more natural voices and install the voice data for your language in Speech Services by Google (Android may call it Install voice data), then pick one above and test it.'
          : 'The most natural sounding voice is picked first (in Edge, the "Natural" voices sound the most human).',
      ),
    );
    const cloudRows = h(
      'div',
      { class: 'voice-rows' },
      h('label', { for: 'cloudVoice', class: 'sub-label' }, 'Google voice'),
      cloudVoice,
      h(
        'div',
        { class: 'hint' },
        'Google\u2019s most human voices (Chirp 3 HD where your language has them). Uses the key under Google Maps places (Places tab); the Cloud Text-to-Speech API has to be enabled for it in Google Cloud, with billing on (a monthly free allowance covers a lot of driving). Each prompt is fetched once and kept on the phone; without internet, or when Google is slow, the phone\u2019s voice speaks instead.',
      ),
    );
    const geminiRows = h(
      'div',
      { class: 'voice-rows' },
      h('label', { for: 'geminiVoice', class: 'sub-label' }, 'Gemini voice'),
      geminiVoice,
      h('label', { for: 'geminiKey', class: 'sub-label' }, 'Gemini API key'),
      geminiKey,
      h(
        'div',
        { class: 'hint' },
        'Google’s newest voices (Gemini 3.8 TTS), asked to speak calmly and clearly like a friendly passenger giving directions, much like the new Google Maps guidance, in the language you choose. It is not the Google Maps voice itself, which Google keeps for its own app. Get a key at aistudio.google.com (Get API key); it stays on this phone. Each prompt is fetched once and kept on the phone, and prompts heard before cost nothing: at Google\u2019s paid rates an hour of driving comes to a few US cents. Without internet, or when Gemini is slow, the phone\u2019s voice speaks instead.',
      ),
    );
    const voiceGrp = h(
      'div',
      { class: 'grp' },
      h('label', { for: 'voice' }, 'Voice guidance'),
      h('label', { class: 'toggle' }, voice, 'Spoken prompts'),
      h('label', { for: 'voiceStyle', class: 'sub-label' }, 'Speaking style'),
      voiceStyle,
      h('label', { for: 'addressAs', class: 'sub-label' }, 'Call me'),
      addressAs,
      h(
        'div',
        { class: 'hint' },
        'The polite assistant speaks calmly and naturally, like a personal butler: "We\u2019re coming up to the speed limit of 110, sir." "We have arrived, sir. Your destination is on your left." Turn instructions keep the same short wording so they are quick to take in.',
      ),
    );
    const voicePickGrp = opts.voices
      ? h(
          'div',
          { class: 'grp voice-pick' },
          h('label', { for: 'voiceGender' }, 'Voice'),
          h('div', { class: 'key-row' }, voiceGender, voiceTest),
          h('label', { for: 'voiceEngine', class: 'sub-label' }, 'Voices from'),
          voiceEngine,
          phoneRows,
          cloudRows,
          geminiRows,
          voiceNote,
        )
      : null;
    syncVoiceRows();
    const laneGrp = grp('Lane guide', laneAlerts, 'Shows on the instruction board which lanes to be in before exits, entrances, junctions and turns. The GPS check marks the board when your position clearly puts you outside those lanes; phone GPS is accurate to a few metres, so it stays cautious. The voice says only the turn and how far ("In 500 metres, keep left"), never the lanes.');
    const offlineGrp = opts.pack
      ? h(
          'div',
          { class: 'grp' },
          h('label', { for: 'offlineRoutes' }, 'When TomTom is out of reach'),
          h('label', { class: 'toggle' }, offlineRoutes, 'Plan routes with the offline maps on this device, where they cover the trip'),
          h('label', { class: 'toggle' }, offlineAuto, 'Get the offline map for where I am by itself'),
          h('div', { class: 'hint' }, 'The offline map for where you are downloads on Wi-Fi in the Android app; on mobile data it asks first. Routes then come from TomTom with live traffic, then from the offline maps, then from OpenStreetMap online. Offline routes have no live traffic.'),
        )
      : null;
    const tunnelGrp = h(
      'div',
      { class: 'grp' },
      h('label', { for: 'tunnelAlerts' }, 'Tunnels'),
      h('label', { class: 'toggle' }, tunnels, 'Tunnel sign and voice warning'),
      h('div', { class: 'hint' }, 'Shows the tunnel name and length before you reach it, then the distance to the exit. Guidance keeps going on an estimated position when GPS drops out inside.'),
    );
    const tollGrp = h(
      'div',
      { class: 'grp' },
      h('label', { for: 'tollVoice' }, 'Toll plazas'),
      h('label', { for: 'tollVoice', class: 'sub-label' }, 'Voice reminder'),
      tollVoice,
      h('label', { class: 'toggle' }, tolls, 'Show the plaza over the arrival time and on the map'),
      h(
        'div',
        { class: 'hint' },
        'On expressways: "Plaza Tol Sungai Besi in 2 kilometres. Get your Touch n Go card ready", then "Toll plaza in 600 metres. Slow down and keep to the Touch n Go lanes" (in town 500 m and just before). The short setting says it about 1 km before and just before. In Japan it asks for the ETC card. Plazas come from TomTom and OpenStreetMap, and from the offline maps without internet.',
      ),
    );
    const speedGrp = h(
      'div',
      { class: 'grp' },
      h('label', { for: 'speedAlerts' }, 'Speed limits'),
      h('div', { class: 'row' }, grp('Warnings', speedAlerts), grp('Warn me', speedMargin)),
      h('label', { class: 'toggle' }, speedHighway, 'Speed limit guide on highways (expressways)'),
      h('label', { class: 'toggle' }, speedTown, 'Speed limit guide on other roads'),
      h('label', { class: 'toggle' }, speedCams, 'Speed cameras and average speed checks'),
      h(
        'div',
        { class: 'hint' },
        'The limit shows beside your speed: from TomTom and OpenStreetMap, and 110 km/h on Malaysian expressways where neither has one. Near the limit your speed turns amber with one tone and "Approaching the speed limit"; over it, red with three beeps and "Slow down", again every 30 seconds while it lasts. Turn the guide off for highways or for other roads to drop the sign and its warnings there. Speed cameras are announced 800 m ahead on expressways (300 m in town), and average speed checks when they start and end, on any road.',
      ),
    );
    const breakGrp = h(
      'div',
      { class: 'grp' },
      h('label', { for: 'focusLimit' }, 'Break reminder'),
      focusLimit,
      h('label', { for: 'focusRoads', class: 'sub-label' }, 'Count the driving on'),
      focusRoads,
      h(
        'div',
        { class: 'hint' },
        'The driving clock runs while navigating, on highways only or on all roads as you choose (with highways only, the reminders wait for the highway too). A stop of 5 minutes or more at an R&R, a petrol station, a car park or a restaurant counts as a break, and 15 minutes anywhere else. At your limit (a quarter sooner between midnight and 6 am) the app says it is time for a break and names the next R&R, then reminds you every 15 minutes, more firmly each time.',
      ),
    );
    const talkGrp = h(
      'div',
      { class: 'grp' },
      h('label', { for: 'talkMode' }, 'Talk to keep me awake'),
      talkMode,
      h('div', { class: 'talk-topics', role: 'group', 'aria-label': 'Topics' }, ...topicBoxes.map((b, i) => h('label', { class: 'toggle' }, b, TOPIC_LABEL[TALK_TOPICS[i]]))),
      opts.talk ? h('div', { class: 'off-actions' }, talkTest) : null,
      h('div', { class: 'hint' }, 'Jokes, riddles and facts at quiet moments once the break is due or you seem tired: 1,000 in English, 200 each in Malay and Japanese (in the other languages it stays quiet for now).'),
    );
    const melodyGrp = h(
      'div',
      { class: 'grp' },
      h('label', { for: 'refreshMelody' }, 'Refresh melody on highways'),
      refreshMelody,
      opts.melody ? h('div', { class: 'off-actions' }, melodyTest) : null,
      h('div', { class: 'hint' }, 'A short tune to keep you fresh on long highway stretches, in a quiet moment between the guidance, a different one each time. A break or 5 minutes off the highway starts its count again.'),
    );
    const tiredGrp = h(
      'div',
      { class: 'grp' },
      h('label', { for: 'drowsyDetect' }, 'Tiredness and checks'),
      h('label', { class: 'toggle' }, drowsyDetect, 'Watch my driving for signs of tiredness'),
      h('label', { class: 'toggle' }, pretripCheck, 'Before drives over 30 minutes, remind me to check the Touch n Go balance, fuel and the car'),
      h(
        'div',
        { class: 'hint' },
        'The tiredness check compares each minute of highway driving with your own first minutes on that drive: drifting in the lane, weaving and an unsteady speed. GPS is not a lane sensor, so treat it as an extra, and stop when you feel tired. The check before a long drive is said before guidance starts; Start now skips it.',
      ),
    );
    const rrGrp = h(
      'div',
      { class: 'grp' },
      h('label', { for: 'restGuide' }, 'R&R guide'),
      h('label', { class: 'toggle' }, restGuide, 'Tell me about R&Rs ahead, and take me in with Stop here'),
      h('div', { class: 'hint' }, 'Says "In 2 km, there is an R&R" and again 1 km before it. The card shows its name, which side it is on and what it has (petrol, EV charging, food, toilets, a prayer room).'),
    );
    // The drive camera: when it records, its quality (and so the space three hours take), the recordings.
    const driveCam = select('driveCam', current.driveCam, DRIVE_CAM_MODES);
    const camQuality = select(
      'driveCamQuality',
      current.driveCamQuality,
      (['480p', '720p', '1080p'] as const).map((q) => [q, `${QUALITY_LABEL[q]}: ${formatBytes(needBytes(q))} for 3 hours`] as [string, string]),
    );
    const camSpace = h('div', { class: 'hint', id: 'drivecam-space' }, '');
    const camRecordings = h('button', { type: 'button', class: 'btn btn-ghost' }, 'Recordings') as HTMLButtonElement;
    if (!opts.driveCam) {
      driveCam.disabled = true;
      camQuality.disabled = true;
    }
    const paintSpace = () => {
      if (!opts.driveCam) return;
      const q = camQuality.value as Settings['driveCamQuality'];
      opts.driveCam
        .space(q)
        .then((sp) => {
          const need = sp.reserve + sp.slack;
          camSpace.textContent = `Kept now: ${formatSpan(sp.storedMs)} of 3 h (${formatBytes(sp.stored)}). ${QUALITY_LABEL[q]} sets aside ${formatBytes(sp.reserve)} more before recording; ${formatBytes(sp.free)} is free${sp.fits ? '.' : `: not enough, ${formatBytes(need)} is needed. Free up space or choose a lower quality.`}`;
          camSpace.classList.toggle('is-warn', !sp.fits);
        })
        .catch(() => (camSpace.textContent = ''));
    };
    camQuality.addEventListener('change', paintSpace);
    camRecordings.addEventListener('click', () => opts.driveCam?.recordings());
    paintSpace();
    const camGrp = h(
      'div',
      { class: 'grp', id: 'drivecam-grp' },
      h('label', { for: 'driveCam' }, 'Drive camera'),
      driveCam,
      h('label', { for: 'driveCamQuality', class: 'sub-label' }, 'Video quality'),
      camQuality,
      camSpace,
      opts.driveCam ? h('div', { class: 'off-actions' }, camRecordings) : null,
      h(
        'div',
        { class: 'hint', ...(opts.driveCam ? {} : { 'data-keep': '' }) },
        opts.driveCam
          ? 'Films the road through the back camera while you drive, with your position on the map at every moment, so a replay shows the video beside the map with the car where it was. Ask: a question as each drive starts, and during a break of 2 minutes or more, before you drive on (recording pauses for breaks). Automatically: it records from the start of each drive and carries on after breaks by itself. The camera button on the driving screen starts or stops it any time. Up to 3 hours are kept, the oldest going first; before it records, the space for 3 hours at the chosen quality is set aside, and it does not start without it. No sound is recorded.'
          : 'The drive camera works in the Android app.',
      ),
    );
    const surroundGrp = h(
      'div',
      { class: 'grp' },
      h('label', { for: 'jvSurround' }, 'Junction surroundings'),
      h('label', { class: 'toggle' }, surround, 'Show buildings, land use and place names around junctions'),
      h('label', { class: 'toggle' }, mapGround, 'Lay the map under the 3D view'),
      h(
        'div',
        { class: 'hint' },
        'The 3D view shows the streets, parks and water around each junction as on the map, and every flyover, bridge and tunnel within 900 m at its real height.' +
          (opts.preview ? '' : ' Surroundings download a few hundred KB from Overpass for each upcoming junction.'),
      ),
    );
    const elevationGrp = h(
      'div',
      { class: 'grp' },
      h('label', { for: 'jvElevation' }, 'Elevation'),
      h('label', { class: 'toggle' }, elevation, 'Height strip on the junction view (climb or drop, and the grade)'),
      h('label', { class: 'toggle' }, hills, 'Hills and valleys in the 3D view'),
      h(
        'div',
        { class: 'hint' },
        'The height strip shows how the road climbs onto a flyover or drops into an underpass or tunnel ("Up onto the flyover · +6.8 m · 5%"), and long slopes. Hills come from ground height tiles online, or from the offline maps; with them off the 3D ground stays flat and they are not downloaded.',
      ),
    );
    const servers = opts.preview
      ? null
      : h(
          'div',
          { class: 'servers' },
          grp('Routing server (OSRM)', routerUrl, 'Public demo servers are for light use. Run your own for real driving (see README).'),
          grp('Junction detail (Overpass API)', overpassUrls, 'Comma separated. Tried in order.'),
          grp('Search (Photon)', photonUrl),
          h('div', { class: 'off-actions' }, reset),
        );
    let pinsGrp: HTMLElement | null = null;
    if (opts.pins) {
      const pins = opts.pins;
      const status = h('div', { class: 'pins-status' });
      const clearBtn = h('button', { type: 'button', class: 'btn btn-ghost danger-text' }, 'Remove all pins') as HTMLButtonElement;
      const show = (n: number) => {
        status.textContent = n ? `${n} pin${n === 1 ? '' : 's'} on the map.` : 'No pins on the map. Drop one with the pin button or a long-press on the map.';
        clearBtn.hidden = !n;
      };
      show(pins.count);
      let armed = false;
      clearBtn.addEventListener('click', () => {
        // Twice to be sure: the first tap asks.
        if (!armed) {
          armed = true;
          clearBtn.textContent = `Tap again to remove ${pins.count === 1 ? 'the pin' : `all ${pins.count}`}`;
          window.setTimeout(() => {
            armed = false;
            clearBtn.textContent = 'Remove all pins';
          }, 4000);
          return;
        }
        pins.clear();
        show(0);
      });
      pinsGrp = h(
        'div',
        { class: 'grp pins-grp' },
        h('label', {}, 'Pins'),
        status,
        h('div', { class: 'hint' }, 'Each pin can have a direction of travel, so a route to it arrives on the right side of a divided road. Pins are kept in this browser with your account.'),
        h('div', { class: 'off-actions' }, clearBtn),
      );
    }
    // Places you registered, and Google Maps places in search (the site's key, or your own).
    const myPlacesGrp = opts.myPlaces
      ? h(
          'div',
          { class: 'grp' },
          h('label', {}, 'My places'),
          h('div', { class: 'off-status' }, opts.myPlaces.count ? `${opts.myPlaces.count} place${opts.myPlaces.count === 1 ? '' : 's'}. ${opts.myPlaces.status}` : `None yet. ${opts.myPlaces.status}`),
          h(
            'div',
            { class: 'hint' },
            'Open any place, or drop a pin, and tap Add to my places to register it with its name, kind, a note and the direction of travel there. Private places are only yours; public ones can be found by everyone using JunctionNav, and they come first in search and stand in for a place of the same name nearby, so a wrong or missing place can be put right.',
          ),
        )
      : null;
    const googleKeyInput = h('input', {
      id: 'googleKey',
      type: 'text',
      value: current.googleKey ?? '',
      placeholder: BUILT_IN_GOOGLE_KEY ? 'Built-in key in use; paste your own to use it instead' : 'Optional: your Google Cloud API key',
      autocomplete: 'off',
      spellcheck: 'false',
    }) as HTMLInputElement;
    const googleGrp = opts.preview
      ? null
      : h(
          'div',
          { class: 'grp' },
          h('label', { for: 'googleKey' }, 'Google Maps places'),
          googleKeyInput,
          h(
            'div',
            { class: 'hint' },
            'With a key, search offers “Search Google Maps” under the results: Google’s own list and place card, shown as Google provides them, with Directions planned by JunctionNav. Every place card also has a Google Maps button (no key needed) to compare a place with Google’s. The key needs the Maps JavaScript API and the Places UI Kit turned on in Google Cloud, which asks for a billing account; the first 10,000 searches a month are free. Restrict the key to this site. For Google\u2019s natural voices (Voice tab), also turn on the Cloud Text-to-Speech API for it.',
          ),
        );
    const taKeyInput = h('input', {
      id: 'tripadvisorKey',
      type: 'text',
      value: current.tripadvisorKey ?? '',
      placeholder: BUILT_IN_TRIPADVISOR_KEY ? 'Built-in key in use; paste your own to use it instead' : 'Optional: your Tripadvisor Content API key',
      autocomplete: 'off',
      spellcheck: 'false',
    }) as HTMLInputElement;
    const travelGrp = opts.preview
      ? null
      : h(
          'div',
          { class: 'grp', id: 'travel-sites' },
          h('label', { for: 'tripadvisorKey' }, 'Travel sites'),
          taKeyInput,
          h(
            'div',
            { class: 'hint' },
            'Hotels and attractions in the Places tab have Book a stay or Tickets & tours buttons that open Booking.com, Agoda, Expedia, Trip.com, Klook, GetYourGuide, Viator and Tripadvisor at that place (no key needed; you book on their site). With a Tripadvisor key, Discover adds Tripadvisor\u2019s nearby hotels and attractions with their rating and number of reviews. Get a key at tripadvisor.com/developers: the first 5,000 calls a month are free (about 450 searches; one search is up to 11 calls). The other booking sites open their APIs only to contracted partners.',
          ),
        );
    const about = h(
      'div',
      { class: 'grp about' },
      h('label', {}, 'About'),
      h('div', { class: 'about-name' }, 'JunctionNav', h('span', { class: 'about-ver' }, APP_VERSION === 'dev' ? 'development build' : `version ${APP_VERSION}`)),
      h('div', { class: 'about-credit' }, 'Developed by ', h('strong', {}, DEVELOPER), h('br'), INSTITUTION),
    );
    /** Rarely needed fields, folded away under a title. */
    const advanced = (title: string, ...items: (HTMLElement | null)[]) =>
      h('details', { class: 'grp adv' }, h('summary', {}, title), ...items.filter((x): x is HTMLElement => !!x));
    const styleGrp = opts.preview
      ? null
      : h(
          'div',
          { class: 'grp' },
          h('label', { for: 'mapStyle' }, 'Map style'),
          style,
          h('div', { class: 'hint' }, 'JunctionNav draws the TomTom map in the app\u2019s own look, and an OpenStreetMap map when TomTom cannot answer; the other styles are OpenStreetMap maps. The MapTiler styles need a MapTiler key, and Custom style URL takes any MapLibre style: both under Advanced below.'),
        );
    const themeGrp = h(
      'div',
      { class: 'grp' },
      h('label', { for: 'theme-junction' }, 'Theme'),
      themeCards,
      h('div', { class: 'row' }, grp('Appearance', appearance), grp('Signboards', signTheme)),
      h('div', { class: 'hint' }, 'Each theme has a bright day look and a dark night look; Appearance picks between them. Signboards picks the style of the signs in the junction view (by country with Auto).'),
    );
    const langGrp = h('div', { class: 'grp' }, h('label', { for: 'lang' }, 'Language and units'), h('div', { class: 'row' }, grp('Language', lang), grp('Units', units)));
    const jvSizeGrp = grp('Junction view size', jvSize, 'How much of the screen the 3D junction view takes as you come up to a junction.');
    const tabs = [
      {
        id: 'map',
        label: 'Map',
        items: [styleGrp, themeGrp, opts.preview ? null : advanced('Advanced: custom map style', grp('Custom style URL', customStyleUrl), grp('MapTiler key', maptilerKey))],
      },
      { id: 'voice', label: 'Voice', items: [voiceGrp, voicePickGrp] },
      { id: 'guidance', label: 'Guidance', items: [laneGrp, closeUpGrp, jvSizeGrp, surroundGrp, elevationGrp, tunnelGrp, tollGrp] },
      { id: 'alerts', label: 'Alerts', items: [speedGrp, breakGrp, talkGrp, melodyGrp, tiredGrp, rrGrp] },
      { id: 'camera', label: 'Camera', items: [camGrp] },
      { id: 'traffic', label: 'Traffic', items: [trafficKeyGrp, trafficGrp] },
      { id: 'places', label: 'Places', items: [pinsGrp, myPlacesGrp, googleGrp, travelGrp] },
      { id: 'offline', label: 'Offline', items: [offlineGrp, places?.el, pack?.el] },
      { id: 'app', label: 'App', items: [accountEl, langGrp, appVersion, mapsLinksGrp, androidApp, servers ? advanced('Advanced: servers', servers) : null, about] },
    ]
      .map((t) => ({ ...t, items: t.items.filter((x): x is HTMLElement => !!x) }))
      .filter((t) => t.items.length);
    const tabList = h('div', { class: 'set-tabs', role: 'tablist', 'aria-label': 'Settings sections' });
    const panels: HTMLElement[] = [];
    const buttons: HTMLButtonElement[] = [];
    const show = (id: string, focus = false) => {
      const i = Math.max(0, tabs.findIndex((t) => t.id === id));
      buttons.forEach((b, k) => {
        b.setAttribute('aria-selected', String(k === i));
        b.tabIndex = k === i ? 0 : -1;
      });
      panels.forEach((p, k) => {
        closeTips(p);
        p.hidden = k !== i;
      });
      panels[i].scrollTop = 0;
      if (focus) buttons[i].focus();
      buttons[i].scrollIntoView({ block: 'nearest', inline: 'nearest' });
      try {
        localStorage.setItem(TAB_KEY, tabs[i].id);
      } catch {
        /* storage unavailable */
      }
    };
    tabs.forEach((t, k) => {
      const b = h('button', { type: 'button', class: 'set-tab', role: 'tab', id: `set-tab-${t.id}`, 'aria-controls': `set-panel-${t.id}`, 'data-tab': t.id }, t.label) as HTMLButtonElement;
      b.addEventListener('click', () => show(t.id));
      // Arrow keys move between tabs, Home and End to the first and last.
      b.addEventListener('keydown', (e) => {
        const next = e.key === 'ArrowRight' ? k + 1 : e.key === 'ArrowLeft' ? k - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : null;
        if (next == null) return;
        e.preventDefault();
        show(tabs[(next + tabs.length) % tabs.length].id, true);
      });
      buttons.push(b);
      tabList.append(b);
      panels.push(h('div', { class: 'set-panel', role: 'tabpanel', id: `set-panel-${t.id}`, 'aria-labelledby': `set-tab-${t.id}` }, ...t.items));
    });

    const form = h(
      'form',
      { method: 'dialog' },
      h('div', { class: 'set-head' }, h('h2', {}, 'Settings'), tabList),
      ...panels,
      h('menu', {}, h('button', { value: 'cancel', class: 'btn btn-ghost' }, 'Cancel'), h('button', { value: 'save', class: 'btn btn-primary', style: 'flex:0' }, 'Save')),
    );
    // The explanations behind each title's "i".
    foldHints(form);
    // More tabs than fit: the strip fades at the side there are more.
    const edges = () => {
      tabList.classList.toggle('more-l', tabList.scrollLeft > 4);
      tabList.classList.toggle('more-r', tabList.scrollLeft + tabList.clientWidth < tabList.scrollWidth - 4);
    };
    tabList.addEventListener('scroll', edges, { passive: true });
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(edges).observe(tabList);
    let first: string | undefined = opts.tab;
    if (!first) {
      try {
        first = localStorage.getItem(TAB_KEY) ?? undefined;
        // The tabs before they were split up.
        if (first === 'drive') first = 'voice';
        if (first === 'downloads') first = 'offline';
      } catch {
        first = undefined;
      }
    }
    show(first ?? tabs[0].id);
    const dlg = h('dialog', { class: 'settings', 'aria-label': 'Settings' }, form) as HTMLDialogElement;
    document.body.append(dlg);
    dlg.addEventListener('close', () => {
      const ok = dlg.returnValue === 'save';
      pack?.dispose();
      places?.dispose();
      dlg.remove();
      if (!ok) {
        if (skinBefore) root.dataset.skin = skinBefore;
        else delete root.dataset.skin;
        return resolve(null);
      }
      resolve({
        ...current,
        mapStyle: style.value,
        customStyleUrl: customStyleUrl.value.trim(),
        maptilerKey: maptilerKey.value.trim(),
        appearance: appearance.value as Settings['appearance'],
        theme: themeValue,
        signTheme: signTheme.value as Settings['signTheme'],
        lang: lang.value as Settings['lang'],
        units: units.value as Settings['units'],
        jvSize: jvSize.value as Settings['jvSize'],
        closeUp: closeUp.checked,
        appMode: appMode.value as Settings['appMode'],
        voice: voice.checked,
        voiceGender: voiceGender.value as Settings['voiceGender'],
        voiceId: voiceId.value,
        voiceStyle: voiceStyle.value as Settings['voiceStyle'],
        addressAs: addressAs.value as Settings['addressAs'],
        voiceEngine: voiceEngine.value as Settings['voiceEngine'],
        cloudVoice: cloudVoice.value,
        geminiVoice: geminiVoice.value,
        geminiKey: geminiKey.value.trim(),
        pretripCheck: pretripCheck.checked,
        restGuide: restGuide.checked,
        offlineRoutes: offlineRoutes.checked,
        offlineAuto: offlineAuto.checked,
        jvSurround: surround.checked,
        jvElevation: elevation.checked,
        jvHills: hills.checked,
        jvMapGround: mapGround.checked,
        laneAlerts: laneAlerts.value as Settings['laneAlerts'],
        driveCam: opts.driveCam ? (driveCam.value as Settings['driveCam']) : current.driveCam,
        driveCamQuality: opts.driveCam ? (camQuality.value as Settings['driveCamQuality']) : current.driveCamQuality,
        tunnelAlerts: tunnels.checked,
        tollAlerts: tolls.checked,
        tollVoice: tollVoice.value as Settings['tollVoice'],
        speedHighway: speedHighway.checked,
        speedTown: speedTown.checked,
        focusLimit: Number(focusLimit.value) || 0,
        focusRoads: focusRoads.value === 'all' ? 'all' : 'highway',
        talkMode: talkMode.value as Settings['talkMode'],
        talkTopics: chosenTopics(),
        drowsyDetect: drowsyDetect.checked,
        refreshMelody: Number(refreshMelody.value) || 0,
        speedAlerts: speedAlerts.value as Settings['speedAlerts'],
        speedMargin: Number(speedMargin.value) || 5,
        speedCams: speedCams.checked,
        ...(places
          ? {
              placesUpdate: places.update.value as PlacesUpdate,
              placesRadius: Number(places.radius.value) || 100,
              placesWifiOnly: places.wifiOnly.checked,
              placesOnMap: places.onMap.checked,
            }
          : {}),
        tomtomKey: tomtomKey.value.trim(),
        googleKey: googleKeyInput.value.trim(),
        tripadvisorKey: taKeyInput.value.trim(),
        services: services.value as Settings['services'],
        trafficMap: trafficMap.checked,
        trafficAlerts: trafficAlerts.checked,
        trafficNews: trafficNews.checked,
        fasterSwitch: Number(fasterSwitch.value) || 0,
        offlineUse: offlineUse.value as Settings['offlineUse'],
        routerUrl: routerUrl.value.trim() || DEFAULTS.routerUrl,
        overpassUrls: overpassUrls.value.split(',').map((s) => s.trim()).filter(Boolean).join('\n') || DEFAULTS.overpassUrls,
        photonUrl: photonUrl.value.trim() || DEFAULTS.photonUrl,
      });
    });
    dlg.showModal();
  });
}
