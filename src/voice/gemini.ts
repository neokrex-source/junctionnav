/**
 * Google's newest voices: Gemini 3.8 Flash-Lite TTS on the Gemini API, beside the phone's own
 * voices and Cloud Text-to-Speech's Chirp 3 HD. The same 30 Gemini voices, asked to speak like a
 * calm, friendly passenger giving directions (the way Google Maps' own guidance has gone), in
 * whatever language the prompt is in. It needs a Gemini API key (Google AI Studio). Each text is
 * fetched once and kept on the phone, so prompts heard before play at once and work offline;
 * anything not ready in time, or any error, falls back to the phone's voice (src/nav/sources.ts).
 *
 * The request is generateContent with the audio answer: the text with a short, constant style
 * note, and the voice by name. The 3.8 models answer with a complete WAV (24 kHz, mono, 16-bit);
 * older ones with raw PCM, which gets a WAV header here. Should the API turn down the 3.8 form of
 * the request, the older one (the voice as a prebuilt voice, no style note) is tried once and
 * kept; a model the API does not know is followed by the next one.
 */

import { CACHE, CloudError, base64ToBytes, hash, type CloudProblem, type CloudVoice, type SpeechCloud } from './cloud';

const API = 'https://generativelanguage.googleapis.com/v1beta';
/** Fast and inexpensive (Google's pick for voice agents) first, then the fuller model. */
export const GEMINI_MODELS = ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts'] as const;
/** One short note, the same every time (Google's advice for voice agents: no long persona per call). */
export const GEMINI_STYLE = 'calm, warm and clear, like a friendly passenger giving directions';

export interface GeminiVoiceInfo {
  name: string;
  gender: 'female' | 'male';
  /** Google's one word for how it sounds. */
  trait: string;
}

/** The 30 prebuilt voices with Google's descriptions: for a driving voice, clear and warm ones first. */
export const GEMINI_VOICES: readonly GeminiVoiceInfo[] = [
  { name: 'Sulafat', gender: 'female', trait: 'warm' },
  { name: 'Erinome', gender: 'female', trait: 'clear' },
  { name: 'Despina', gender: 'female', trait: 'smooth' },
  { name: 'Vindemiatrix', gender: 'female', trait: 'gentle' },
  { name: 'Achernar', gender: 'female', trait: 'soft' },
  { name: 'Callirrhoe', gender: 'female', trait: 'easy-going' },
  { name: 'Aoede', gender: 'female', trait: 'breezy' },
  { name: 'Kore', gender: 'female', trait: 'firm' },
  { name: 'Autonoe', gender: 'female', trait: 'bright' },
  { name: 'Zephyr', gender: 'female', trait: 'bright' },
  { name: 'Leda', gender: 'female', trait: 'youthful' },
  { name: 'Laomedeia', gender: 'female', trait: 'upbeat' },
  { name: 'Gacrux', gender: 'female', trait: 'mature' },
  { name: 'Pulcherrima', gender: 'female', trait: 'forward' },
  { name: 'Charon', gender: 'male', trait: 'informative' },
  { name: 'Iapetus', gender: 'male', trait: 'clear' },
  { name: 'Achird', gender: 'male', trait: 'friendly' },
  { name: 'Algieba', gender: 'male', trait: 'smooth' },
  { name: 'Schedar', gender: 'male', trait: 'even' },
  { name: 'Umbriel', gender: 'male', trait: 'easy-going' },
  { name: 'Rasalgethi', gender: 'male', trait: 'informative' },
  { name: 'Sadaltager', gender: 'male', trait: 'knowledgeable' },
  { name: 'Orus', gender: 'male', trait: 'firm' },
  { name: 'Alnilam', gender: 'male', trait: 'firm' },
  { name: 'Zubenelgenubi', gender: 'male', trait: 'casual' },
  { name: 'Puck', gender: 'male', trait: 'upbeat' },
  { name: 'Sadachbia', gender: 'male', trait: 'lively' },
  { name: 'Enceladus', gender: 'male', trait: 'breathy' },
  { name: 'Algenib', gender: 'male', trait: 'gravelly' },
  { name: 'Fenrir', gender: 'male', trait: 'excitable' },
];

/** "Sulafat (warm)". */
export function geminiLabel(name: string): string {
  const v = GEMINI_VOICES.find((x) => x.name === name);
  return v ? `${v.name} (${v.trait})` : name;
}

/** The voice to use: the one chosen by name, else the first (warmest, clearest) of the gender asked for. */
export function pickGeminiVoice(gender: 'male' | 'female', name = ''): CloudVoice {
  const v = GEMINI_VOICES.find((x) => x.name === name) ?? GEMINI_VOICES.find((x) => x.gender === gender)!;
  return { name: v.name, languageCodes: [], ssmlGender: v.gender === 'male' ? 'MALE' : 'FEMALE' };
}

function problemOf(status: number, body: string): CloudProblem {
  if (/SERVICE_DISABLED|has not been used|is disabled/i.test(body)) return 'api';
  if (/billing|FAILED_PRECONDITION/i.test(body)) return 'billing';
  if (/API_KEY_INVALID|API key not valid|API_KEY_/i.test(body) || status === 401 || status === 403) return 'key';
  // Too many requests, a busy model, a 5xx: it may pass, so the next prompt tries again.
  return 'network';
}

/** Raw 16-bit mono PCM as a WAV file. */
export function pcmToWav(pcm: ArrayBuffer, rate = 24_000): ArrayBuffer {
  const n = pcm.byteLength;
  const out = new ArrayBuffer(44 + n);
  const v = new DataView(out);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + n, true);
  str(8, 'WAVEfmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, n, true);
  new Uint8Array(out, 44).set(new Uint8Array(pcm));
  return out;
}

/** Starts as a WAV (RIFF) file. */
export function isWav(buf: ArrayBuffer): boolean {
  const b = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
  return b.length === 4 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46;
}

interface InlineData {
  mimeType?: string;
  mime_type?: string;
  data?: string;
}

/** The audio in a generateContent answer, as WAV. */
export function audioOf(answer: unknown): ArrayBuffer | null {
  const parts = (answer as { candidates?: { content?: { parts?: { inlineData?: InlineData; inline_data?: InlineData }[] } }[] })?.candidates?.[0]?.content?.parts ?? [];
  const inline = parts.map((p) => p.inlineData ?? p.inline_data).find((d) => d?.data);
  if (!inline?.data) return null;
  const buf = base64ToBytes(inline.data);
  if (isWav(buf)) return buf;
  const mime = inline.mimeType ?? inline.mime_type ?? '';
  const rate = Number(/rate=(\d+)/.exec(mime)?.[1]) || 24_000;
  return pcmToWav(buf, rate);
}

/** The 3.8 form of the request (with the style note), or the older one. */
type Shape = 'v38' | 'prebuilt';

function requestBody(text: string, voice: string, shape: Shape): unknown {
  if (shape === 'v38')
    return {
      contents: [{ role: 'user', parts: [{ text, speech_metadata: { style: GEMINI_STYLE } }] }],
      generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { voice } } },
    };
  return {
    contents: [{ role: 'user', parts: [{ text }] }],
    generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } },
  };
}

const SHAPE_KEY = 'jn-gemini-shape';

export class GeminiTts implements SpeechCloud {
  private recent = new Map<string, ArrayBuffer>();
  private pending = new Map<string, Promise<ArrayBuffer>>();
  private model = 0;
  private shape: Shape;

  constructor(
    private key: () => string,
    private fetchFn: typeof fetch = (...a) => fetch(...a),
  ) {
    let kept: string | null = null;
    try {
      kept = localStorage.getItem(SHAPE_KEY);
    } catch {
      /* storage unavailable */
    }
    this.shape = kept === 'prebuilt' ? 'prebuilt' : 'v38';
  }

  get hasKey(): boolean {
    return !!this.key();
  }

  /** The voices (the same for every language: Gemini speaks the language of the text). */
  voices(lang: string): Promise<CloudVoice[]> {
    return Promise.resolve(GEMINI_VOICES.map((v) => ({ name: v.name, languageCodes: [lang], ssmlGender: v.gender === 'male' ? 'MALE' : 'FEMALE' })));
  }

  pick(_voices: CloudVoice[], _lang: string, gender: 'male' | 'female', name = ''): CloudVoice | null {
    return pickGeminiVoice(gender, name);
  }

  private cacheKey(voice: string, text: string): string {
    return `https://voice.cache/gemini-${voice}/${hash(`${GEMINI_STYLE}|${text}`)}.wav`;
  }

  /** Audio already on the phone for this text and voice (memory, then the phone's cache). */
  async cached(text: string, voice: string): Promise<ArrayBuffer | null> {
    const k = this.cacheKey(voice, text);
    const mem = this.recent.get(k);
    if (mem) return mem;
    try {
      if (typeof caches === 'undefined') return null;
      const hit = await (await caches.open(CACHE)).match(k);
      if (!hit) return null;
      const buf = await hit.arrayBuffer();
      this.remember(k, buf);
      return buf;
    } catch {
      return null;
    }
  }

  private remember(k: string, buf: ArrayBuffer) {
    this.recent.delete(k);
    this.recent.set(k, buf);
    while (this.recent.size > 80) this.recent.delete(this.recent.keys().next().value as string);
  }

  /** The text spoken in this voice, as WAV (from the phone if it was fetched before). */
  synth(text: string, voice: CloudVoice, _lang?: string): Promise<ArrayBuffer> {
    const k = this.cacheKey(voice.name, text);
    const already = this.pending.get(k);
    if (already) return already;
    const p = (async () => {
      const hit = await this.cached(text, voice.name);
      if (hit) return hit;
      const buf = await this.fetchAudio(text, voice.name);
      this.remember(k, buf);
      try {
        if (typeof caches !== 'undefined') await (await caches.open(CACHE)).put(k, new Response(buf.slice(0), { headers: { 'Content-Type': 'audio/wav' } }));
      } catch {
        /* kept in memory only */
      }
      return buf;
    })();
    this.pending.set(k, p);
    void p.then(
      () => this.pending.delete(k),
      () => this.pending.delete(k),
    );
    return p;
  }

  private async fetchAudio(text: string, voice: string): Promise<ArrayBuffer> {
    const key = this.key();
    if (!key) throw new CloudError('key', 'No Gemini key');
    // The older form being tried after the 3.8 one was turned down: kept only if it works.
    let trying = false;
    // At most: each model once, and the older form of the request once.
    for (let tries = 0; tries < GEMINI_MODELS.length + 2; tries++) {
      const model = GEMINI_MODELS[this.model];
      let res: Response;
      try {
        res = await this.fetchFn(`${API}/models/${model}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify(requestBody(text, voice, this.shape)),
        });
      } catch (e) {
        if (trying) this.shape = 'v38';
        throw new CloudError('network', String(e));
      }
      const body = await res.text();
      if (res.ok) {
        let answer: unknown;
        try {
          answer = JSON.parse(body);
        } catch {
          throw new CloudError('network', 'Gemini voice: not JSON');
        }
        const audio = audioOf(answer);
        if (!audio) throw new CloudError('network', 'Gemini voice: no audio');
        if (trying)
          try {
            localStorage.setItem(SHAPE_KEY, 'prebuilt');
          } catch {
            /* for this session only */
          }
        return audio;
      }
      // A model this key or API does not have: the next one.
      if (res.status === 404 && this.model < GEMINI_MODELS.length - 1) {
        this.model++;
        continue;
      }
      // The 3.8 form turned down for one of its own fields: the older form.
      if (res.status === 400 && this.shape === 'v38' && !/API_KEY|API key/i.test(body) && /speech_metadata|speechMetadata|voice_config|voiceConfig|Unknown name|Cannot find field/i.test(body)) {
        this.shape = 'prebuilt';
        trying = true;
        continue;
      }
      if (trying) this.shape = 'v38';
      throw new CloudError(problemOf(res.status, body), `Gemini voice ${res.status}`);
    }
    throw new CloudError('network', 'Gemini voice: no model answered');
  }
}
