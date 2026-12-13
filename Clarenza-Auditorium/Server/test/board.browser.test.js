'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { start, lesson } = require('./helpers');
const { browser } = require('./browser-driver');
const { pdf, PAGE1, PAGE2, b64 } = require('./fixtures');
const { createRenderer } = require('../pages');
const password = 'isolated-test-password';

const real = createRenderer();
test('real browser: smart board and the student monitor', { skip: !process.env.CLARENZA_BROWSER ? true : !real.available.pdf && 'Poppler is not installed', timeout: 120000 }, async t => {
  const s = await start({ renderer: real }); t.after(s.stop);
  const a = await s.owner('Board Test School'), teacher = await s.member(a, 'teacher'), student = await s.member(a, 'student');
  const name = async who => (await s.api.get('/v1/me', who.token)).body.username;
  const published = (await s.api.post('/v1/orgs/' + a.org + '/lessons', { scope: 'published', reviewed: true, document: lesson('Circuits') }, teacher.token)).body.document;
  const file = (await s.api.post('/v1/orgs/' + a.org + '/files', { name: 'handout.pdf', data: b64(pdf([PAGE1, PAGE2])) }, teacher.token)).body;
  for (let i = 0; i < 300 && (await s.api.get('/v1/files/' + file.id, teacher.token)).body.pageState === 'pending'; i++) await new Promise(r => setTimeout(r, 100));
  await s.api.post('/v1/orgs/' + a.org + '/sessions', { lessonId: published.id }, teacher.token);

  const b = await browser(process.env.CLARENZA_BROWSER); t.after(b.close);
  const text = (page, id) => page.eval(`document.getElementById(${JSON.stringify(id)}).innerText.replace(/\\s+/g, ' ')`);
  const pressed = (page, id) => page.eval(`document.getElementById(${JSON.stringify(id)}).getAttribute('aria-pressed')`);
  async function join(who) {
    const p = await b.page(s.base + '/student');
    await p.send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 1500, deviceScaleFactor: 1, mobile: false });
    await p.eval("window.__csp = []; document.addEventListener('securitypolicyviolation', e => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI)); 1");
    await p.fill('#username', await name(who)); await p.fill('#password', password); await p.click('#login');
    await p.wait("!document.getElementById('browse').hidden && document.querySelectorAll('#live button').length > 0");
    await p.button('#live', 'Join live'); await p.wait("!document.getElementById('room').hidden");
    return p;
  }
  const host = await join(teacher), learner = await join(student);
  const loaded = id => `(() => { const i = document.querySelector('#${id} img'); return !!i && i.complete && i.naturalWidth > 500; })()`;

  // Before anything is shown: the host sees the board controls, the student sees no board at all.
  await host.wait("!document.getElementById('boardHost').hidden");
  assert.equal(await learner.eval("document.getElementById('smart').hidden"), true);
  assert.match(await text(host, 'boardFile'), /handout\.pdf \(2 pages\)/);

  // The host puts the file up: both see page 1 as an image, and the student's monitor shows it too.
  await host.click('#boardShow');
  for (const p of [host, learner]) { await p.wait(loaded('smartScreen')); await p.wait(loaded('monScreen')); }
  assert.match(await text(learner, 'smartName'), /handout\.pdf — page 1 of 2/);
  assert.equal(await learner.eval("document.querySelector('#smartScreen img').alt"), 'handout.pdf, page 1 of 2');
  assert.equal(await learner.eval("document.getElementById('boardHost').hidden"), true, 'students get no board controls');
  assert.equal(await text(learner, 'monWhere'), 'Page 1 of 2');

  // Following: the host turns the page and the student's monitor turns with it.
  await host.click('#boardNext'); await learner.wait("document.getElementById('monWhere').textContent === 'Page 2 of 2'");
  for (const p of [host, learner]) { await p.wait(loaded('smartScreen')); await p.wait(loaded('monScreen')); } // let the layout settle before clicking
  // The student goes back a page on their own: following stops, and the board stays where the host left it.
  await learner.click('#monPrev'); await learner.wait("document.getElementById('monFollow').getAttribute('aria-pressed') === 'false'");
  assert.equal(await text(learner, 'monWhere'), 'Page 1 of 2 (the board is on page 2)');
  assert.match(await text(learner, 'smartName'), /page 2 of 2/);
  await host.wait("document.getElementById('smartName').textContent.includes('page 2 of 2')"); // the class board did not move
  // The host turns back and forward; the student's monitor is not pulled along.
  await host.click('#boardPrev'); await learner.wait("document.getElementById('smartName').textContent.includes('page 1 of 2')");
  await host.click('#boardNext'); await learner.wait("document.getElementById('smartName').textContent.includes('page 2 of 2')");
  assert.equal(await text(learner, 'monWhere'), 'Page 1 of 2 (the board is on page 2)');

  // Text view: the page's words, enlargeable, in high contrast.
  await learner.click('#monText'); await learner.wait("document.querySelector('#monScreen .pagetext')");
  assert.match(await text(learner, 'monScreen'), /Series \(and parallel\) circuits In a series circuit the same current flows/);
  const size = () => learner.eval("parseFloat(document.querySelector('#monScreen .pagetext').style.fontSize)");
  const before = await size(); await learner.click('#monBigger'); await learner.click('#monBigger'); await learner.wait("parseFloat(document.querySelector('#monScreen .pagetext').style.fontSize) === " + (before + 8));
  await learner.click('#monContrast'); await learner.wait("document.getElementById('monScreen').classList.contains('contrast')");
  assert.equal(await learner.eval("getComputedStyle(document.querySelector('#monScreen .pagetext')).backgroundColor"), 'rgb(0, 0, 0)');
  // Page view again, zoomed: the image gets wider than the screen and scrolls.
  await learner.click('#monContrast'); await learner.click('#monPage'); await learner.wait(loaded('monScreen'));
  await learner.click('#monBigger'); await learner.click('#monBigger'); await learner.wait("(document.querySelector('#monScreen img') || { style: {} }).style.width === '150%'");
  if (process.env.CLARENZA_TEST_ARTIFACTS) { const r = await learner.send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(process.env.CLARENZA_TEST_ARTIFACTS, 'board-student.png'), Buffer.from(r.data, 'base64')); }
  // Follow again: back in step with the board.
  await learner.click('#monFollow'); await learner.wait("document.getElementById('monWhere').textContent === 'Page 2 of 2'");

  // Clearing the board empties both; ending the class leaves a recording that replays the board.
  await host.click('#boardClear'); await learner.wait("document.getElementById('smartName').textContent === 'Nothing is on the board.'");
  assert.equal(await learner.eval("document.querySelectorAll('#monScreen img, #smartScreen img').length"), 0);
  await host.click('#boardShow'); await learner.wait(loaded('smartScreen'));
  await host.click('[data-act=end]'); await learner.wait("document.getElementById('log').innerText.includes('Class ended')");
  await learner.click('#leave'); await learner.wait("!document.getElementById('browse').hidden && document.querySelectorAll('#ended button').length > 0");
  await learner.button('#ended', 'Watch'); await learner.wait("!document.getElementById('room').hidden");
  await learner.eval("seek(room.end); 1"); await learner.wait(loaded('smartScreen'));
  assert.match(await text(learner, 'smartName'), /handout\.pdf — page 1 of 2/);
  for (const p of [host, learner]) { assert.deepEqual(p.errors, []); assert.equal(await p.eval('JSON.stringify(window.__csp)'), '[]'); }
});
