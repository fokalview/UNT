'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { start, lesson } = require('./helpers');
const { browser } = require('./browser-driver');
const password = 'isolated-test-password';

test('real browser: lobby board sign-up, scheduling and opening a class', { skip: !process.env.CLARENZA_BROWSER, timeout: 120000 }, async t => {
  const s = await start(); t.after(s.stop);
  const a = await s.owner('Lobby Test School'), teacher = await s.member(a, 'teacher'), student = await s.member(a, 'student');
  const name = async who => (await s.api.get('/v1/me', who.token)).body.username;
  const published = (await s.api.post('/v1/orgs/' + a.org + '/lessons', { scope: 'published', reviewed: true, document: lesson('Circuits') }, teacher.token)).body.document;
  await s.api.post('/v1/orgs/' + a.org + '/schedule', { lessonId: published.id, room: 'Workshop', startsAt: Date.now() + 3 * 3600000, capacity: 2 }, teacher.token);

  const b = await browser(process.env.CLARENZA_BROWSER); t.after(b.close);
  const rowText = "[...document.querySelectorAll('#rows tr')].map(r => r.innerText.replace(/\\s+/g, ' ')).join(' | ')";
  async function signIn(page, who) { await page.fill('#username', await name(who)); await page.fill('#password', password); await page.click('#login'); await page.wait("!document.getElementById('hall').hidden"); await page.wait("document.querySelectorAll('#rows tr').length > 0"); }

  // Student: sees the board, no scheduling form, signs up and withdraws.
  const sp = await b.page(s.base + '/lobby');
  await signIn(sp, student);
  assert.equal(await sp.eval("document.getElementById('plan').hidden"), true, 'students get no scheduling form');
  assert.match(await sp.eval(rowText), /WORKSHOP Circuits .* SIGN-UPS 2 \/ 2 Sign up/i);
  await sp.button('#rows', 'Sign up'); await sp.wait("document.querySelector('#rows').innerText.includes('Withdraw')");
  assert.match(await sp.eval(rowText), /1 \/ 2 Withdraw/);
  assert.match(await sp.eval("document.getElementById('status').textContent"), /signed up for Circuits/);

  // Teacher: schedules a second class through the form and opens it.
  const tp = await b.page(s.base + '/lobby');
  await signIn(tp, teacher);
  assert.equal(await tp.eval("document.getElementById('plan').hidden"), false);
  await tp.fill('#room', 'Lab 02');
  const soon = new Date(Date.now() + 10 * 60000), pad = n => String(n).padStart(2, '0');
  await tp.eval(`(() => { const e = document.getElementById('when'); e.value = '${soon.getFullYear()}-${pad(soon.getMonth() + 1)}-${pad(soon.getDate())}T${pad(soon.getHours())}:${pad(soon.getMinutes())}'; })()`);
  await tp.click('#add'); await tp.wait("document.querySelector('#rows').innerText.toUpperCase().includes('LAB 02')");
  assert.match(await tp.eval(rowText), /LAB 02 Circuits .* SOON 30 \/ 30 Open class ?Cancel/i);
  await tp.button('#rows', 'Open class'); // Lab 02 starts first, so its row is first await tp.wait("document.querySelector('#rows').innerText.includes('Enter class')");
  assert.match(await tp.eval(rowText), /LAB 02 Circuits .* OPEN/i);
  assert.equal((await s.api.get('/v1/orgs/' + a.org + '/sessions?state=live', student.token)).body.items.length, 1, 'a real live class exists');

  // Guide desk: tabs switch the fixed text and it is labelled as automated.
  await tp.button('#tabs', 'Sign-ups');
  assert.match(await tp.eval("document.getElementById('panel').textContent"), /Only the class host can see who signed up/);
  assert.match(await tp.eval("document.getElementById('deskTitle').textContent"), /NOT A PERSON/);

  for (const p of [sp, tp]) assert.deepEqual(p.errors, [], 'no page errors');
  if (process.env.CLARENZA_TEST_ARTIFACTS) {
    const shot = await tp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    fs.writeFileSync(path.join(process.env.CLARENZA_TEST_ARTIFACTS, 'lobby.png'), Buffer.from(shot.data, 'base64'));
  }
});
