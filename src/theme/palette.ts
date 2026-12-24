/**
 * The app's colours in JavaScript, for each look (Lime on graphite, Emerald, Blue, Fuchsia, JunctionNav, Casual): the map, the route line and the markers. The CSS side of the
 * same palette lives in src/styles/app.css (the --tokens), the junction views have theirs in
 * render3d.ts and surroundRender.ts, all from the same set of hues:
 *
 *   Day   (light purple): light grey #F2F0F6, white, black #121016, violet #7C3AED
 *   Night (dark purple):  near-black #0B0910, plum #1A0D2E, white, lilac #B77BFF
 *   Both: amber for warnings, rose for danger, green for confirmations; orange for the route
 *   through a junction (and in the junction views), grey for the other roads at the split.
 */
export interface MapPalette {
  land: string;
  urban: string;
  industrial: string;
  park: string;
  wood: string;
  water: string;
  waterLine: string;
  building: string;
  buildingLine: string;
  minor: string;
  minorCase: string;
  major: string;
  majorCase: string;
  highway: string;
  highwayCase: string;
  link: string;
  tunnel: string;
  rail: string;
  runway: string;
  label: string;
  labelMajor: string;
  labelHalo: string;
  place: string;
  boundary: string;
}

export interface Theme {
  night: boolean;
  /** The route line, its casing and glow, the part already driven, other routes. */
  route: string;
  routeCasing: string;
  routeGlow: string;
  passed: string;
  alt: string;
  /** Text and arrow colour on top of the route colour. */
  routeInk: string;
  /** The impulses that run along the route while navigating: a bright core and its glow. */
  pulse: string;
  pulseGlow: string;
  /**
   * The route through a junction: orange from 300 m before the split (the same as the route in
   * the junction views), dark orange for the 100 m either side of the split itself, with its
   * outline and (at night) glow.
   */
  junction: string;
  junctionCore: string;
  junctionCasing: string;
  junctionGlow: string;
  /** The other roads at the split (the ones not to take): a neutral grey, and the outline that lifts them off the map. */
  fork: string;
  forkCasing: string;
  pin: string;
  map: MapPalette;
}

export const DAY: Theme = {
  night: false,
  route: '#7c3aed',
  routeCasing: '#3b1680',
  routeGlow: 'rgba(124, 58, 237, 0)',
  passed: '#b1a9bf',
  alt: '#b9aee0',
  routeInk: '#ffffff',
  pulse: '#ffffff',
  pulseGlow: '#a78bfa',
  junction: '#ea580c',
  junctionCore: '#9a3412',
  junctionCasing: '#7c2d12',
  junctionGlow: 'rgba(234, 88, 12, 0)',
  fork: '#8a8398',
  forkCasing: '#ffffff',
  pin: '#f43f5e',
  map: {
    land: '#f4f3f7',
    urban: '#efedf3',
    industrial: '#eae8ef',
    park: '#e1ede3',
    wood: '#d5e7d8',
    water: '#d7dcf4',
    waterLine: '#bcc5ee',
    building: '#e5e2eb',
    buildingLine: '#d5d0de',
    minor: '#ffffff',
    minorCase: '#dcd7e4',
    major: '#ffffff',
    majorCase: '#c7c0d4',
    highway: '#e9defc',
    highwayCase: '#b49fe0',
    link: '#f2ebfd',
    tunnel: '#eae6f0',
    rail: '#b3abc0',
    runway: '#e6e3ec',
    label: '#4a4458',
    labelMajor: '#1e1a26',
    labelHalo: '#ffffff',
    place: '#15121b',
    boundary: '#a99fbd',
  },
};

export const NIGHT: Theme = {
  night: true,
  route: '#b77bff',
  routeCasing: '#2e0f57',
  routeGlow: 'rgba(183, 123, 255, 0.36)',
  passed: '#4a3d63',
  alt: '#5d4d7d',
  routeInk: '#0b0910',
  pulse: '#faf5ff',
  pulseGlow: '#d8b4fe',
  junction: '#fb923c',
  junctionCore: '#ea580c',
  junctionCasing: '#431407',
  junctionGlow: 'rgba(251, 146, 60, 0.34)',
  fork: '#7a7190',
  forkCasing: '#0b0910',
  pin: '#fb7185',
  map: {
    land: '#0d0a14',
    urban: '#110d1a',
    industrial: '#130f1c',
    park: '#0f1a16',
    wood: '#0d1c16',
    water: '#140f2e',
    waterLine: '#221a4c',
    building: '#1a1426',
    buildingLine: '#261d36',
    // Roads in soft lavender greys, brighter for bigger roads so the tiers read at a glance, with
    // a near-black edge; low in colour, so the route (saturated lilac with a glow) stays on top.
    minor: '#5a536e',
    minorCase: '#07050b',
    major: '#8a82a3',
    majorCase: '#07050b',
    highway: '#b4abcc',
    highwayCase: '#2b2245',
    link: '#9d94b9',
    tunnel: '#3a3350',
    rail: '#5b5270',
    runway: '#2a2338',
    label: '#cbc3dd',
    labelMajor: '#f0eaf8',
    labelHalo: '#0d0a14',
    place: '#f1ecf8',
    boundary: '#4a3d63',
  },
};

/**
 * Lime on graphite: graphite banners and panels with a lime route, sporty and bright at night.
 * The roads are plain cool greys so the lime line stands alone; by day the route is a deeper lime
 * with a dark edge so it holds on a light map. (Lime sits nearer the yellow of slow traffic than
 * the other looks' routes do.) The default look.
 */
export const LIME_DAY: Theme = {
  night: false,
  route: '#65a30d',
  routeCasing: '#1a2e05',
  routeGlow: 'rgba(101, 163, 13, 0)',
  passed: '#b0b5bb',
  alt: '#c3d9a0',
  routeInk: '#ffffff',
  pulse: '#ffffff',
  pulseGlow: '#d9f99d',
  junction: '#ea580c',
  junctionCore: '#9a3412',
  junctionCasing: '#7c2d12',
  junctionGlow: 'rgba(234, 88, 12, 0)',
  fork: '#868c94',
  forkCasing: '#ffffff',
  pin: '#dc2626',
  map: {
    land: '#f1f2f3',
    urban: '#eceef0',
    industrial: '#e7e9eb',
    park: '#e0ebda',
    wood: '#d3e4cd',
    water: '#d5e1ec',
    waterLine: '#b6c8da',
    building: '#e3e5e8',
    buildingLine: '#d1d5da',
    minor: '#ffffff',
    minorCase: '#d5d8dc',
    major: '#ffffff',
    majorCase: '#bfc4ca',
    highway: '#e6e8eb',
    highwayCase: '#8e959d',
    link: '#f2f3f5',
    tunnel: '#e8eaec',
    rail: '#aeb4bb',
    runway: '#e2e4e7',
    label: '#464c54',
    labelMajor: '#1a1d21',
    labelHalo: '#ffffff',
    place: '#121417',
    boundary: '#a3a9b0',
  },
};

export const LIME_NIGHT: Theme = {
  night: true,
  route: '#a3e635',
  routeCasing: '#1a2e05',
  routeGlow: 'rgba(163, 230, 53, 0.38)',
  passed: '#3a4233',
  alt: '#4f6a2a',
  routeInk: '#0b0d10',
  pulse: '#f7fee7',
  pulseGlow: '#d9f99d',
  junction: '#fb923c',
  junctionCore: '#ea580c',
  junctionCasing: '#431407',
  junctionGlow: 'rgba(251, 146, 60, 0.34)',
  fork: '#737a82',
  forkCasing: '#0b0d10',
  pin: '#f87171',
  map: {
    land: '#0b0d10',
    urban: '#101317',
    industrial: '#12151a',
    park: '#0e1a12',
    wood: '#0c1b10',
    water: '#0d1522',
    waterLine: '#1b2a40',
    building: '#171a1f',
    buildingLine: '#23272e',
    // Roads in plain greys, brighter for bigger roads, all well under the route.
    minor: '#51575f',
    minorCase: '#050608',
    major: '#828891',
    majorCase: '#050608',
    highway: '#adb3ba',
    highwayCase: '#262a30',
    link: '#969ca4',
    tunnel: '#363b42',
    rail: '#545a62',
    runway: '#24282e',
    label: '#c9ced4',
    labelMajor: '#f1f3f5',
    labelHalo: '#0b0d10',
    place: '#f3f5f7',
    boundary: '#464c54',
  },
};

/**
 * Emerald: calm greens, the route emerald by day and a glowing mint by night, on plain grey roads.
 * (With red-green colour blindness, red traffic on a green route is hard to tell apart.)
 */
export const EMERALD_DAY: Theme = {
  night: false,
  route: '#059669',
  routeCasing: '#064e3b',
  routeGlow: 'rgba(5, 150, 105, 0)',
  passed: '#aeb8b3',
  alt: '#9fd8c2',
  routeInk: '#ffffff',
  pulse: '#ffffff',
  pulseGlow: '#6ee7b7',
  junction: '#ea580c',
  junctionCore: '#9a3412',
  junctionCasing: '#7c2d12',
  junctionGlow: 'rgba(234, 88, 12, 0)',
  fork: '#858e8a',
  forkCasing: '#ffffff',
  pin: '#dc2626',
  map: {
    land: '#f3f4f3',
    urban: '#eef0ef',
    industrial: '#e9ebea',
    park: '#dfece0',
    wood: '#d2e6d5',
    water: '#d6e2ee',
    waterLine: '#b8cadc',
    building: '#e4e7e5',
    buildingLine: '#d3d8d5',
    minor: '#ffffff',
    minorCase: '#d6dad8',
    major: '#ffffff',
    majorCase: '#bfc6c2',
    highway: '#e7eae8',
    highwayCase: '#8f9894',
    link: '#f3f4f3',
    tunnel: '#e9ebea',
    rail: '#afb6b2',
    runway: '#e3e6e4',
    label: '#454d49',
    labelMajor: '#18201c',
    labelHalo: '#ffffff',
    place: '#111714',
    boundary: '#a2aaa6',
  },
};

export const EMERALD_NIGHT: Theme = {
  night: true,
  route: '#34d399',
  routeCasing: '#022c22',
  routeGlow: 'rgba(52, 211, 153, 0.38)',
  passed: '#33443c',
  alt: '#2f6b55',
  routeInk: '#0a0f0d',
  pulse: '#ecfdf5',
  pulseGlow: '#a7f3d0',
  junction: '#fb923c',
  junctionCore: '#ea580c',
  junctionCasing: '#431407',
  junctionGlow: 'rgba(251, 146, 60, 0.34)',
  fork: '#727c77',
  forkCasing: '#0a0f0d',
  pin: '#f87171',
  map: {
    land: '#0a0f0d',
    urban: '#0f1512',
    industrial: '#111814',
    park: '#0c1a12',
    wood: '#0a1a10',
    water: '#0d1522',
    waterLine: '#1b2a40',
    building: '#151c19',
    buildingLine: '#212b26',
    // Roads in plain greys, brighter for bigger roads, all well under the route.
    minor: '#505855',
    minorCase: '#050706',
    major: '#818a86',
    majorCase: '#050706',
    highway: '#acb5b1',
    highwayCase: '#252d29',
    link: '#959e9a',
    tunnel: '#353d39',
    rail: '#535c58',
    runway: '#232a27',
    label: '#c8d1cc',
    labelMajor: '#f1f5f3',
    labelHalo: '#0a0f0d',
    place: '#f2f6f4',
    boundary: '#45504b',
  },
};

/** Blue: the familiar navigation blue, royal by day and sky blue by night, on plain grey roads. */
export const BLUE_DAY: Theme = {
  night: false,
  route: '#2563eb',
  routeCasing: '#1e3a8a',
  routeGlow: 'rgba(37, 99, 235, 0)',
  passed: '#adb5c2',
  alt: '#a9c1f0',
  routeInk: '#ffffff',
  pulse: '#ffffff',
  pulseGlow: '#93c5fd',
  junction: '#ea580c',
  junctionCore: '#9a3412',
  junctionCasing: '#7c2d12',
  junctionGlow: 'rgba(234, 88, 12, 0)',
  fork: '#858d9a',
  forkCasing: '#ffffff',
  pin: '#dc2626',
  map: {
    land: '#f2f4f7',
    urban: '#edf0f4',
    industrial: '#e8ebf0',
    park: '#dfece2',
    wood: '#d2e6d7',
    water: '#d4e1ec',
    waterLine: '#b3c9e4',
    building: '#e3e7ed',
    buildingLine: '#d1d7e0',
    minor: '#ffffff',
    minorCase: '#d4dae3',
    major: '#ffffff',
    majorCase: '#bcc5d2',
    highway: '#e6eaf0',
    highwayCase: '#8c97a8',
    link: '#f2f4f7',
    tunnel: '#e8ebf0',
    rail: '#adb5c2',
    runway: '#e2e6ec',
    label: '#444c5a',
    labelMajor: '#161b25',
    labelHalo: '#ffffff',
    place: '#10141c',
    boundary: '#a0a9b8',
  },
};

export const BLUE_NIGHT: Theme = {
  night: true,
  route: '#60a5fa',
  routeCasing: '#172554',
  routeGlow: 'rgba(96, 165, 250, 0.4)',
  passed: '#323b4d',
  alt: '#3b5a8f',
  routeInk: '#0a0d14',
  pulse: '#eff6ff',
  pulseGlow: '#bfdbfe',
  junction: '#fb923c',
  junctionCore: '#ea580c',
  junctionCasing: '#431407',
  junctionGlow: 'rgba(251, 146, 60, 0.34)',
  fork: '#717a89',
  forkCasing: '#0a0d14',
  pin: '#f87171',
  map: {
    land: '#0a0d14',
    urban: '#0f131b',
    industrial: '#11161e',
    park: '#0d1a14',
    wood: '#0b1a12',
    water: '#0b1530',
    waterLine: '#18294f',
    building: '#151a24',
    buildingLine: '#212836',
    // Roads in plain greys, brighter for bigger roads, all well under the route.
    minor: '#4f5767',
    minorCase: '#05070b',
    major: '#7f8898',
    majorCase: '#05070b',
    highway: '#aab3c3',
    highwayCase: '#242b3a',
    link: '#939cad',
    tunnel: '#343c4b',
    rail: '#525b6b',
    runway: '#222936',
    label: '#c6cdd9',
    labelMajor: '#eff3f9',
    labelHalo: '#0a0d14',
    place: '#f1f4f9',
    boundary: '#444d5d',
  },
};

/**
 * Fuchsia: the route as the brightest thing on the map. Fuchsia stays clear of the traffic colours
 * (yellow and red), the orange route through a junction and the blue of water, and stands out on
 * light and dark maps alike, also to colour-blind eyes, which is why aircraft displays draw the
 * flight plan in it. The roads are neutral greys so nothing else on the map shares its colour.
 */
export const FUCHSIA_DAY: Theme = {
  night: false,
  route: '#c026d3',
  routeCasing: '#4a044e',
  routeGlow: 'rgba(192, 38, 211, 0)',
  passed: '#b8acbb',
  alt: '#dcaee3',
  routeInk: '#ffffff',
  pulse: '#ffffff',
  pulseGlow: '#f0abfc',
  junction: '#ea580c',
  junctionCore: '#9a3412',
  junctionCasing: '#7c2d12',
  junctionGlow: 'rgba(234, 88, 12, 0)',
  fork: '#8c8490',
  forkCasing: '#ffffff',
  pin: '#dc2626',
  map: {
    land: '#f4f3f4',
    urban: '#efeeef',
    industrial: '#eae8ea',
    park: '#e0ede2',
    wood: '#d4e7d8',
    water: '#d6e2ef',
    waterLine: '#b9cbe0',
    building: '#e6e3e6',
    buildingLine: '#d6d1d6',
    minor: '#ffffff',
    minorCase: '#d9d5d9',
    major: '#ffffff',
    majorCase: '#c3bcc3',
    highway: '#ebe8eb',
    highwayCase: '#9f969f',
    link: '#f4f2f4',
    tunnel: '#eae8ea',
    rail: '#b5aeb5',
    runway: '#e5e2e5',
    label: '#4b4550',
    labelMajor: '#1d1a20',
    labelHalo: '#ffffff',
    place: '#151217',
    boundary: '#aaa0ab',
  },
};

export const FUCHSIA_NIGHT: Theme = {
  night: true,
  route: '#f472d0',
  routeCasing: '#3b0640',
  routeGlow: 'rgba(244, 114, 208, 0.4)',
  passed: '#4d3a50',
  alt: '#6e4a72',
  routeInk: '#0d0910',
  pulse: '#fff0fb',
  pulseGlow: '#f5b5f0',
  junction: '#fb923c',
  junctionCore: '#ea580c',
  junctionCasing: '#431407',
  junctionGlow: 'rgba(251, 146, 60, 0.34)',
  fork: '#7d7280',
  forkCasing: '#0d0910',
  pin: '#f87171',
  map: {
    land: '#0d0b0e',
    urban: '#121013',
    industrial: '#141115',
    park: '#0f1a15',
    wood: '#0d1c15',
    water: '#0f1524',
    waterLine: '#1d2a44',
    building: '#1a161b',
    buildingLine: '#27212a',
    // Roads in plain greys, brighter for bigger roads, all well under the fuchsia route.
    minor: '#57505a',
    minorCase: '#060507',
    major: '#88818b',
    majorCase: '#060507',
    highway: '#b3acb5',
    highwayCase: '#2b252d',
    link: '#9b949e',
    tunnel: '#3a343c',
    rail: '#5a525c',
    runway: '#28232a',
    label: '#cdc4cf',
    labelMajor: '#f3edf4',
    labelHalo: '#0d0b0e',
    place: '#f4eef5',
    boundary: '#4d4150',
  },
};

/**
 * Casual: warm and friendly. By day a cream map with mint parks, sky-blue water and peach
 * expressways, coral for the app's accents and a teal route; by night a cosy navy with warm
 * roads and the route in bright aqua.
 */
export const CASUAL_DAY: Theme = {
  night: false,
  route: '#0d9488',
  routeCasing: '#0b4f4a',
  routeGlow: 'rgba(13, 148, 136, 0)',
  passed: '#c9b8a6',
  alt: '#9fd8d0',
  routeInk: '#ffffff',
  pulse: '#ffffff',
  pulseGlow: '#5eead4',
  junction: '#f97316',
  junctionCore: '#c2410c',
  junctionCasing: '#7c2d12',
  junctionGlow: 'rgba(249, 115, 22, 0)',
  fork: '#a8958a',
  forkCasing: '#ffffff',
  pin: '#e11d48',
  map: {
    land: '#fbf4ea',
    urban: '#f6ede2',
    industrial: '#f1e8dc',
    park: '#d9f0d0',
    wood: '#c9e8bd',
    water: '#bfe3f5',
    waterLine: '#9fd2ec',
    building: '#efe4d6',
    buildingLine: '#e2d4c2',
    minor: '#ffffff',
    minorCase: '#ead9c6',
    major: '#ffffff',
    majorCase: '#e6c9a8',
    highway: '#ffd9a8',
    highwayCase: '#f0a35e',
    link: '#ffe7c7',
    tunnel: '#f1e6d8',
    rail: '#c9b8a6',
    runway: '#ece2d6',
    label: '#6b5a50',
    labelMajor: '#2b2320',
    labelHalo: '#ffffff',
    place: '#2b2320',
    boundary: '#d4b8a0',
  },
};

export const CASUAL_NIGHT: Theme = {
  night: true,
  route: '#4fe3d2',
  routeCasing: '#0b2e2b',
  routeGlow: 'rgba(79, 227, 210, 0.34)',
  passed: '#3a4566',
  alt: '#3b6f75',
  routeInk: '#0d1424',
  pulse: '#f0fffd',
  pulseGlow: '#99f6e4',
  junction: '#fb923c',
  junctionCore: '#ea580c',
  junctionCasing: '#3b1a08',
  junctionGlow: 'rgba(251, 146, 60, 0.32)',
  fork: '#6b7699',
  forkCasing: '#121829',
  pin: '#fb7185',
  map: {
    land: '#121829',
    urban: '#161d31',
    industrial: '#182036',
    park: '#13261f',
    wood: '#11281f',
    water: '#0e2340',
    waterLine: '#183660',
    building: '#1d2540',
    buildingLine: '#273152',
    minor: '#3a4566',
    minorCase: '#0b0f1c',
    major: '#5a6690',
    majorCase: '#0b0f1c',
    highway: '#d9a37a',
    highwayCase: '#3a2a24',
    link: '#b48a6c',
    tunnel: '#2a3354',
    rail: '#46507a',
    runway: '#232b48',
    label: '#c9c3d9',
    labelMajor: '#fdf3ea',
    labelHalo: '#121829',
    place: '#fff6ee',
    boundary: '#46507a',
  },
};

/** The looks of the app, each by day and night. */
export type ThemeId = 'lime' | 'emerald' | 'blue' | 'fuchsia' | 'junction' | 'casual';

/** The look of a new install. */
export const DEFAULT_THEME: ThemeId = 'lime';

export const THEMES: Record<ThemeId, { label: string; day: Theme; night: Theme; bar: { day: string; night: string } }> = {
  lime: { label: 'Lime on graphite', day: LIME_DAY, night: LIME_NIGHT, bar: { day: '#1f2937', night: '#111827' } },
  emerald: { label: 'Emerald', day: EMERALD_DAY, night: EMERALD_NIGHT, bar: { day: '#047857', night: '#052e1f' } },
  blue: { label: 'Blue', day: BLUE_DAY, night: BLUE_NIGHT, bar: { day: '#1d4ed8', night: '#0b1a3a' } },
  fuchsia: { label: 'Fuchsia', day: FUCHSIA_DAY, night: FUCHSIA_NIGHT, bar: { day: '#a21caf', night: '#2a0a2e' } },
  junction: { label: 'JunctionNav', day: DAY, night: NIGHT, bar: { day: '#7c3aed', night: '#1a0d2e' } },
  casual: { label: 'Casual', day: CASUAL_DAY, night: CASUAL_NIGHT, bar: { day: '#ff6b4a', night: '#232b4a' } },
};

let current: ThemeId = 'junction';

/** The look the map, the route and the rest of the app draw with from now on. */
export function setThemeId(id: ThemeId) {
  current = THEMES[id] ? id : 'junction';
}

export function themeId(): ThemeId {
  return current;
}

export function themeFor(night: boolean, id: ThemeId = current): Theme {
  const t = THEMES[id] ?? THEMES.junction;
  return night ? t.night : t.day;
}
