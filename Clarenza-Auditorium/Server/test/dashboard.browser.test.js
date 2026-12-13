'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { start, lesson } = require('./helpers');
const { browser } = require('./browser-driver');
const { pdf, PAGE1, xlsx, b64 } = require('./fixtures');
const password = 'isolated-test-password';

test('real browser: teacher dashboard analytics, invitations and files', { skip: !process.env.CLARENZA_BROWSER, timeout: 120000 }, async t => {
  const s = await start(); t.after(s.stop);
  const a = await s.owner('Dashboard Test School'), teacher = await s.member(a, 'teacher');
  const students = []; for (let i = 0; i < 5; i++) students.push(await s.member(a, 'student'));
  const name = async who => (await s.api.get('/v1/me', who.token)).body.username;
  const publish = async title => (await s.api.post('/v1/orgs/' + a.org + '/lessons', { scope: 'published', reviewed: true, document: lesson(title) }, teacher.token)).body.document;
  const circuits = await publish('Circuits'), ohm = await publish('Ohm\'s law');
  for (const [i, st] of students.entries()) {
    await s.api.put('/v1/lessons/' + circuits.id + '/progress', { section: 1, quizIndex: 1, score: 1, clock: 90, completed: i < 3 }, st.token);
    await s.api.post('/v1/lessons/' + circuits.id + '/attempts', { question: 0, selected: i < 2 ? 1 : 0 }, st.token);
    if (i < 2) await s.api.put('/v1/lessons/' + ohm.id + '/progress', { section: 0, quizIndex: 0, score: 0, clock: 20, completed: false }, st.token);
  }
  const session = (await s.api.post('/v1/orgs/' + a.org + '/sessions', { lessonId: circuits.id }, teacher.token)).body;
  for (const st of students.slice(0, 4)) await s.api.post('/v1/sessions/' + session.id + '/join', {}, st.token);
  await s.api.post('/v1/sessions/' + session.id + '/questions', { text: 'Why does the lamp dim?', shared: true }, students[0].token);
  await s.api.post('/v1/orgs/' + a.org + '/schedule', { lessonId: ohm.id, room: 'Lab 02', startsAt: Date.now() + 3 * 3600000 }, teacher.token);

  const b = await browser(process.env.CLARENZA_BROWSER); t.after(b.close);
  const shot = async (page, file) => { if (!process.env.CLARENZA_TEST_ARTIFACTS) return; const r = await page.send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(process.env.CLARENZA_TEST_ARTIFACTS, file), Buffer.from(r.data, 'base64')); };
  const text = (page, id) => page.eval(`document.getElementById(${JSON.stringify(id)}).innerText.replace(/\\s+/g, ' ')`);

  // A student account is turned away.
  const sp = await b.page(s.base + '/dashboard');
  await sp.fill('#username', await name(students[0])); await sp.fill('#password', password); await sp.click('#login-button');
  await sp.wait("document.getElementById('login-error').textContent.length > 0");
  assert.match(await text(sp, 'login-error'), /for teachers/);
  assert.equal(await sp.eval("document.getElementById('view-overview').hidden"), true);

  // Teacher: overview numbers match what was seeded.
  const p = await b.page(s.base + '/dashboard');
  await p.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 1200, deviceScaleFactor: 1, mobile: false });
  await p.fill('#username', await name(teacher)); await p.fill('#password', password); await p.click('#login-button');
  await p.wait("!document.getElementById('view-overview').hidden && document.querySelectorAll('#metrics article').length === 4");
  const metrics = await text(p, 'metrics');
  assert.match(metrics, /5 Active learners of 5 students/); assert.match(metrics, /43% Lessons completed 3 of 7 lessons started/);
  assert.match(metrics, /40% Quiz answers correct 5 first answers/); assert.match(metrics, /1 Classes live now 1 scheduled, 0 finished/);
  assert.match(await text(p, 'queue'), /1 shared questions to answer/);
  const lessons = await text(p, 'lesson-rows');
  assert.match(lessons, /Circuits V1 5 60% 40% What does an open switch do\? 60% missed, 5 answers 1 1/i);
  assert.match(lessons, /Ohm's law V1 2 0% — — 0 0/i);
  assert.equal(await p.eval("document.querySelectorAll('#chart div').length"), 14);
  assert.equal(await p.eval("document.querySelector('#chart div:last-child b').textContent"), '7', 'seven lessons studied today');
  await p.button('#series', 'Class joins'); assert.equal(await p.eval("document.querySelector('#chart div:last-child b').textContent"), '4');
  await p.button('#series', 'Lessons studied');
  await shot(p, 'dashboard-overview.png');

  // Invitations: a teacher can invite students only; codes appear once; revoking works.
  await p.click('#nav [data-view=people]'); await p.wait("!document.getElementById('view-people').hidden && document.querySelectorAll('#member-rows tr').length === 7");
  assert.deepEqual(await p.eval("[...document.getElementById('invite-role').options].map(o => o.value)"), ['student']);
  await p.fill('#invite-count', '3'); await p.fill('#invite-label', 'Year 9');
  await p.click('#invite-create'); await p.wait("document.querySelectorAll('#code-list li').length === 3");
  const codes = await p.eval("[...document.querySelectorAll('#code-list code')].map(c => c.textContent)");
  assert.equal(new Set(codes).size, 3);
  assert.match(await text(p, 'invite-rows'), /Year 9 3 student pending/);
  assert.equal(await p.eval("document.querySelector('#nav [data-view=people] small').textContent"), '3', 'the sidebar count follows');
  await shot(p, 'dashboard-invitations.png');
  await p.button('#invite-rows', 'Revoke'); await p.wait("document.getElementById('invite-rows').innerText.includes('revoked')");
  const listed = (await s.api.get('/v1/orgs/' + a.org + '/invites', teacher.token)).body.items;
  assert.deepEqual(listed.map(i => i.status).sort(), ['pending', 'pending', 'revoked']);
  // A join link fills the code in on the student page and removes it from the address bar.
  const live = codes.find((c, i) => listed.find(x => x.label === 'Year 9 ' + (i + 1)).status === 'pending');
  const join = await b.page(s.base + '/student');
  await join.eval('(() => { location.hash = "invite=" + ' + JSON.stringify(live) + '; location.reload(); })()').catch(() => {});
  await join.wait("document.getElementById('invite').value.length > 0");
  assert.equal(await join.eval("document.getElementById('invite').value"), live); assert.equal(await join.eval('location.hash'), '');

  // Files: upload, see it listed, build a draft from it, download is offered, delete needs two presses.
  await p.click('#nav [data-view=files]'); await p.wait("!document.getElementById('view-files').hidden");
  await p.eval("upload([new File(['Series circuits\\n\\nIn a series circuit the same current flows through every component.\\n\\nAdding a lamp in series makes each lamp dimmer.'], 'Series circuits.txt'), new File(['x'], 'deck.key')]).then(() => 1)");
  await p.wait("document.querySelectorAll('#uploads li').length === 2 && !document.getElementById('uploads').innerText.includes('Uploading')");
  assert.match(await text(p, 'uploads'), /deck\.key Export this from Keynote as PDF or as an Office file/);
  assert.match(await text(p, 'file-rows'), /Series circuits\.txt TXT/i);
  // The viewer: a text file through the View button, then a PDF and a workbook uploaded through the API.
  await p.eval("window.__csp = []; document.addEventListener('securitypolicyviolation', e => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI)); 1");
  await p.button('#file-rows', 'View'); await p.wait("!document.getElementById('viewer').hidden && document.querySelector('#viewer-body pre')");
  assert.match(await text(p, 'viewer-body'), /same current flows/); assert.equal(await text(p, 'viewer-kind'), 'TEXT FILE');
  await p.click('#viewer-close'); assert.equal(await p.eval("document.getElementById('viewer').hidden"), true);
  const up = async (name, bytes) => (await s.api.post('/v1/orgs/' + a.org + '/files', { name, data: b64(bytes) }, teacher.token)).body;
  const handout = await up('handout.pdf', pdf([PAGE1])), marks = await up('marks.xlsx', xlsx());
  await p.eval('openViewer(' + JSON.stringify(handout.id) + ', "handout.pdf").then(() => 1)');
  await p.wait("document.querySelector('#viewer-body iframe')");
  assert.match(await p.eval("document.querySelector('#viewer-body iframe').src"), /^blob:http:\/\/127\.0\.0\.1/);
  assert.equal(await text(p, 'viewer-kind'), 'PDF, 1 PAGE');
  await p.eval("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); 1"); assert.equal(await p.eval("document.getElementById('viewer').hidden"), true, 'Escape closes the viewer');
  await p.eval('openViewer(' + JSON.stringify(marks.id) + ', "marks.xlsx").then(() => 1)');
  await p.wait("document.querySelector('#viewer-body table.grid')");
  assert.deepEqual(await p.eval("[...document.querySelectorAll('#viewer-tabs button')].map(b => b.textContent)"), ['Grades & marks', 'Empty']);
  assert.match(await text(p, 'viewer-body'), /A B C D E F G H 1 Student Quiz 1 Joined 2 3 Ada <L> 0\.3 TRUE 2026-12-13/);
  await p.button('#viewer-tabs', 'Empty'); assert.match(await text(p, 'viewer-body'), /This sheet is empty/);
  await p.click('#viewer-close');
  assert.equal(await p.eval('JSON.stringify(window.__csp)'), '[]', 'nothing was blocked by the page security policy');
  for (const f of [handout, marks]) await s.api.post('/v1/files/' + f.id + '/delete', {}, teacher.token);
  await p.click('#nav [data-view=files]'); await p.wait("document.querySelectorAll('#file-rows tr').length === 1");
  await p.button('#file-rows', 'Details'); await p.wait("!document.getElementById('drawer').hidden");
  assert.match(await text(p, 'drawer-preview'), /same current flows/);
  await shot(p, 'dashboard-files.png');
  await p.click('#build'); await p.wait("document.getElementById('build-status').textContent.startsWith('Draft saved')");
  const mine = (await s.api.get('/v1/orgs/' + a.org + '/lessons', teacher.token)).body.items;
  assert.equal(mine.filter(l => l.scope === 'draft' && l.title === 'Series circuits').length, 1);
  assert.equal((await s.api.get('/v1/orgs/' + a.org + '/lessons', students[0].token)).body.items.some(l => l.title === 'Series circuits'), false, 'students do not see the draft');
  await p.click('#delete'); assert.match(await text(p, 'delete'), /Press again/);
  assert.equal((await s.api.get('/v1/orgs/' + a.org + '/files', teacher.token)).body.items.length, 1, 'one press does not delete');
  await p.click('#delete'); await p.wait("document.getElementById('drawer').hidden");
  assert.equal((await s.api.get('/v1/orgs/' + a.org + '/files', teacher.token)).body.items.length, 0);

  for (const page of [sp, p, join]) assert.deepEqual(page.errors, [], 'no page errors');
});
