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
  // Connections and sound take a few seconds to settle, longer than the driver's own wait.
  const until = async (page, expr, ms = 30000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await page.eval(expr)) return; await new Promise(r => setTimeout(r, 200)); } throw new Error('Timed out waiting for: ' + expr + ' | voice: ' + await page.eval("document.getElementById('voiceState').textContent") + ' | status: ' + await page.eval("document.getElementById('status').textContent")); };
  const ap = await signIn(ana), bp = await signIn(ben);
  for (const p of [ap, bp]) { await p.click('#hallEnter'); await p.wait("!document.getElementById('voiceRow').hidden"); }
  for (const p of [ap, bp]) { await p.click('#micOn'); await p.wait("!document.getElementById('micMute').hidden"); }
  // The loudest sound reaching each ear from everyone connected, over a second and a half: [left, right].
  const level = page => page.eval("(async () => { const m = [0, 0]; for (let i = 0; i < 30; i++) { for (const id of peers.keys()) { const e = ears(id); m[0] = Math.max(m[0], e[0]); m[1] = Math.max(m[1], e[1]); } await new Promise(r => setTimeout(r, 50)); } return m; })()");
  const heard = "(async () => { for (const id of peers.keys()) { const e = ears(id); if (e[0] + e[1] > 0.001) return true; } return false; })()";
  await until(ap, "document.getElementById('voiceState').textContent.includes('connected with 1 person')");
  await until(bp, "document.getElementById('voiceState').textContent.includes('connected with 1 person')");
  await until(ap, heard); await until(bp, heard);

  // Direction and distance. Ana faces the desk; Ben stands three metres to her right, then to her left, then near and far.
  const H = '/v1/orgs/' + o.org + '/hall', put = (who, x, z, yaw = 0) => s.api.post(H + '/move', { x, z, yaw }, who.token);
  const settle = () => new Promise(r => setTimeout(r, 1500));
  await put(ana, 0, -5, 0); await put(ben, 3, -5, 270); await settle();
  let [l, r] = await level(ap); assert.ok(r > l * 1.5, 'Ben on the right is louder in the right ear: ' + [l, r]);
  await put(ben, -3, -5, 90); await settle();
  [l, r] = await level(ap); assert.ok(l > r * 1.5, 'Ben on the left is louder in the left ear: ' + [l, r]);
  await put(ben, 0, -3, 180); await settle();
  const near = Math.max(...await level(ap));
  await put(ben, 0, 7, 180); await settle();
  const far = Math.max(...await level(ap));
  assert.ok(near > far * 2.5, 'a voice 12 m away is much quieter than one 2 m away: ' + [near, far]);
  await put(ben, 0, 7, 0); await settle(); // the same spot, facing away
  const away = Math.max(...await level(ap));
  assert.ok(far > away * 1.2, 'a voice is softer from someone facing away: ' + [far, away]);
  await put(ben, 0, 12.5, 180); // 17.5 m: inside earshot but in the fade
  await settle(); const edge = Math.max(...await level(ap)); assert.ok(edge < far * .5, 'near the edge of earshot a voice fades out: ' + [far, edge]);
  t.diagnostic('levels: right ' + [l, r].map(x => x.toFixed(4)) + ' near ' + near.toFixed(4) + ' far ' + far.toFixed(4) + ' facing away ' + away.toFixed(4) + ' at 17.5 m ' + edge.toFixed(4));
  // A pier between them: the same 5 m apart, once along a line through the pier at (-10, 0) and once clear of it.
  await put(ana, -12.5, 4, 90); await put(ben, -7.5, 4, 270); await settle();
  const open = Math.max(...await level(ap));
  await put(ana, -12.5, 0, 90); await put(ben, -7.5, 0, 270); await settle();
  const walled = Math.max(...await level(ap));
  assert.equal(await ap.eval("[...peers.values()][0].walls"), 1);
  assert.equal(await ap.eval("Math.round([...peers.values()][0].dull.frequency.value)"), 1600);
  assert.ok(open > walled * 1.6, 'a pier in between muffles the voice: ' + [open, walled]);
  assert.match(await ap.eval("document.getElementById('hallPeople').innerText"), /5 m, ahead, behind a pier/);
  t.diagnostic('pier: clear ' + open.toFixed(4) + ' behind ' + walled.toFixed(4));
  await put(ben, 3, 13); // past earshot: the line closes
  await until(ap, "peers.size === 0"); await until(bp, "peers.size === 0");
  await put(ben, 1, -4.5, 180); await until(ap, heard);

  // Mute stops sending: Ben's outgoing track is removed.
  await bp.click('#micMute');
  await bp.wait("[...peers.values()].every(v => v.sender && v.sender.track === null)");
  await bp.click('#micMute');

  // Ana sits down at a lounge and starts a private meeting. Ben is outside it, so the connection closes on both sides.
  await s.api.post('/v1/orgs/' + o.org + '/hall/sit', { circle: 'lounge-left' }, ana.token);
  await ap.click('#meetingToggle');
  await until(ap, "peers.size === 0"); await until(bp, "peers.size === 0");
  await bp.wait("document.getElementById('voiceState').textContent.includes('No one in earshot')");
  // The seats are closed while it runs. Ana ends it, Ben sits with her, and they are connected again.
  assert.equal((await s.api.post('/v1/orgs/' + o.org + '/hall/sit', { circle: 'lounge-left' }, ben.token)).status, 409);
  await ap.click('#meetingToggle');
  await s.api.post('/v1/orgs/' + o.org + '/hall/sit', { circle: 'lounge-left' }, ben.token);
  await until(ap, "document.getElementById('voiceState').textContent.includes('connected with 1 person')");

  // Leaving the hall turns the microphone off.
  await bp.click('#hallLeave'); await bp.wait("document.getElementById('voiceState').textContent === 'Voice is off.'");
  assert.equal(await bp.eval("mic === null"), true);
  await until(ap, "peers.size === 0");
});
