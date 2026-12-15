'use strict';
// Natural voice for the hosted site: the same speech service the desktop app uses (Tools/tts/kokoro_server.py),
// run beside this server. Signed-in people send text and get a WAV back; nothing is spoken without a sign-in.
// Configure with the same variables as the desktop narration service:
//   CLAREZA_TTS_URL (for example http://127.0.0.1:47832/v1), CLAREZA_TTS_KEY, CLAREZA_TTS_MODEL (kokoro), CLAREZA_TTS_VOICE
// Without them the site says no voice is available, and pages fall back to the browser's own voice.
const path = require('node:path');
const os = require('node:os');
const { createVoice, neuralConfig } = require('../Service/voice');

module.exports = function speech({ route, fail, limit, config, cacheDir = path.join(os.tmpdir(), 'clareza-site-voice') }) {
  let base = null; try { base = config === undefined ? neuralConfig() : config; } catch (e) { console.error('Speech is off: ' + e.message); base = null; }
  const voices = new Map();
  const voiceFor = name => {
    const v = name && /^[a-z]{2}_[a-z]{2,20}$/.test(name) ? name : base.voice;
    if (!voices.has(v)) voices.set(v, createVoice({ windows: null, config: { ...base, voice: v }, cacheDir }));
    return voices.get(v);
  };
  route('GET', '/v1/speech', () => ({ available: !!base, voice: base ? base.voice : null }));
  route('POST', '/v1/speech', async c => {
    if (!base) fail(503, 'No voice is set up on this server.');
    limit('speech:' + c.user.id, 120, 3600000);
    const text = typeof c.body.text === 'string' ? c.body.text.trim() : '';
    if (!text || text.length > 5000) fail(400, 'Text must be 1 to 5000 characters.');
    let spoken;
    try { spoken = await voiceFor(c.body.voice)(text, 0); } catch (e) { console.error('Speech failed: ' + e.message); fail(502, 'The voice is not answering right now.'); }
    c.res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': spoken.wav.length, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
    c.res.end(spoken.wav);
  }, { raw: true });
};
