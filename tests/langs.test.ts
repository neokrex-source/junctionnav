import { describe, expect, it, vi } from 'vitest';
import { cloudTag, isLang, LANGUAGES, localeOf, regionOf, sameVoiceLang, voiceBase } from '../src/i18n/langs';
import { pickVoice, voicesFor, type VoiceInfo } from '../src/nav/sources';
import { CloudTts, cloudVoicesFor, pickCloudVoice, type CloudVoice } from '../src/voice/cloud';
import { LANGS } from '../src/routing/instructions';
import { ttName } from '../src/map/tomtomStyle';
import { tunnelName, type TunnelSpan } from '../src/nav/tunnels';

const v = (id: string, lang: string, gender: VoiceInfo['gender'] = null, local = true): VoiceInfo => ({ id, label: id, lang, gender, index: 0, local });

describe('the languages in the picker', () => {
  it('has the fourteen asked for, each with its own speech language', () => {
    expect(LANGUAGES.map((l) => l.code)).toEqual(['en', 'ms', 'zh', 'zh-TW', 'ja', 'ko', 'de', 'id', 'th', 'vi', 'fil', 'km', 'lo', 'my']);
    for (const l of LANGUAGES) {
      expect(LANGS[l.code].speechLang.length).toBeGreaterThan(1);
      expect(localeOf(l.code)).toBe(l.locale);
    }
    expect(isLang('zh-TW')).toBe(true);
    expect(isLang('xx')).toBe(false);
  });
});

describe('finding a voice for each language', () => {
  it('reads the language and region of a tag the way phones and Google write them', () => {
    expect(voiceBase('in-ID')).toBe('id'); // Android's old code for Indonesian
    expect(voiceBase('in_ID')).toBe('id');
    expect(voiceBase('cmn-TW')).toBe('zh');
    expect(voiceBase('zh-Hant-TW')).toBe('zh');
    expect(voiceBase('tl-PH')).toBe('fil');
    expect(voiceBase('eng-GBR')).toBe('en');
    expect(voiceBase('zh-HK')).toBe('yue'); // Cantonese, not Mandarin
    expect(regionOf('zh-Hant-TW')).toBe('TW');
    expect(sameVoiceLang('cmn-TW', 'zh-TW')).toBe(true);
    expect(sameVoiceLang('cmn-CN', 'zh-TW')).toBe(false);
    expect(cloudTag('zh-TW')).toBe('cmn-TW');
    expect(cloudTag('zh-CN')).toBe('cmn-CN');
    expect(cloudTag('ko-KR')).toBe('ko-KR');
  });

  it('gives Filipino a Filipino voice, never a Finnish one', () => {
    const list = voicesFor([v('fi-fi-x-fia', 'fi-FI', 'female'), v('fil-ph-x-fie', 'fil-PH', 'female')], 'fil-PH', { online: true, native: true });
    expect(list.map((x) => x.id)).toEqual(['fil-ph-x-fie']);
  });

  it('finds Indonesian voices Android lists as "in", and Taiwan voices listed as Mandarin', () => {
    expect(voicesFor([v('in-id-x-idc', 'in-ID', 'female')], 'id-ID', { online: true }).length).toBe(1);
    const zh = [v('cn', 'zh-CN', 'female'), v('tw', 'cmn-TW', 'female'), v('hk', 'zh-HK', 'female')];
    expect(voicesFor(zh, 'zh-TW', { online: true }).map((x) => x.id)).toEqual(['tw', 'cn']);
    expect(voicesFor(zh, 'zh-CN', { online: true }).map((x) => x.id)).toEqual(['cn', 'tw']);
  });

  it('picks the right Google voice for Taiwan and asks Google for Mandarin by its own code', async () => {
    const voices: CloudVoice[] = [
      { name: 'cmn-CN-Chirp3-HD-Aoede', languageCodes: ['cmn-CN'], ssmlGender: 'FEMALE' },
      { name: 'cmn-TW-Wavenet-A', languageCodes: ['cmn-TW'], ssmlGender: 'FEMALE' },
    ];
    expect(cloudVoicesFor(voices, 'zh-TW')[0].name).toBe('cmn-TW-Wavenet-A');
    expect(pickCloudVoice(voices, 'zh-TW', 'female')?.name).toBe('cmn-TW-Wavenet-A');

    const fetchFn = vi.fn(async () => new Response(JSON.stringify({ voices }), { status: 200 }));
    const tts = new CloudTts(() => 'k', fetchFn as unknown as typeof fetch);
    await tts.voices('zh-TW').catch(() => []);
    expect(String((fetchFn.mock.calls[0] as unknown[])[0])).toContain('languageCode=cmn-TW');
  });

  it('falls back on a lower voice when the phone has no man’s voice in the language', () => {
    const r = pickVoice([v('th-th-x-thc', 'th-TH', 'female')], 'th-TH', { gender: 'male', id: '' });
    expect(r.voice).toBeNull();
  });
});

describe('names in the chosen language', () => {
  it('labels TomTom maps in the language where the map has it', () => {
    expect(JSON.stringify(ttName('zh-TW'))).toContain('name_zh-TW');
    expect(JSON.stringify(ttName('de'))).toContain('name_de-DE');
    expect(JSON.stringify(ttName('en'))).toBe(JSON.stringify(ttName('en')));
  });

  it('says a tunnel’s name in the language, falling back from traditional to any Chinese', () => {
    const span = { names: { zh: '隧道甲', 'zh-Hant': '隧道乙' }, name: 'Terowong' } as unknown as TunnelSpan;
    expect(tunnelName(span, 'zh-TW')).toBe('隧道乙');
    expect(tunnelName({ ...span, names: { zh: '隧道甲' } }, 'zh-TW')).toBe('隧道甲');
    expect(tunnelName(span, 'ko')).toBe('Terowong');
  });
});
