'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { start, lesson } = require('./helpers');

async function befriend(s, a, b) {
  await s.api.post('/v1/friends/request', { username: (await s.api.get('/v1/me', b.token)).body.username }, a.token);
  await s.api.post('/v1/friends/' + a.id + '/accept', {}, b.token);
}

test('class instances: alone, with the party, or with the general audience, many copies at once', async t => {
  const s = await start(); t.after(s.stop);
  const o = await s.owner(), teacher = await s.member(o, 'teacher');
  const kids = []; for (let i = 0; i < 6; i++) kids.push(await s.member(o, 'student'));
  const [ana, ben, cal, dee, eli, fay] = kids;
  const doc = (await s.api.post('/v1/orgs/' + o.org + '/lessons', { scope: 'published', reviewed: true, document: lesson('Circuits') }, teacher.token)).body.document;
  const A = '/v1/orgs/' + o.org + '/lessons/' + doc.id + '/attend';
  assert.equal((await s.api.post(A, { mode: 'stadium' }, ana.token)).status, 400);

  // Alone: a private copy each time, which friends cannot walk into.
  const solo1 = (await s.api.post(A, { mode: 'alone' }, ana.token)).body, solo2 = (await s.api.post(A, { mode: 'alone' }, ben.token)).body;
  assert.equal(solo1.mode, 'alone'); assert.notEqual(solo1.id, solo2.id);
  await befriend(s, cal, ana);
  assert.equal((await s.api.post('/v1/friends/' + ana.id + '/join', {}, cal.token)).status, 403);
  assert.equal((await s.api.post('/v1/sessions/' + solo1.id + '/control', { action: 'goto', section: 1 }, ana.token)).status, 200); // their own copy, their own pace

  // With the party: one copy for the party, open to its members and no one else.
  await befriend(s, cal, dee);
  assert.equal((await s.api.post(A, { mode: 'party' }, cal.token)).status, 409); // no party yet
  const party = (await s.api.post('/v1/parties', { orgId: o.org }, cal.token)).body;
  await s.api.post('/v1/parties/' + party.id + '/invite', { userId: dee.id }, cal.token); await s.api.post('/v1/parties/' + party.id + '/accept', {}, dee.token);
  const p1 = (await s.api.post(A, { mode: 'party' }, cal.token)).body;
  assert.equal(p1.mode, 'party');
  assert.deepEqual((await s.api.get('/v1/party', dee.token)).body.party.classes.map(c => [c.sessionId, c.present]), [[p1.id, 1]]);
  assert.equal((await s.api.post(A, { mode: 'party' }, dee.token)).body.id, p1.id); // the same copy
  assert.equal((await s.api.post('/v1/sessions/' + p1.id + '/join', {}, eli.token)).status, 404);

  // With the general audience: shared copies that fill one at a time and run on their own.
  const o1 = (await s.api.post(A, { mode: 'open' }, eli.token)).body;
  assert.deepEqual([o1.mode, o1.capacity, o1.playing], ['open', 30, true]);
  assert.equal((await s.api.post(A, { mode: 'open' }, fay.token)).body.id, o1.id);
  assert.equal((await s.api.post('/v1/sessions/' + o1.id + '/control', { action: 'pause' }, eli.token)).status, 403); // no student runs it for everyone
  assert.equal((await s.api.post('/v1/sessions/' + o1.id + '/control', { action: 'pause' }, teacher.token)).status, 200);
  assert.deepEqual((await s.api.get('/v1/orgs/' + o.org + '/lessons/' + doc.id + '/running', ana.token)).body.items.map(r => [r.id, r.present, r.seats]), [[o1.id, 2, 30]]);

  // All of these run at the same time, next to a teacher's own class of the same lesson.
  const own = (await s.api.post('/v1/orgs/' + o.org + '/sessions', { lessonId: doc.id }, teacher.token)).body;
  const live = (await s.api.get('/v1/orgs/' + o.org + '/sessions', teacher.token)).body.items.map(x => x.id);
  for (const id of [own.id, o1.id]) assert.ok(live.includes(id));
  assert.equal(own.mode, 'class');

  // A copy closes when its last person leaves; a teacher's class does not.
  await s.api.post('/v1/sessions/' + solo2.id + '/leave', {}, ben.token);
  assert.equal((await s.api.get('/v1/sessions/' + solo2.id + '/recording', ben.token)).body.session.state, 'ended');
  await s.api.post('/v1/sessions/' + p1.id + '/leave', {}, cal.token);
  assert.equal((await s.api.get('/v1/sessions/' + p1.id + '/recording', dee.token)).body.session.state, 'live'); // Dee is still there
  await s.api.post('/v1/sessions/' + p1.id + '/leave', {}, dee.token);
  assert.equal((await s.api.get('/v1/sessions/' + p1.id + '/recording', dee.token)).body.session.state, 'ended');
  await s.api.post('/v1/sessions/' + own.id + '/leave', {}, teacher.token);
  assert.equal((await s.api.get('/v1/sessions/' + own.id + '/recording', teacher.token)).body.session.state, 'live');
  // Taking a class moves you out of the hall.
  await s.api.post('/v1/orgs/' + o.org + '/hall/enter', {}, ben.token);
  await s.api.post(A, { mode: 'open' }, ben.token);
  assert.equal((await s.api.get('/v1/orgs/' + o.org + '/hall', ben.token)).status, 409);
});

test('general audience copies fill up and a new one opens', async t => {
  const s = await start({ openSeats: 3 }); t.after(s.stop);
  const o = await s.owner(), teacher = await s.member(o, 'teacher');
  const doc = (await s.api.post('/v1/orgs/' + o.org + '/lessons', { scope: 'published', reviewed: true, document: lesson('Circuits') }, teacher.token)).body.document;
  const study = (await s.api.post('/v1/orgs/' + o.org + '/lessons', { scope: 'study', document: lesson('My notes') }, teacher.token)).body.document;
  const A = '/v1/orgs/' + o.org + '/lessons/' + doc.id + '/attend';
  assert.equal((await s.api.post('/v1/orgs/' + o.org + '/lessons/' + study.id + '/attend', { mode: 'open' }, teacher.token)).status, 400); // private material stays private
  const ids = [];
  for (let i = 0; i < 4; i++) { const r = await s.api.post(A, { mode: 'open' }, (await s.member(o, 'student')).token); assert.equal(r.status, 200, i + ' ' + JSON.stringify(r.body)); ids.push(r.body.id); }
  assert.equal(new Set(ids.slice(0, 3)).size, 1);
  assert.notEqual(ids[3], ids[0]);
  assert.deepEqual((await s.api.get('/v1/orgs/' + o.org + '/lessons/' + doc.id + '/running', teacher.token)).body.items.map(r => [r.present, r.seats]), [[3, 3], [1, 3]]);
});
