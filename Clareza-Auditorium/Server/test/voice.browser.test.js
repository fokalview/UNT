'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { start } = require('./helpers');
const { browser } = require('./browser-driver');
const password = 'isolated-test-password';

// Chrome's built-in test microphone plays a beep, so the test can check that sound really crosses between two pages.
test('real browser: microphones connect people who may hear each other, and a private circle cuts the line', { skip: !process.env.CLAREZA_BROWSER, timeout: 150000 }, async t => {
  const s = await start({ iceServers: [] }); t.after(s.stop);
  const o = await s.owner('Voice Test School'), ana = await s.member(o, 'student'), ben = await s.member(o, 'student'), teacher = await s.member(o, 'teacher');
  const name = async who => (await s.api.get('/v1/me', who.token)).body.username;
  const b = await browser(process.env.CLAREZA_BROWSER, ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required']); t.after(b.close);
  async function signIn(who) { const page = await b.page(s.base + '/lobby'); await page.fill('#username', await name(who)); await page.fill('#password', password); await page.click('#login'); await page.wait("!document.getElementById('hall').hidden"); return page; }
  const ap = await signIn(ana), bp = await signIn(ben);
  for (const p of [ap, bp]) { await p.click('#hallEnter'); await p.wait("!document.getElementById('voiceRow').hidden"); }
  for (const p of [ap, bp]) { await p.click('#micOn'); await p.wait("!document.getElementById('micMute').hidden"); }
  const heard = "(async () => { let e = 0; for (const v of peers.values()) { (await v.pc.getStats()).forEach(r => { if (r.type === 'inbound-rtp' && r.kind === 'audio') e += r.totalAudioEnergy || 0; }); } return e; })()";
  await ap.wait("document.getElementById('voiceState').textContent.includes('connected with 1 person')", 40000);
  await bp.wait("document.getElementById('voiceState').textContent.includes('connected with 1 person')", 40000);
  await ap.wait(heard + ".then(e => e > 0)", 20000); await bp.wait(heard + ".then(e => e > 0)", 20000);
  assert.ok(await ap.eval(heard) > 0, 'Ana hears Ben');

  // Mute stops sending: Ben's outgoing track is removed.
  await bp.click('#micMute');
  await bp.wait("[...peers.values()].every(v => v.sender && v.sender.track === null)");
  await bp.click('#micMute');

  // Ana sits down at a lounge. Ben is outside her circle, so the connection closes on both sides.
  await s.api.post('/v1/orgs/' + o.org + '/hall/sit', { circle: 'lounge-left' }, ana.token);
  await ap.wait("peers.size === 0", 20000); await bp.wait("peers.size === 0", 20000);
  await bp.wait("document.getElementById('voiceState').textContent.includes('No one in earshot')");
  // Ben sits with her and they are connected again.
  await s.api.post('/v1/orgs/' + o.org + '/hall/sit', { circle: 'lounge-left' }, ben.token);
  await ap.wait("document.getElementById('voiceState').textContent.includes('connected with 1 person')", 40000);

  // Leaving the hall turns the microphone off.
  await bp.click('#hallLeave'); await bp.wait("document.getElementById('voiceState').textContent === 'Voice is off.'");
  assert.equal(await bp.eval("mic === null"), true);
  await ap.wait("peers.size === 0", 20000);
});
