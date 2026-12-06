/** The catalogs of the languages that come from one (see langs.ts). */
import type { Catalog } from './catalog';
import { isHand, type CatLang, type LangCode } from './langs';
import { ZH } from './cat/zh';
import { ZH_TW } from './cat/zh-TW';
import { KO } from './cat/ko';
import { DE } from './cat/de';
import { ID } from './cat/id';
import { TH } from './cat/th';
import { VI } from './cat/vi';
import { FIL } from './cat/fil';
import { KM } from './cat/km';
import { LO } from './cat/lo';
import { MY } from './cat/my';

export const CATALOGS: Record<CatLang, Catalog> = {
  zh: ZH,
  'zh-TW': ZH_TW,
  ko: KO,
  de: DE,
  id: ID,
  th: TH,
  vi: VI,
  fil: FIL,
  km: KM,
  lo: LO,
  my: MY,
};

/** The catalog a language speaks from, or null for the ones written out in the code. */
export function catalogOf(lang: LangCode): Catalog | null {
  return isHand(lang) ? null : (CATALOGS[lang] ?? null);
}
