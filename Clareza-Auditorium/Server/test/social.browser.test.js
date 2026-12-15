'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { start, lesson } = require('./helpers');
const { browser } = require('./browser-driver');
const password = 'isolated-test-password';

test('real browser: friends, a party, the hall and a private circle on the lobby page', { skip: !process.env.CLAREZA_BROWSER, timeout: 120000 }, async t => {
  const s = await start(); t.after(s.stop);
  const o = await s.owner('People Test School'), teacher = await s.member(o, 'teacher'), ana = await s.member(o, 'student'), ben = await s.member(o, 'student');
  const name = async who => (await s.api.get('/v1/me', who.token)).body.username;
  const doc = (await s.api.post('/v1/orgs/' + o.org + '/lessons', { scope: 'published', reviewed: true, document: lesson('Circuits') }, teacher.token)).body.document;
  const b = await browser(process.env.CLAREZA_BROWSER); t.after(b.close);
  const text = id => "document.getElementById('" + id + "').innerText.replace(/\\s+/g, ' ')";
  async function signIn(who) { const page = await b.page(s.base + '/lobby'); await page.fill('#username', await name(who)); await page.fill('#password', password); await page.click('#login'); await page.wait("!document.getElementById('hall').hidden"); return page; }
  const ap = await signIn(ana), bp = await signIn(ben);

  // Ana asks, Ben accepts, both see a friend.
  await ap.fill('#friendName', await name(ben)); await ap.click('#friendAdd'); await ap.wait(text('friendList') + ".includes('request sent')");
  await bp.click('#hallEnter'); await bp.wait(text('hallWhere') + ".includes('Hall 1')"); // entering refreshes Ben's lists
  await bp.wait(text('friendList') + ".includes('wants to be friends')");
  await bp.button('#friendList', 'Accept'); await bp.wait(text('friendList') + ".includes('offline')"); // Ana is not in the hall yet

  // Ana joins Ben in the hall from her friends list and sits at a lounge: still part of the hall. She starts a private
  // meeting and is cut off from Ben on the open floor; he joins her table after she ends it, and they start one together.
  await ap.click('#hallEnter'); await ap.wait(text('hallPeople') + ".includes('you can talk')");
  assert.match(await ap.eval(text('hallPeople')), new RegExp((await name(ben)) + ' \\(friend\\) — open floor, you can talk'));
  await ap.button('#seats', 'Sit at lounge left (0/4)'); await ap.wait(text('hallWhere') + ".includes('seated at a lounge')");
  assert.match(await ap.eval(text('hallPeople')), /open floor, you can talk/);
  await ap.click('#meetingToggle'); await ap.wait(text('hallWhere') + ".includes('in a private meeting')");
  assert.match(await ap.eval(text('hallPeople')), /open floor, cannot hear you/);
  assert.equal(await ap.eval("document.getElementById('meetingToggle').textContent"), 'End the private meeting');
  await ap.click('#meetingToggle'); await ap.wait(text('hallWhere') + ".includes('seated at a lounge')");
  await bp.eval("people().then(() => [...document.querySelectorAll('#seats button')].find(b => b.textContent.startsWith('Sit at lounge left')).click())");
  await bp.wait("!document.getElementById('meetingRow').hidden"); await bp.click('#meetingToggle');
  await ap.eval("people(); 0"); await ap.wait(text('hallWhere') + ".includes('in a private meeting')"); // his page has not polled yet, so the count on the button is old await bp.wait(text('hallPeople') + ".includes('seated, you can talk')");

  if (process.env.CLAREZA_TEST_ARTIFACTS) { // a picture of the panel, for the person reviewing the work
    await ap.eval("document.getElementById('peopleTitle').scrollIntoView(); people(); 0"); await ap.wait(text('hallPeople') + ".includes('seated, you can talk')");
    const r = await ap.send('Page.captureScreenshot', { format: 'png' }); require('node:fs').writeFileSync(require('node:path').join(process.env.CLAREZA_TEST_ARTIFACTS, 'people-panel.png'), Buffer.from(r.data, 'base64'));
  }
  // A party: Ben is invited while in class, and gathering does not move him.
  const live = (await s.api.post('/v1/orgs/' + o.org + '/sessions', { lessonId: doc.id }, teacher.token)).body;
  await s.api.post('/v1/orgs/' + o.org + '/hall/leave', {}, ben.token); await s.api.post('/v1/sessions/' + live.id + '/join', {}, ben.token);
  await ap.click('#partyNew'); await ap.wait("!document.getElementById('partyLeave').hidden");
  await ap.wait(text('friendList') + ".includes('in class: Circuits')");
  await ap.button('#friendList', 'Invite to party'); await ap.wait(text('status') + ".includes('is in class')");
  await s.api.post('/v1/parties/' + (await s.api.get('/v1/party', ana.token)).body.party.id + '/accept', {}, ben.token);
  await ap.click('#partyGather'); await ap.wait(text('status') + ".includes('In class and not moved')");
  assert.match(await ap.eval(text('status')), new RegExp('In class and not moved: ' + (await name(ben)) + ' \\(Circuits\\)'));
  assert.equal((await s.api.get('/v1/friends', ana.token)).body.items[0].where.place, 'class');
  // The way to him is into the class.
  await ap.button('#friendList', 'Join their class'); await ap.wait(text('status') + ".includes('You joined Circuits')");
  assert.equal((await s.api.get('/v1/orgs/' + o.org + '/hall', ana.token)).status, 409);
});
