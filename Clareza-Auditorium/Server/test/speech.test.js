'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const http = require('node:http');
const { start } = require('./helpers');

// A stand-in for the speech service: answers like Tools/tts/kokoro_server.py, with a short tone, and counts requests.
function fakeVoice() {
  const seen = [];
  const srv = http.createServer((req, res) => {
    let body = ''; req.on('data', d => body += d); req.on('end', () => {
      if (req.headers.authorization !== 'Bearer test-voice-key') { res.writeHead(401); return res.end('{}'); }
      const b = JSON.parse(body); seen.push(b);
      const rate = 24000, n = rate / 4, pcm = Buffer.alloc(n * 2); for (let i = 0; i < n; i++) pcm.writeInt16LE(Math.round(Math.sin(i / 8) * 8000), i * 2);
      const h = Buffer.alloc(44); h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8); h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
      res.writeHead(200, { 'Content-Type': 'audio/wav' }); res.end(Buffer.concat([h, pcm]));
    });
  });
  return new Promise(r => srv.listen(0, '127.0.0.1', () => r({ seen, url: 'http://127.0.0.1:' + srv.address().port + '/v1', close: () => srv.close() })));
}

test('the site speaks with the natural voice for signed-in people, and says so when it has none', async t => {
  const voice = await fakeVoice(); t.after(voice.close);
  const s = await start({ tts: { url: voice.url, key: 'test-voice-key', model: 'kokoro', voice: 'am_michael' } }); t.after(s.stop);
  const o = await s.owner(), kid = await s.member(o, 'student');
  assert.deepEqual((await s.api.get('/v1/speech', kid.token)).body, { available: true, voice: 'am_michael' });
  const say = (body, token = kid.token) => fetch(s.base + '/v1/speech', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) });
  assert.equal((await say({ text: 'Hello.' }, null)).status, 401);
  assert.equal((await say({ text: '' })).status, 400);
  assert.equal((await say({ text: 'x'.repeat(5001) })).status, 400);
  const r = await say({ text: 'Good morning. Today we look at circuits.' });
  assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'audio/wav');
  const wav = Buffer.from(await r.arrayBuffer()); assert.equal(wav.toString('latin1', 0, 4), 'RIFF'); assert.ok(wav.length > 1000);
  assert.deepEqual([voice.seen[0].voice, voice.seen[0].model, voice.seen[0].input], ['am_michael', 'kokoro', 'Good morning. Today we look at circuits.']);
  // The same words again come from the cache, without asking the voice service.
  await say({ text: 'Good morning. Today we look at circuits.' }); assert.equal(voice.seen.length, 1);
  await say({ text: 'A different voice.', voice: 'bf_emma' }); assert.equal(voice.seen.at(-1).voice, 'bf_emma');
  await say({ text: 'Not a voice name.', voice: '../../etc' }); assert.equal(voice.seen.at(-1).voice, 'am_michael');

  const quiet = await start({ tts: null }); t.after(quiet.stop);
  const q = await quiet.owner();
  assert.deepEqual((await quiet.api.get('/v1/speech', q.token)).body, { available: false, voice: null });
  assert.equal((await fetch(quiet.base + '/v1/speech', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + q.token }, body: '{"text":"Hi"}' })).status, 503);
});

// With the real voice running (python Tools/tts/kokoro_server.py), CLAREZA_TTS_LIVE=http://127.0.0.1:47832/v1 checks it end to end.
test('the real voice service, when one is running', { skip: !process.env.CLAREZA_TTS_LIVE }, async t => {
  const s = await start({ tts: { url: process.env.CLAREZA_TTS_LIVE, key: process.env.CLAREZA_TTS_KEY || 'none', model: 'kokoro', voice: 'am_michael' } }); t.after(s.stop);
  const o = await s.owner();
  const r = await fetch(s.base + '/v1/speech', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + o.token }, body: JSON.stringify({ text: 'Welcome to the lesson on electric circuits.' }) });
  assert.equal(r.status, 200);
  const wav = Buffer.from(await r.arrayBuffer()), rate = wav.readUInt32LE(24), seconds = (wav.length - 44) / 2 / rate;
  t.diagnostic('real voice: ' + seconds.toFixed(2) + ' s of speech at ' + rate + ' Hz');
  assert.ok(seconds > 1.5 && seconds < 8);
});
