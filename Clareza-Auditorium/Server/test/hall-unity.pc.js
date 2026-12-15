'use strict';
// The hall app and the web lobby in one hall, on a Windows PC with the built app:
//   node Server/test/hall-unity.pc.js
// Needs CLAREZA_UNITY (the built Clareza.exe) and CLAREZA_BROWSER (Edge or Chrome). It starts its own server with a
// throwaway database, makes three accounts (an owner, a person in the browser and a person in the app), and checks that
// the two see each other, hear each other both ways, and that a private meeting in the app cuts the line.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawn } = require('node:child_process');
const { start } = require('./helpers');
const { browser } = require('./browser-driver');
const password = 'isolated-test-password';
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const results = {}; let ok = true; const check = (name, pass, detail) => { results[name] = { pass, detail }; if (!pass) ok = false; console.log((pass ? 'E2E_PASS ' : 'E2E_FAIL ') + name + ' ' + JSON.stringify(detail)); };
  const s = await start({ iceServers: [] });
  const o = await s.owner('Hall Test School'), guest = await s.member(o, 'student'), app = await s.member(o, 'student');
  const name = async who => (await s.api.get('/v1/me', who.token)).body.username;
  const guestName = await name(guest), appName = await name(app);
  const b = await browser(process.env.CLAREZA_BROWSER, ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required']);
  const log = path.join(os.tmpdir(), 'clareza-hall-net-' + Date.now() + '.log');
  let unity;
  try {
    // The person in the browser: signed in, in the hall, microphone on (the test microphone beeps), near the entrance.
    const page = await b.page(s.base + '/lobby');
    await page.fill('#username', guestName); await page.fill('#password', password); await page.click('#login');
    await page.wait("!document.getElementById('hall').hidden");
    await page.click('#hallEnter'); await page.wait("!document.getElementById('voiceRow').hidden");
    await page.click('#micOn'); await page.wait("!document.getElementById('micMute').hidden");
    const H = '/v1/orgs/' + o.org + '/hall';
    await s.api.post(H + '/move', { x: 0, z: -9, yaw: 180 }, guest.token);

    // The person in the app.
    unity = spawn(process.env.CLAREZA_UNITY, ['--hall', '--hall-net-test', '-logFile', log, '-screen-fullscreen', '0', '-screen-width', '1280', '-screen-height', '720'],
      { env: { ...process.env, CLAREZA_SERVER: s.base, CLAREZA_HALL_USER: appName, CLAREZA_HALL_PASSWORD: password }, stdio: 'ignore' });
    const text = () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
    const until = async (pattern, ms) => { const end = Date.now() + ms; while (Date.now() < end) { const m = text().match(pattern); if (m) return m; if (unity.exitCode !== null) break; await sleep(300); } return null; };
    const appId = (await s.api.get('/v1/me', app.token)).body.id;
    // The loudest sound reaching the browser's ears from the app user, over about a second and a half.
    const fromApp = () => page.eval(`(async () => { let m = 0; for (let i = 0; i < 30; i++) { if (peers.has(${JSON.stringify(appId)})) { const e = ears(${JSON.stringify(appId)}); m = Math.max(m, e[0], e[1]); } await new Promise(r => setTimeout(r, 50)); } return m; })()`);

    const entered = await until(/HALL_NET_ENTERED.*/, 120000); check('app signs in and enters the hall', !!entered, entered && entered[0]);
    const seen = await until(/HALL_NET_PEOPLE (.*)/, 60000); check('app sees the browser person', !!seen && seen[1].includes(guestName), seen && seen[1]);
    const avatar = await until(/HALL_NET_AVATAR (.*)/, 20000); check('they appear as a person with a name tag', !!avatar && /shown=True/.test(avatar[1]) && avatar[1].includes(guestName), avatar && avatar[1]);
    const shown = (await s.api.get(H, guest.token)).body.people.find(p => p.id === appId);
    check('the browser sees the app person in the hall', !!shown, shown && { x: shown.x, z: shown.z, hear: shown.hear });
    const voice = await until(/HALL_NET_VOICE (.*)/, 60000);
    const appHeard = voice ? parseFloat((voice[1].match(/level=([\d.]+)/) || [])[1] || '0') : 0;
    check('the app hears the browser person', appHeard > .002, voice && voice[1]);
    let browserHeard = 0; for (let i = 0; i < 10 && browserHeard < .002; i++) browserHeard = await fromApp();
    check('the browser hears the app person', browserHeard > .002, { level: browserHeard });

    const meeting = await until(/HALL_NET_IN_MEETING (.*)/, 90000);
    await sleep(1500);
    const cut = (await s.api.get(H, guest.token)).body.people.find(p => p.id === appId);
    const afterLevel = await fromApp();
    check('a private meeting in the app cuts the line both ways', !!meeting && /hear=none/.test(meeting[1]) && cut && cut.hear === 'none' && cut.heardBy === 'none' && afterLevel < .001,
      { app: meeting && meeting[1], server: cut && { hear: cut.hear, heardBy: cut.heardBy, circle: cut.circle }, browserLevel: afterLevel });
    const sat = text().match(/HALL_NET_SAT (.*)/); check('sitting puts the app person in a seat at the lounge', !!sat, sat && sat[1]);
    const done = await until(/HALL_NET_TEST_DONE/, 60000); check('the app finishes and leaves the hall', !!done, null);
    const left = (await s.api.get(H, guest.token)).body.people.find(p => p.id === appId); check('the app person is gone from the hall after leaving', !left, null);
    const errors = (text().match(/^.*(Exception|error CS).*$/gm) || []).filter(l => !/WebRTC.*warning/i.test(l)).slice(0, 5);
    check('no errors in the app log', errors.length === 0, errors);
  } catch (e) { check('test ran', false, String(e && e.stack || e)); }
  finally {
    if (unity && unity.exitCode === null) unity.kill();
    await b.close(); await s.stop();
    console.log('E2E_LOG ' + log);
    console.log(ok ? 'E2E_ALL_PASSED' : 'E2E_SOME_FAILED');
    process.exit(ok ? 0 : 1);
  }
})();
