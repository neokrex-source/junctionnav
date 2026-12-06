/**
 * The app's languages. English, Malay and Japanese have their phrasing written out in the code
 * (src/routing/instructions.ts and the modules beside it); the others come from a catalog of
 * sentence templates each (src/i18n/cat/), put together by src/i18n/engine.ts.
 */

/** Written out in the code. */
export type HandLang = 'en' | 'ms' | 'ja';
/** From a catalog: Chinese (simplified, and traditional as in Taiwan), Korean, German, and Southeast Asia's languages. */
export type CatLang = 'zh' | 'zh-TW' | 'ko' | 'de' | 'id' | 'th' | 'vi' | 'fil' | 'km' | 'lo' | 'my';
export type LangCode = HandLang | CatLang;

export interface LangInfo {
  code: LangCode;
  /** The language's name in itself, for the picker. */
  name: string;
  /** And in English, beside it. */
  english: string;
  /** Locale for clock times and numbers. */
  locale: string;
  /** Map labels: OpenStreetMap's name keys to try, in order, before the local name. */
  osm: string[];
  /** TomTom's map label keys to try first. */
  tomtom: string[];
}

export const LANGUAGES: LangInfo[] = [
  { code: 'en', name: 'English', english: 'English', locale: 'en-GB', osm: ['name:en'], tomtom: ['name_en-GB', 'name_en-US'] },
  { code: 'ms', name: 'Bahasa Melayu', english: 'Malay', locale: 'ms-MY', osm: ['name:ms'], tomtom: ['name_ms-MY', 'name_ms'] },
  { code: 'zh', name: '中文（简体）', english: 'Chinese, simplified', locale: 'zh-CN', osm: ['name:zh-Hans', 'name:zh'], tomtom: ['name_zh-CN', 'name_zh-Hans', 'name_zh'] },
  { code: 'zh-TW', name: '中文（台灣）', english: 'Chinese, Taiwan', locale: 'zh-TW', osm: ['name:zh-Hant', 'name:zh-TW', 'name:zh'], tomtom: ['name_zh-TW', 'name_zh-Hant', 'name_zh'] },
  { code: 'ja', name: '日本語', english: 'Japanese', locale: 'ja-JP', osm: ['name:ja'], tomtom: ['name_ja-JP', 'name_ja'] },
  { code: 'ko', name: '한국어', english: 'Korean', locale: 'ko-KR', osm: ['name:ko'], tomtom: ['name_ko-KR', 'name_ko'] },
  { code: 'de', name: 'Deutsch', english: 'German', locale: 'de-DE', osm: ['name:de'], tomtom: ['name_de-DE', 'name_de'] },
  { code: 'id', name: 'Bahasa Indonesia', english: 'Indonesian', locale: 'id-ID', osm: ['name:id'], tomtom: ['name_id-ID', 'name_id'] },
  { code: 'th', name: 'ไทย', english: 'Thai', locale: 'th-TH', osm: ['name:th'], tomtom: ['name_th-TH', 'name_th'] },
  { code: 'vi', name: 'Tiếng Việt', english: 'Vietnamese', locale: 'vi-VN', osm: ['name:vi'], tomtom: ['name_vi-VN', 'name_vi'] },
  { code: 'fil', name: 'Filipino', english: 'Filipino', locale: 'fil-PH', osm: ['name:fil', 'name:tl'], tomtom: ['name_fil-PH', 'name_tl'] },
  { code: 'km', name: 'ខ្មែរ', english: 'Khmer', locale: 'km-KH', osm: ['name:km'], tomtom: ['name_km-KH', 'name_km'] },
  { code: 'lo', name: 'ລາວ', english: 'Lao', locale: 'lo-LA', osm: ['name:lo'], tomtom: ['name_lo-LA', 'name_lo'] },
  { code: 'my', name: 'မြန်မာ', english: 'Burmese', locale: 'my-MM', osm: ['name:my'], tomtom: ['name_my-MM', 'name_my'] },
];

const BY_CODE = new Map(LANGUAGES.map((l) => [l.code, l]));

export function langInfo(lang: LangCode): LangInfo {
  return BY_CODE.get(lang) ?? LANGUAGES[0];
}

export function isLang(x: unknown): x is LangCode {
  return typeof x === 'string' && BY_CODE.has(x as LangCode);
}

/** Languages written in Latin letters, whose map labels fall back on the Latin form of a local name. */
const LATIN = new Set<LangCode>(['en', 'ms', 'de', 'id', 'vi', 'fil']);
export function latinScript(lang: LangCode): boolean {
  return LATIN.has(lang);
}

export function isHand(lang: LangCode): lang is HandLang {
  return lang === 'en' || lang === 'ms' || lang === 'ja';
}

/** Locale for clock times ("9:30 am", "21:30"). */
export function localeOf(lang: LangCode): string {
  return langInfo(lang).locale;
}

/**
 * The language part of a tag as voices name it, so the phone's and Google's voices are found for
 * each language: Android names Indonesian "in" and Hebrew "iw", Mandarin is "cmn" as well as "zh",
 * Filipino "fil" or "tl", and some engines use the three letter codes ("eng", "jpn"). Chinese
 * voices of Hong Kong and Macau speak Cantonese, so they are not Mandarin's.
 */
export function voiceBase(tag: string): string {
  const t = tag.toLowerCase().replace(/_/g, '-');
  const raw = t.split('-')[0];
  const base = VOICE_ALIAS[raw] ?? raw;
  if (base === 'zh' && /^(HK|MO)$/.test(regionOf(t))) return 'yue';
  return base;
}
const VOICE_ALIAS: Record<string, string> = {
  in: 'id', cmn: 'zh', tl: 'fil', iw: 'he',
  eng: 'en', msa: 'ms', may: 'ms', zsm: 'ms', jpn: 'ja', zho: 'zh', chi: 'zh', kor: 'ko', deu: 'de', ger: 'de',
  ind: 'id', tha: 'th', vie: 'vi', tgl: 'fil', khm: 'km', lao: 'lo', mya: 'my', bur: 'my',
};

/** The region of a tag in upper case ("TW" of "zh-Hant-TW"), or ''. */
export function regionOf(tag: string): string {
  const parts = tag.replace(/_/g, '-').split('-').slice(1);
  return (parts.find((p) => /^([a-z]{2}|\d{3})$/i.test(p)) ?? '').toUpperCase();
}

/** Whether a voice tagged `tag` speaks the language and region of `want` ("cmn-TW" does "zh-TW"). */
export function sameVoiceLang(tag: string, want: string): boolean {
  return voiceBase(tag) === voiceBase(want) && regionOf(tag) === regionOf(want);
}

/** The tag Google's voices go by: Mandarin is "cmn-CN" and "cmn-TW" there. */
export function cloudTag(tag: string): string {
  return voiceBase(tag) === 'zh' ? `cmn-${regionOf(tag) || 'CN'}` : tag;
}
