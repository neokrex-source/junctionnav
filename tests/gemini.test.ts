import { describe, expect, it } from 'vitest';
import { CloudError } from '../src/voice/cloud';
import { GEMINI_MODELS, GEMINI_STYLE, GEMINI_VOICES, GeminiTts, audioOf, geminiLabel, isWav, pcmToWav, pickGeminiVoice } from '../src/voice/gemini';
import { Voice } from '../src/nav/sources';

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');
const WAV = new Uint8Array(pcmToWav(new Uint8Array(480).buffer, 24_000));

interface Call {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

/** A stand-in Gemini API: answers each call with the next reply, recording what was asked. */
function fakeApi(replies: { status: number; body: unknown }[]) {
  const calls: Call[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    calls.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
    const r = replies.shift() ?? replies[replies.length - 1] ?? { status: 500, body: {} };
    return new Response(typeof r.body === 'string' ? r.body : JSON.stringify(r.body), { status: r.status });
  }) as unknown as typeof fetch;
  return { calls, fetchFn };
}
const audio = (data: string, mimeType = 'audio/wav') => ({ status: 200, body: { candidates: [{ content: { parts: [{ inlineData: { mimeType, data } }] } }] } });

describe('the Gemini voices', () => {
  it('has the 30 voices, 14 women’s and 16 men’s, a warm one and a clear one first', () => {
    expect(GEMINI_VOICES.length).toBe(30);
    expect(GEMINI_VOICES.filter((v) => v.gender === 'female').length).toBe(14);
    expect(new Set(GEMINI_VOICES.map((v) => v.name)).size).toBe(30);
    expect(pickGeminiVoice('female').name).toBe('Sulafat');
    expect(pickGeminiVoice('male').name).toBe('Charon');
    expect(pickGeminiVoice('female', 'Erinome')).toEqual({ name: 'Erinome', languageCodes: [], ssmlGender: 'FEMALE' });
    expect(pickGeminiVoice('female', 'Nobody').name).toBe('Sulafat');
    expect(geminiLabel('Sulafat')).toBe('Sulafat (warm)');
  });

  it('asks Gemini 3.8 Flash-Lite TTS for the text with its style note and the voice, with the key in a header', async () => {
    const api = fakeApi([audio(b64(WAV))]);
    const g = new GeminiTts(() => 'k-123', api.fetchFn);
    const buf = await g.synth('In 500 metres, turn right.', pickGeminiVoice('female'));
    expect(isWav(buf)).toBe(true);
    expect(buf.byteLength).toBe(WAV.byteLength);
    const c = api.calls[0];
    expect(c.url).toBe(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODELS[0]}:generateContent`);
    expect(c.url).not.toContain('k-123');
    expect(c.headers['x-goog-api-key']).toBe('k-123');
    expect(c.body).toEqual({
      contents: [{ role: 'user', parts: [{ text: 'In 500 metres, turn right.', speech_metadata: { style: GEMINI_STYLE } }] }],
      generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { voice: 'Sulafat' } } },
    });
  });

  it('keeps what it fetched: the same text again plays without asking', async () => {
    const api = fakeApi([audio(b64(WAV))]);
    const g = new GeminiTts(() => 'k', api.fetchFn);
    const v = pickGeminiVoice('female');
    const [a, b] = await Promise.all([g.synth('Turn left.', v), g.synth('Turn left.', v)]);
    await g.synth('Turn left.', v);
    expect(api.calls.length).toBe(1);
    expect(a).toBe(b);
  });

  it('raw PCM (older models) gets a WAV header at its rate', () => {
    const pcm = new Uint8Array(320);
    const out = audioOf({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/L16;codec=pcm;rate=16000', data: b64(pcm) } }] } }] })!;
    expect(isWav(out)).toBe(true);
    const v = new DataView(out);
    expect(v.getUint32(24, true)).toBe(16_000);
    expect(v.getUint32(40, true)).toBe(320);
    expect(audioOf({ candidates: [] })).toBeNull();
  });

  it('a model the API does not have: the next one', async () => {
    const api = fakeApi([{ status: 404, body: { error: { code: 404, status: 'NOT_FOUND', message: 'models/gemini-3.8-flash-lite-tts is not found' } } }, audio(b64(WAV))]);
    const g = new GeminiTts(() => 'k', api.fetchFn);
    await g.synth('Keep left.', pickGeminiVoice('female'));
    expect(api.calls.map((c) => c.url.match(/models\/([^:]+)/)?.[1])).toEqual([GEMINI_MODELS[0], GEMINI_MODELS[1]]);
  });

  it('the 3.8 form turned down: the older form (a prebuilt voice, no style note), and it stays', async () => {
    const bad = { status: 400, body: { error: { code: 400, status: 'INVALID_ARGUMENT', message: 'Invalid JSON payload received. Unknown name "speech_metadata" at \'contents[0].parts[0]\': Cannot find field.' } } };
    const api = fakeApi([bad, audio(b64(WAV)), audio(b64(WAV))]);
    const g = new GeminiTts(() => 'k', api.fetchFn);
    await g.synth('Turn right.', pickGeminiVoice('male'));
    await g.synth('Turn left.', pickGeminiVoice('male'));
    expect(api.calls.length).toBe(3);
    const older = { contents: [{ role: 'user', parts: [{ text: 'Turn right.' }] }], generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Charon' } } } } };
    expect(api.calls[1].body).toEqual(older);
    expect((api.calls[2].body as { contents: { parts: { text: string }[] }[] }).contents[0].parts[0]).toEqual({ text: 'Turn left.' });
  });

  it('another kind of bad request does not change the form; nor does an older form that fails too', async () => {
    const other = { status: 400, body: { error: { code: 400, status: 'INVALID_ARGUMENT', message: 'Request contains an invalid argument.' } } };
    const api = fakeApi([other, audio(b64(WAV))]);
    const g = new GeminiTts(() => 'k', api.fetchFn);
    await expect(g.synth('A.', pickGeminiVoice('female'))).rejects.toBeInstanceOf(CloudError);
    await g.synth('B.', pickGeminiVoice('female'));
    expect(api.calls.map((c) => 'speech_metadata' in ((c.body as { contents: { parts: object[] }[] }).contents[0].parts[0] as object))).toEqual([true, true]);
    const field = { status: 400, body: { error: { code: 400, message: 'Invalid JSON payload received. Unknown name "voice" at \'generation_config.speech_config.voice_config\'' } } };
    const api2 = fakeApi([field, { status: 500, body: { error: { code: 500, message: 'Internal' } } }, audio(b64(WAV))]);
    const g2 = new GeminiTts(() => 'k', api2.fetchFn);
    await expect(g2.synth('C.', pickGeminiVoice('female'))).rejects.toBeInstanceOf(CloudError);
    await g2.synth('D.', pickGeminiVoice('female'));
    expect('speech_metadata' in ((api2.calls[2].body as { contents: { parts: object[] }[] }).contents[0].parts[0] as object)).toBe(true);
  });

  it('tells a bad key, an API not turned on and a passing problem apart', async () => {
    const problem = async (status: number, body: unknown) => {
      const g = new GeminiTts(() => 'k', fakeApi([{ status, body }]).fetchFn);
      return g.synth(`x${status}${JSON.stringify(body).length}`, pickGeminiVoice('female')).then(
        () => null,
        (e: CloudError) => e.problem,
      );
    };
    expect(await problem(400, { error: { code: 400, status: 'INVALID_ARGUMENT', message: 'API key not valid. Please pass a valid API key.', details: [{ reason: 'API_KEY_INVALID' }] } })).toBe('key');
    expect(await problem(403, { error: { code: 403, status: 'PERMISSION_DENIED', message: 'Generative Language API has not been used in project 1 before or it is disabled.', details: [{ reason: 'SERVICE_DISABLED' }] } })).toBe('api');
    expect(await problem(429, { error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Resource has been exhausted' } })).toBe('network');
    expect(await problem(503, { error: { code: 503, status: 'UNAVAILABLE', message: 'The model is overloaded.' } })).toBe('network');
    // No key: nothing is asked.
    const api = fakeApi([audio(b64(WAV))]);
    const none = new GeminiTts(() => '', api.fetchFn);
    expect(none.hasKey).toBe(false);
    await expect(none.synth('Hi.', pickGeminiVoice('female'))).rejects.toMatchObject({ problem: 'key' });
    expect(api.calls.length).toBe(0);
  });

  it('is what speaks when Settings chose it and there is a key; the phone’s voice otherwise', () => {
    const v = new Voice();
    v.gemini = new GeminiTts(() => 'k', fakeApi([]).fetchFn);
    v.engine = 'gemini';
    expect(v.usingCloud).toBe(true);
    v.gemini = new GeminiTts(() => '', fakeApi([]).fetchFn);
    expect(v.usingCloud).toBe(false);
    v.engine = 'phone';
    v.gemini = new GeminiTts(() => 'k', fakeApi([]).fetchFn);
    expect(v.usingCloud).toBe(false);
  });
});
