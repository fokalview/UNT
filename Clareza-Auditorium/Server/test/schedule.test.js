'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { start, lesson } = require('./helpers');

const MIN = 60000, HOUR = 60 * MIN;

async function school(s) {
  const a = await s.owner(), teacher = await s.member(a, 'teacher'), second = await s.member(a, 'teacher');
  const student = await s.member(a, 'student'), other = await s.member(a, 'student');
  const save = (scope, token, title) => s.api.post('/v1/orgs/' + a.org + '/lessons', { scope, reviewed: scope === 'published', document: lesson(title) }, token);
  const published = (await save('published', teacher.token, 'Circuits')).body.document;
  const draft = (await save('draft', teacher.token, 'Draft')).body.document;
  return { a, teacher, second, student, other, published, draft };
}

test('schedule board: roles, statuses, sign-ups, capacity and opening a class', async t => {
  let clock = Date.parse('2026-12-14T10:00:00Z');
  const s = await start({ now: () => clock }); t.after(s.stop);
  const { a, teacher, second, student, other, published, draft } = await school(s);
  const S = '/v1/orgs/' + a.org + '/schedule';

  // Only teachers schedule, only published lessons, only sane values.
  assert.equal((await s.api.post(S, { lessonId: published.id, room: 'Classroom 01', startsAt: clock + HOUR }, student.token)).status, 403);
  assert.equal((await s.api.post(S, { lessonId: draft.id, room: 'Classroom 01', startsAt: clock + HOUR }, teacher.token)).status, 400);
  assert.equal((await s.api.post(S, { lessonId: published.id, room: '', startsAt: clock + HOUR }, teacher.token)).status, 400);
  assert.equal((await s.api.post(S, { lessonId: published.id, room: 'Classroom 01', startsAt: clock - HOUR }, teacher.token)).status, 400);
  assert.equal((await s.api.post(S, { lessonId: published.id, room: 'Classroom 01', startsAt: 'noon' }, teacher.token)).status, 400);
  assert.equal((await s.api.post(S, { lessonId: published.id, room: 'Classroom 01', startsAt: clock + HOUR, capacity: 0 }, teacher.token)).status, 400);

  const later = (await s.api.post(S, { lessonId: published.id, room: 'Workshop', startsAt: clock + 3 * HOUR, capacity: 1 }, teacher.token)).body;
  const soon = (await s.api.post(S, { lessonId: published.id, room: 'Lab 02', startsAt: clock + 20 * MIN, title: 'Circuit lab' }, teacher.token)).body;
  assert.equal(later.status, 'sign-ups'); assert.equal(later.title, 'Circuits'); assert.equal(later.seatsLeft, 1);
  assert.equal(soon.status, 'soon'); assert.equal(soon.title, 'Circuit lab'); assert.equal(soon.capacity, 30);

  // The board is ordered by start time and shows the same rows to every member.
  let board = (await s.api.get(S, student.token)).body;
  assert.deepEqual(board.items.map(x => x.room), ['Lab 02', 'Workshop']);
  assert.equal(board.now, clock);

  // Sign-ups: idempotent, capped, withdrawable, and private to the host.
  let mine = (await s.api.post('/v1/schedule/' + later.id + '/signup', {}, student.token)).body;
  assert.equal(mine.signedUp, true); assert.equal(mine.seatsLeft, 0);
  assert.equal((await s.api.post('/v1/schedule/' + later.id + '/signup', {}, student.token)).body.seatsLeft, 0, 'signing up twice takes one seat');
  assert.equal((await s.api.post('/v1/schedule/' + later.id + '/signup', {}, other.token)).status, 409, 'full');
  const seen = (await s.api.get(S, other.token)).body.items.find(x => x.id === later.id);
  assert.equal(seen.signedUp, false); assert.equal(seen.seatsLeft, 0);
  assert.equal(JSON.stringify(seen).includes(student.id), false, 'the board never names other learners');
  assert.equal((await s.api.get('/v1/schedule/' + later.id + '/signups', student.token)).status, 403);
  assert.equal((await s.api.get('/v1/schedule/' + later.id + '/signups', second.token)).status, 403, 'another teacher is not the host');
  assert.deepEqual((await s.api.get('/v1/schedule/' + later.id + '/signups', teacher.token)).body.items.map(x => x.id), [student.id]);
  assert.deepEqual((await s.api.get('/v1/schedule/' + later.id + '/signups', a.token)).body.items.map(x => x.id), [student.id], 'the owner may see it');
  assert.equal((await s.api.post('/v1/schedule/' + later.id + '/withdraw', {}, student.token)).body.seatsLeft, 1);
  assert.equal((await s.api.post('/v1/schedule/' + later.id + '/signup', {}, other.token)).body.signedUp, true);

  // Opening: host only, once, and it starts a real live class everyone in the organization can join.
  assert.equal((await s.api.post('/v1/schedule/' + soon.id + '/open', {}, student.token)).status, 403);
  assert.equal((await s.api.post('/v1/schedule/' + soon.id + '/open', {}, second.token)).status, 403);
  const opened = (await s.api.post('/v1/schedule/' + soon.id + '/open', {}, teacher.token)).body;
  assert.equal(opened.slot.status, 'open'); assert.equal(opened.session.state, 'live'); assert.equal(opened.session.title, 'Circuit lab');
  assert.equal(opened.slot.sessionId, opened.session.id);
  assert.equal((await s.api.post('/v1/schedule/' + soon.id + '/open', {}, teacher.token)).status, 409);
  assert.equal((await s.api.post('/v1/schedule/' + soon.id + '/cancel', {}, teacher.token)).status, 409, 'an opened class cannot be cancelled');
  assert.equal((await s.api.post('/v1/sessions/' + opened.session.id + '/join', {}, student.token)).status, 200);
  board = (await s.api.get(S, student.token)).body;
  assert.equal(board.items.find(x => x.id === soon.id).status, 'open');

  // Time moves: the later slot becomes "soon"; the open one stays on the board while it is live.
  clock += 2 * HOUR + 45 * MIN;
  board = (await s.api.get(S, student.token)).body;
  assert.deepEqual(board.items.map(x => [x.room, x.status]), [['Lab 02', 'open'], ['Workshop', 'soon']]);

  // Ending the class takes it off the board.
  assert.equal((await s.api.post('/v1/sessions/' + opened.session.id + '/control', { action: 'end' }, teacher.token)).status, 200);
  board = (await s.api.get(S, student.token)).body;
  assert.deepEqual(board.items.map(x => x.room), ['Workshop']);
  assert.equal((await s.api.post('/v1/schedule/' + soon.id + '/signup', {}, other.token)).status, 409);

  // A slot nobody opened drops off two hours after its start.
  clock += 2 * HOUR + 30 * MIN;
  assert.deepEqual((await s.api.get(S, student.token)).body.items, []);
});

test('schedule: cancelling, and isolation between organizations', async t => {
  const s = await start(); t.after(s.stop);
  const { a, teacher, second, student, published } = await school(s);
  const S = '/v1/orgs/' + a.org + '/schedule';
  const slot = (await s.api.post(S, { lessonId: published.id, room: 'Classroom 01', startsAt: Date.now() + HOUR }, teacher.token)).body;

  // Another organization sees nothing and can touch nothing.
  const b = await s.owner('Elsewhere');
  assert.equal((await s.api.get(S, b.token)).status, 404);
  assert.equal((await s.api.post(S, { lessonId: published.id, room: 'X', startsAt: Date.now() + HOUR }, b.token)).status, 404);
  assert.equal((await s.api.post('/v1/orgs/' + b.org + '/schedule', { lessonId: published.id, room: 'X', startsAt: Date.now() + HOUR }, b.token)).status, 404, 'a foreign lesson cannot be scheduled');
  for (const action of ['signup', 'withdraw', 'open', 'cancel']) assert.equal((await s.api.post('/v1/schedule/' + slot.id + '/' + action, {}, b.token)).status, 404, action);
  assert.equal((await s.api.get('/v1/schedule/' + slot.id + '/signups', b.token)).status, 404);
  assert.equal((await s.api.get(S)).status, 401, 'the board needs a sign-in');

  // Cancelling: host or owner, not another teacher or a student.
  assert.equal((await s.api.post('/v1/schedule/' + slot.id + '/cancel', {}, student.token)).status, 403);
  assert.equal((await s.api.post('/v1/schedule/' + slot.id + '/cancel', {}, second.token)).status, 403);
  assert.equal((await s.api.post('/v1/schedule/' + slot.id + '/cancel', {}, a.token)).body.status, 'cancelled');
  assert.deepEqual((await s.api.get(S, student.token)).body.items, []);
  assert.equal((await s.api.post('/v1/schedule/' + slot.id + '/signup', {}, student.token)).status, 409);
  assert.equal((await s.api.post('/v1/schedule/' + slot.id + '/open', {}, teacher.token)).status, 409);

  // The lobby page is served.
  const page = await fetch(s.base + '/lobby');
  assert.equal(page.status, 200); assert.match(await page.text(), /Class schedule/);
});
