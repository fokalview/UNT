'use strict';
// Narration providers for the local service. Unity always receives {wav: base64}; this module
// decides where the audio comes from.
//
//   windows  Windows System.Speech through speech.ps1 (the original behaviour, no cost).
//   neural   A natural voice from an HTTP speech endpoint that follows the widely used
//            POST {base}/audio/speech {model, voice, input, response_format:"wav", speed} shape.
//
// Configure the neural voice with environment variables, never in project files:
//   CLARENZA_TTS_URL     base URL, for example https://provider.example/v1
//   CLARENZA_TTS_KEY     API key (sent as a Bearer token)
//   CLARENZA_TTS_MODEL   model ID
//   CLARENZA_TTS_VOICE   voice name
// All four must be set, otherwise narration stays on the Windows voice.
//
// Audio is cached on disk by a hash of provider, model, voice, speed and text, so a passage is
// paid for once. If the neural request fails, the Windows voice is used and the response says so.
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const CHUNK = 1800; // characters per request; long narration is split on sentence boundaries

function neuralConfig(env = process.env) {
  const c = { url: env.CLARENZA_TTS_URL, key: env.CLARENZA_TTS_KEY, model: env.CLARENZA_TTS_MODEL, voice: env.CLARENZA_TTS_VOICE };
  if (!c.url || !c.key || !c.model || !c.voice) return null;
  if (!/^https:\/\//i.test(c.url) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(c.url)) throw new Error('CLARENZA_TTS_URL must use https.');
  return { ...c, url: c.url.replace(/\/+$/, '') };
}

// Split text into pieces of at most `max` characters, breaking after sentences where possible,
// then at spaces, and only as a last resort mid-word.
function splitText(text, max = CHUNK) {
  const pieces = [], sentences = text.trim().split(/(?<=[.!?…])\s+/);
  let current = '';
  const push = () => { if (current) { pieces.push(current); current = ''; } };
  for (let sentence of sentences) {
    while (sentence.length > max) {
      push();
      let cut = sentence.lastIndexOf(' ', max); if (cut < max / 2) cut = max;
      pieces.push(sentence.slice(0, cut).trim()); sentence = sentence.slice(cut).trim();
    }
    if (current && current.length + 1 + sentence.length > max) push();
    current = current ? current + ' ' + sentence : sentence;
  }
  push();
  return pieces.filter(Boolean);
}

// Read a PCM WAV. Streamed files often carry a placeholder length (0 or 0xFFFFFFFF) in the RIFF
// and data headers, so the data length is taken from the real buffer size when the header lies.
function parseWav(buffer) {
  if (buffer.length < 44 || buffer.toString('latin1', 0, 4) !== 'RIFF' || buffer.toString('latin1', 8, 12) !== 'WAVE') throw new Error('Speech provider did not return WAV audio.');
  let offset = 12, format = null;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString('latin1', offset, offset + 4), size = buffer.readUInt32LE(offset + 4), body = offset + 8;
    if (id === 'fmt ') {
      if (size < 16 || body + 16 > buffer.length) throw new Error('Speech audio has an invalid format block.');
      format = { tag: buffer.readUInt16LE(body), channels: buffer.readUInt16LE(body + 2), rate: buffer.readUInt32LE(body + 4), bits: buffer.readUInt16LE(body + 14) };
    } else if (id === 'data') {
      if (!format) throw new Error('Speech audio has no format block.');
      if (format.tag !== 1 || format.bits !== 16 || format.channels < 1 || format.channels > 2 || format.rate < 8000 || format.rate > 96000) throw new Error('Speech audio must be 16-bit PCM.');
      const available = buffer.length - body, frame = format.channels * 2;
      let length = size === 0 || size === 0xFFFFFFFF || size > available ? available : size;
      length -= length % frame;
      if (length < frame) throw new Error('Speech audio is empty.');
      return { ...format, pcm: buffer.subarray(body, body + length) };
    }
    if (size === 0xFFFFFFFF) break;
    offset = body + size + (size % 2);
  }
  throw new Error('Speech audio has no data block.');
}

// Build one canonical 44-byte-header WAV from PCM parts that share a format.
function buildWav(parts) {
  const first = parts[0];
  for (const p of parts) if (p.rate !== first.rate || p.channels !== first.channels) throw new Error('Speech audio parts have different formats.');
  // A quarter second of silence between parts keeps sentence joins from sounding clipped.
  const gap = Buffer.alloc(Math.round(first.rate * 0.25) * first.channels * 2);
  const pcm = Buffer.concat(parts.flatMap((p, i) => i ? [gap, p.pcm] : [p.pcm]));
  const header = Buffer.alloc(44), align = first.channels * 2;
  header.write('RIFF', 0, 'latin1'); header.writeUInt32LE(36 + pcm.length, 4); header.write('WAVE', 8, 'latin1');
  header.write('fmt ', 12, 'latin1'); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(first.channels, 22);
  header.writeUInt32LE(first.rate, 24); header.writeUInt32LE(first.rate * align, 28); header.writeUInt16LE(align, 32); header.writeUInt16LE(16, 34);
  header.write('data', 36, 'latin1'); header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

const SPEED = { '-2': 0.8, '-1': 0.9, 0: 1, 1: 1.15, 2: 1.3 };

// createVoice({ windows, config, cacheDir, fetchImpl, log }) -> speak(text, rate)
//   windows(text, rate) -> Promise<Buffer>   the existing local synthesis, or null where unavailable
//   speak resolves to { wav: Buffer, provider: 'neural'|'windows', voice, cached, fallback? }
function createVoice({ windows = null, config = neuralConfig(), cacheDir = path.join(os.tmpdir(), 'clarenza-voice-cache'), fetchImpl = fetch, log = console.error } = {}) {
  async function neural(text, rate) {
    const key = crypto.createHash('sha256').update(JSON.stringify(['neural', config.url, config.model, config.voice, rate, text])).digest('hex');
    const file = path.join(cacheDir, key + '.wav');
    try { return { wav: await fs.readFile(file), cached: true }; } catch {}
    const parts = [];
    for (const input of splitText(text)) {
      const response = await fetchImpl(config.url + '/audio/speech', {
        method: 'POST', headers: { Authorization: 'Bearer ' + config.key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: config.model, voice: config.voice, input, response_format: 'wav', speed: SPEED[rate] }),
        signal: AbortSignal.timeout(60000),
      });
      if (!response.ok) throw new Error('Speech provider returned ' + response.status + '.');
      parts.push(parseWav(Buffer.from(await response.arrayBuffer())));
    }
    const wav = buildWav(parts);
    await fs.mkdir(cacheDir, { recursive: true });
    const temp = file + '.' + process.pid + '.tmp';
    await fs.writeFile(temp, wav); await fs.rename(temp, file); // never leave a half-written cache entry
    return { wav, cached: false };
  }
  return async function speak(text, rate = 0) {
    if (config) {
      try { const r = await neural(text, rate); return { wav: r.wav, provider: 'neural', voice: config.voice, cached: r.cached }; }
      catch (e) {
        // The reason is logged without the key or the narration text.
        log('Neural narration failed (' + (e.name === 'TimeoutError' ? 'timed out' : e.message) + ').' + (windows ? ' Using the Windows voice.' : ''));
        if (!windows) throw new Error('Natural voice is unavailable right now and there is no local voice on this computer.');
        return { wav: await windows(text, rate), provider: 'windows', voice: 'Windows speech', cached: false, fallback: true };
      }
    }
    if (!windows) throw new Error('Narration needs Windows speech or a configured natural voice.');
    return { wav: await windows(text, rate), provider: 'windows', voice: 'Windows speech', cached: false };
  };
}

module.exports = { createVoice, neuralConfig, splitText, parseWav, buildWav };
